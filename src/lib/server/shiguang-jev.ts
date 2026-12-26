import { createHash, randomInt } from "node:crypto";
import {
  SHIGUANG_WALL_STYLES, type NormalizedPoint, type NormalizedRect, type ShiguangFaceDirection,
  type ShiguangOutsideFigureSource, type ShiguangPeopleKind,
} from "@/data/shiguang-catalog";
import { SHIGUANG_SCENES, type ShiguangSceneId } from "@/data/shiguang-wall-cards";
import { SHIGUANG_AGES } from "@/lib/shiguang-auto-plan";
import { normalizeSystemOneUrl as sharedNormalizeSystemOneUrl } from "@/lib/server/ai-gateway";
import { recordAiUsage, type AiFeature } from "@/lib/server/ai-usage";
import { resolveRuntimeServiceConfig, type RuntimeServiceConfig } from "@/lib/server/service-configs";
import type {
  ShiguangJevCutoutQcResponse, ShiguangJevGazeQcResponse, ShiguangJevPairReadResponse, ShiguangJevPhotoPrefillResponse,
  ShiguangJevResponsePayload, ShiguangJevStylingMood, ShiguangJevSubjectProfile, ShiguangWallRecommendationItem,
} from "@/types/shiguang-jev";

const JEV_TIMEOUT_MS = 10_000;
const MAX_CACHE_ENTRIES = 250;
const MAX_IMAGE_BYTES = 1_500_000;
const REF_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const LEADING_LETTERS = 24;
const DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png));base64,([A-Za-z0-9+/=\s]+)$/i;

type JevImageFormat = "jpg" | "png";
interface DecodedImage {
  readonly sha256: string;
  readonly bytes: Buffer;
  readonly format: JevImageFormat;
}

type SystemOneQuestion =
  | { readonly type: "noul"; readonly instructions: string; readonly criteria: { readonly true: string; readonly false: string } }
  | { readonly type: "choice"; readonly instructions: string; readonly criteria: Readonly<Record<string, string>> }
  | { readonly type: "box"; readonly instructions: string };

const noulQ = (instructions: string, t: string, f: string): SystemOneQuestion => ({ type: "noul", instructions, criteria: { true: t, false: f } });
const choiceQ = (instructions: string, criteria: Readonly<Record<string, string>>): SystemOneQuestion => ({ type: "choice", instructions, criteria });
const boxQ = (instructions: string): SystemOneQuestion => ({ type: "box", instructions });

const responseCache = new Map<string, ShiguangJevResponsePayload>();

function getCached<T extends ShiguangJevResponsePayload>(key: string): T | null {
  const hit = responseCache.get(key);
  if (!hit) return null;
  responseCache.delete(key);
  responseCache.set(key, hit);
  return { ...hit, latencyMs: 0 } as T;
}

function setCached(key: string, value: ShiguangJevResponsePayload): void {
  if (responseCache.has(key)) responseCache.delete(key);
  while (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = responseCache.keys().next().value;
    if (oldest === undefined) break;
    responseCache.delete(oldest);
  }
  responseCache.set(key, value);
}

export const normalizeSystemOneUrl = sharedNormalizeSystemOneUrl;

function decodeDataUrl(dataUrl: unknown): DecodedImage | null {
  if (typeof dataUrl !== "string" || !dataUrl) return null;
  const match = dataUrl.match(DATA_URL_RE);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const rawBase64 = match[2].replace(/\s+/g, "");
  if (!rawBase64) return null;
  const bytes = Buffer.from(rawBase64, "base64");
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return null;
  const format: JevImageFormat = mime === "image/png" ? "png" : "jpg";
  return { sha256: createHash("sha256").update(bytes).digest("hex"), bytes, format };
}

function encodeAssets(images: readonly DecodedImage[]) {
  const used = new Set<string>();
  const refs: string[] = [];
  const photos: Record<string, string> = {};
  const assets: Record<string, { readonly type: "image"; readonly format: JevImageFormat; readonly data_base64: string }> = {};
  for (const img of images) {
    let ref = `img${used.size + 1}`;
    for (let attempt = 0; attempt < 32; attempt += 1) {
      let candidate = REF_ALPHABET[randomInt(LEADING_LETTERS)];
      for (let i = 1; i < 6; i += 1) candidate += REF_ALPHABET[randomInt(REF_ALPHABET.length)];
      if (!used.has(candidate)) { ref = candidate; break; }
    }
    used.add(ref);
    const assetId = `a${ref}`;
    refs.push(ref);
    photos[ref] = assetId;
    assets[assetId] = { type: "image", format: img.format, data_base64: img.bytes.toString("base64") };
  }
  return { refs, photos, assets };
}

async function callSystemOne(
  cfg: RuntimeServiceConfig,
  feature: AiFeature,
  criteria: Readonly<Record<string, string>>,
  images: readonly DecodedImage[],
  buildQuestions: (refs: readonly string[]) => Readonly<Record<string, SystemOneQuestion>>,
): Promise<{ readonly answers: Record<string, unknown>; readonly latencyMs: number } | null> {
  const { refs, photos, assets } = encodeAssets(images);
  const questions = buildQuestions(refs);
  const t0 = performance.now();
  const call = {
    feature,
    modelId: cfg.modelId,
    startedAt: Date.now(),
    billingOwner: cfg.billingOwner,
    serviceCategory: "jev" as const,
    pricing: {
      priceInputPerMMicroCny: cfg.priceInputPerMMicroCny,
      priceOutputPerMMicroCny: cfg.priceOutputPerMMicroCny,
      pricePerCallMicroCny: cfg.pricePerCallMicroCny,
    },
  };
  let res: Response;
  try {
    res = await fetch(cfg.systemOneUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json", "TypeSafe-Danger-Zone-Images": "true" },
      body: JSON.stringify({ model: cfg.modelId, state: { criteria, photos }, assets, questions }),
      signal: AbortSignal.timeout(JEV_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown";
    console.warn(`[shiguang-jev] request failed: ${reason}`);
    await recordAiUsage({ ...call, error: reason });
    return null;
  }
  const latencyMs = Math.max(1, Math.round(performance.now() - t0));
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.warn(`[shiguang-jev] HTTP ${res.status}: ${detail.replace(/\s+/g, " ").slice(0, 200)}`);
    await recordAiUsage({ ...call, upstreamStatus: res.status, error: `http_${res.status}` });
    return null;
  }
  const root: unknown = await res.json().catch(() => null);
  const obj = root && typeof root === "object" && !Array.isArray(root) ? root as Record<string, unknown> : {};
  const returnedModel = typeof obj.model === "string" ? obj.model.toLowerCase() : "";
  const answers = (returnedModel.includes("jev") || returnedModel === cfg.modelId.toLowerCase())
    && obj.answers && typeof obj.answers === "object" && !Array.isArray(obj.answers)
    ? obj.answers as Record<string, unknown> : null;
  await recordAiUsage({
    ...call,
    upstreamStatus: res.status,
    usage: obj.usage,
    responseId: obj.id,
    error: answers ? undefined : "invalid_schema",
  });
  return answers && { answers, latencyMs };
}

const round3 = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;

function readNoul(answers: Record<string, unknown>, id: string): number | null {
  const entry = answers[id];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const prob = (entry as Record<string, unknown>).noul;
  return typeof prob === "number" && Number.isFinite(prob) && prob >= 0 && prob <= 1 ? round3(prob) : null;
}

function readChoice<T extends string>(answers: Record<string, unknown>, id: string, allowed: readonly T[]): T | null {
  const entry = answers[id];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const raw = (entry as Record<string, unknown>).choice;
  if (typeof raw !== "string") return null;
  const clean = raw.trim();
  return (allowed as readonly string[]).includes(clean) ? (clean as T) : null;
}

function normalizeBoxRect(a: number, b: number, c: number, d: number): NormalizedRect | null {
  if (![a, b, c, d].every((n) => Number.isFinite(n) && n >= 0)) return null;
  const maxVal = Math.max(a, b, c, d);
  const scale = maxVal > 1 && maxVal <= 1000 ? 1000 : maxVal <= 1 ? 1 : 0;
  if (scale === 0 || c <= a || d <= b) return null;
  return {
    left: round3(a / scale),
    top: round3(b / scale),
    right: round3(c / scale),
    bottom: round3(d / scale),
  };
}

function parseBoxRectValue(raw: unknown): NormalizedRect | null {
  if (Array.isArray(raw) && raw.length >= 4 && raw.slice(0, 4).every((n) => typeof n === "number")) {
    const [a, b, c, d] = raw as number[];
    return normalizeBoxRect(a, b, c, d);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const keySets: readonly (readonly [string, string, string, string])[] = [
    ["x1", "y1", "x2", "y2"],
    ["left", "top", "right", "bottom"],
    ["xmin", "ymin", "xmax", "ymax"],
  ];
  for (const [k1, k2, k3, k4] of keySets) {
    if (typeof o[k1] === "number" && typeof o[k2] === "number" && typeof o[k3] === "number" && typeof o[k4] === "number") {
      return normalizeBoxRect(o[k1] as number, o[k2] as number, o[k3] as number, o[k4] as number);
    }
  }
  const w = typeof o.width === "number" ? o.width : typeof o.w === "number" ? o.w : null;
  const h = typeof o.height === "number" ? o.height : typeof o.h === "number" ? o.h : null;
  return typeof o.x === "number" && typeof o.y === "number" && w !== null && h !== null && w > 0 && h > 0
    ? normalizeBoxRect(o.x, o.y, o.x + w, o.y + h)
    : null;
}

function readBoxRect(answers: Record<string, unknown>, id: string): NormalizedRect | null {
  const entry = answers[id];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const obj = entry as Record<string, unknown>;
  if (obj.box !== undefined) return parseBoxRectValue(obj.box);
  if (Array.isArray(obj.boxes) && obj.boxes.length > 0) return parseBoxRectValue(obj.boxes[0]);
  return parseBoxRectValue(obj);
}

function readBoxCenter(answers: Record<string, unknown>, id: string): NormalizedPoint | null {
  const rect = readBoxRect(answers, id);
  if (!rect) return null;
  return { u: round3((rect.left + rect.right) / 2), v: round3((rect.top + rect.bottom) / 2) };
}

const WALL_STYLE_MAP = new Map(SHIGUANG_WALL_STYLES.map((s) => [s.id, s]));
const MOOD_WALL_REASONS: Readonly<Record<ShiguangJevStylingMood, string>> = {
  white_veil_fairy: "浅色轻纱与柔光折角呼应，画面通透仙气",
  red_gold_royal: "暖金舞台追光衬托华丽礼服与仪式感",
  chinese_celadon_ink: "青瓷水墨弧墙贴合新中式雅致气韵",
  minimal_suit_editorial: "低饱和质感弧墙突出利落剪裁与肖像张力",
  warm_family_earth: "大地暖光柔和包容，呈现温馨团聚氛围",
  pink_pastel_birthday: "柔粉细砂光晕贴合纪念日与甜美礼服色调",
};

function buildWallRecommendations(
  profile: ShiguangJevSubjectProfile,
  mood: ShiguangJevStylingMood,
  peopleKind: ShiguangPeopleKind,
): readonly ShiguangWallRecommendationItem[] {
  let ids: string[];
  if (mood === "white_veil_fairy") ids = profile === "young_child" ? ["03", "08", "05"] : ["09", "08", "03"];
  else if (mood === "red_gold_royal") ids = ["01", "02", "12"];
  else if (mood === "chinese_celadon_ink") ids = ["06", "07", "13"];
  else if (mood === "minimal_suit_editorial") ids = profile === "boy_or_man" ? ["11", "17", "20"] : ["11", "18", "17"];
  else if (mood === "warm_family_earth") ids = peopleKind === "group" || profile === "family_group" ? ["16", "19", "21"] : ["19", "21", "04"];
  else ids = profile === "young_child" ? ["14", "15", "08"] : ["15", "10", "14"];
  if (profile === "family_group" && !ids.includes("16")) ids = ["16", ids[0], ids[1]];
  return ids
    .map((id, idx) => {
      const style = WALL_STYLE_MAP.get(id);
      if (!style) return null;
      const reason = idx === 0 ? `${style.label}：${MOOD_WALL_REASONS[mood]}` : `${style.label}：适配${style.hint}`;
      return { styleId: style.id, reason };
    })
    .filter((item): item is ShiguangWallRecommendationItem => item !== null)
    .slice(0, 3);
}

const FACE_TURNS = ["facing_viewer_left", "facing_viewer_right", "facing_front_center"] as const;
const SUBJECT_PROFILES: readonly ShiguangJevSubjectProfile[] = ["young_child", "adult_woman", "boy_or_man", "family_group"];
const STYLING_MOODS: readonly ShiguangJevStylingMood[] = [
  "white_veil_fairy", "red_gold_royal", "chinese_celadon_ink",
  "minimal_suit_editorial", "warm_family_earth", "pink_pastel_birthday",
];

export async function runShiguangJevPhotoPrefill(mainPhotoDataUrl: string): Promise<ShiguangJevPhotoPrefillResponse> {
  const unavailable: ShiguangJevPhotoPrefillResponse = { scene: "photo-prefill", available: false };
  const img = decodeDataUrl(mainPhotoDataUrl);
  if (!img) return unavailable;
  const cfg = resolveRuntimeServiceConfig("jev");
  if (!cfg) return unavailable;
  const cacheKey = `photo-prefill-v2|${cfg.modelId}|${img.sha256}`;
  const cached = getCached<ShiguangJevPhotoPrefillResponse>(cacheKey);
  if (cached) return cached;

  const res = await callSystemOne(
    cfg,
    "shiguang-read",
    { task: "Analyze this studio portrait for framed composition, mirror safety, eye anchor, cutout strategy, and backdrop matching." },
    [img],
    ([ref]) => ({
      is_group: noulQ(`Does photos.${ref} show two or more people (couple, parent-child, or family group)?`, "2 or more people visible", "single person portrait"),
      face_turn: choiceQ(`Which way is the main protagonist's face/gaze turned relative to the viewer in photos.${ref}?`, {
        facing_viewer_left: "head or gaze turned toward the left edge",
        facing_viewer_right: "head or gaze turned toward the right edge",
        facing_front_center: "head and gaze facing straight toward the camera",
      }),
      has_readable_text: noulQ(`Does photos.${ref} contain clearly readable text, numbers, letters, or signage that would look backwards if mirrored?`, "clearly legible text/numbers/logos present", "no legible text"),
      eyes_visible: noulQ(`Are the main protagonist's eyes clearly visible in photos.${ref}?`, "at least one eye clearly visible", "eyes hidden or back-facing"),
      main_eyes_box: boxQ(`Locate a tight bounding box around the main protagonist's two eyes in photos.${ref}.`),
      main_subject_box: boxQ(`Locate a tight bounding box around the main protagonist's entire visible body (head to feet or bottom edge) in photos.${ref}.`),
      full_standing_with_shoes: noulQ(`Is the main protagonist shown standing full-body from head to shoes/feet without cropping in photos.${ref}?`, "full standing figure with feet/shoes visible", "half-body, seated, or feet cropped"),
      subject_profile: choiceQ(`Classify the primary subject profile in photos.${ref}.`, {
        young_child: "toddler or young child under ~12",
        adult_woman: "teen girl or adult woman",
        boy_or_man: "older boy, teen boy, or adult man",
        family_group: "family, parent-child, or multi-person group",
      }),
      styling_mood: choiceQ(`Choose the closest styling and color mood of photos.${ref}.`, {
        white_veil_fairy: "white veil, tulle gown, ballet, fairy, or airy light dress",
        red_gold_royal: "red, burgundy, black-gold, crown, or royal stage gown",
        chinese_celadon_ink: "new Chinese style, celadon green, ink blue, hanfu, or oriental botanicals",
        minimal_suit_editorial: "suit, blazer, monochrome, streetwear, or minimal editorial portrait",
        warm_family_earth: "warm earth tones, khaki, knitwear, linen, autumn, or cozy family styling",
        pink_pastel_birthday: "pastel pink, peach, lavender, birthday, or sweet floral dress",
      }),
    }),
  );
  if (!res) return unavailable;

  const isGroup = readNoul(res.answers, "is_group");
  const faceTurn = readChoice(res.answers, "face_turn", FACE_TURNS);
  const readableTextProb = readNoul(res.answers, "has_readable_text");
  const eyesVisible = readNoul(res.answers, "eyes_visible");
  const fullStanding = readNoul(res.answers, "full_standing_with_shoes");
  const subjectProfile = readChoice(res.answers, "subject_profile", SUBJECT_PROFILES);
  const stylingMood = readChoice(res.answers, "styling_mood", STYLING_MOODS);
  if (isGroup === null || faceTurn === null || readableTextProb === null || eyesVisible === null || fullStanding === null || subjectProfile === null || stylingMood === null) {
    return unavailable;
  }

  const peopleKind: ShiguangPeopleKind = isGroup >= 0.55 ? "group" : "single";
  const suggestedDirection: Exclude<ShiguangFaceDirection, ""> =
    faceTurn === "facing_viewer_left" ? "left" : faceTurn === "facing_viewer_right" ? "right" : "front";
  const hasReadableTextRisk = readableTextProb >= 0.55;
  const mainEyesCenter = eyesVisible >= 0.5 ? readBoxCenter(res.answers, "main_eyes_box") : null;
  const mainSubjectBox = readBoxRect(res.answers, "main_subject_box");
  const recommendedFigureSource: Extract<ShiguangOutsideFigureSource, "ai" | "ai-matting"> =
    fullStanding >= 0.65 ? "ai-matting" : "ai";
  const wallRecommendations = buildWallRecommendations(subjectProfile, stylingMood, peopleKind);
  const dirLabel = suggestedDirection === "left" ? "面朝左（建议镜像朝右）" : suggestedDirection === "right" ? "面朝右" : "正对镜头";
  const figLabel = recommendedFigureSource === "ai-matting" ? "推荐「AI 锁姿精抠」" : "推荐「AI 补齐全身对望」";
  const summaryNote = `${peopleKind === "group" ? "多人合影" : "单人肖像"} · ${dirLabel} · ${figLabel}${hasReadableTextRisk ? "；画面含清晰文字，镜像前请留意字向" : ""}`;

  const result: ShiguangJevPhotoPrefillResponse = {
    scene: "photo-prefill", available: true, latencyMs: res.latencyMs,
    peopleKind, suggestedDirection, hasReadableTextRisk, readableTextProb,
    mainEyesCenter, mainSubjectBox, recommendedFigureSource, subjectProfile, stylingMood, wallRecommendations, summaryNote,
  };
  setCached(cacheKey, result);
  return result;
}

export async function runShiguangJevCutoutQc(
  diagnosticBoardDataUrl: string,
  sourcePhotoDataUrl?: string,
): Promise<ShiguangJevCutoutQcResponse> {
  const unavailable: ShiguangJevCutoutQcResponse = { scene: "cutout-qc", available: false };
  const boardImg = decodeDataUrl(diagnosticBoardDataUrl);
  if (!boardImg) return unavailable;
  const cfg = resolveRuntimeServiceConfig("jev");
  if (!cfg) return unavailable;
  const sourceImg = sourcePhotoDataUrl ? decodeDataUrl(sourcePhotoDataUrl) : null;
  const images = sourceImg ? [boardImg, sourceImg] : [boardImg];
  const cacheKey = `cutout-qc|${cfg.modelId}|${images.map((i) => i.sha256).join(",")}`;
  const cached = getCached<ShiguangJevCutoutQcResponse>(cacheKey);
  if (cached) return cached;

  const res = await callSystemOne(
    cfg,
    "shiguang-check",
    { task: "Inspect a side-by-side cutout diagnostic board (left bright green #00D26A, right dark charcoal #18181C) for matting defects and eye location." },
    images,
    ([boardRef, sourceRef]) => {
      const qs: Record<string, SystemOneQuestion> = {
        garment_eaten_or_holes: noulQ(`In photos.${boardRef}, does the cutout figure have missing chunks, eaten garment/veil/hair edges, or transparent holes showing background through the body or clothes?`, "visible eaten edges, missing clothing/hair, or interior holes", "silhouette and clothing intact"),
        studio_floor_or_fringe_remnant: noulQ(`In photos.${boardRef}, are there leftover studio floor patches, background blocks, or heavy white/colored halo fringe around the cutout edges?`, "noticeable leftover floor, backdrop chunk, or heavy fringe", "clean cutout edges"),
        feet_grounded_and_complete: noulQ(`In photos.${boardRef}, are the cutout figure's feet/shoes complete, uncropped, and naturally grounded?`, "complete feet/shoes naturally grounded", "feet cut off, melted, or distorted"),
        outside_eyes_box: boxQ(`Locate a tight bounding box around the cutout figure's two eyes on the LEFT (bright green background) half of photos.${boardRef}.`),
      };
      if (sourceRef) {
        qs.same_person_identity = noulQ(`Is the cutout person in photos.${boardRef} the same person as the main protagonist in photos.${sourceRef}?`, "same person identity", "clearly different person or mismatched face");
      }
      return qs;
    },
  );
  if (!res) return unavailable;

  const garmentEatenProb = readNoul(res.answers, "garment_eaten_or_holes");
  const backdropRemnantProb = readNoul(res.answers, "studio_floor_or_fringe_remnant");
  const feetGroundedProb = readNoul(res.answers, "feet_grounded_and_complete");
  const samePersonRaw = sourceImg ? readNoul(res.answers, "same_person_identity") : undefined;
  if (garmentEatenProb === null || backdropRemnantProb === null || feetGroundedProb === null || (sourceImg && samePersonRaw === null)) {
    return unavailable;
  }
  const samePersonProb: number | undefined = samePersonRaw ?? undefined;
  const rawEyes = readBoxCenter(res.answers, "outside_eyes_box");
  const outsideEyesCenter: NormalizedPoint | null = rawEyes
    ? { u: round3((rawEyes.u <= 0.5 ? rawEyes.u : rawEyes.u - 0.5) * 2), v: rawEyes.v }
    : null;

  const issues: string[] = [];
  if (garmentEatenProb >= 0.5) issues.push("检测到衣物、薄纱或发丝存在被误抠/破洞风险，建议改用「AI 锁姿精抠」或减小收边。");
  if (backdropRemnantProb >= 0.5) issues.push("人物边缘或脚底残留影棚地面/杂色边缘，建议微调收边与羽化或重新精抠。");
  if (feetGroundedProb < 0.5) issues.push("人物双脚或鞋履不够完整，请核对脚部边缘或重新生成全身人物。");
  if (samePersonProb !== undefined && samePersonProb < 0.5) issues.push("框外人物五官与原片主角一致性偏低，建议核对后再导出。");

  const result: ShiguangJevCutoutQcResponse = {
    scene: "cutout-qc", available: true, latencyMs: res.latencyMs, passed: issues.length === 0,
    garmentEatenProb, backdropRemnantProb, feetGroundedProb,
    ...(samePersonProb !== undefined ? { samePersonProb } : {}),
    outsideEyesCenter, issues,
    suggestHighFidelityMatting:
      garmentEatenProb >= 0.5 || backdropRemnantProb >= 0.55 || (samePersonProb !== undefined && samePersonProb < 0.5),
  };
  setCached(cacheKey, result);
  return result;
}

/** 两张照片一起看：拍的是什么类型、什么人，用来选墙和文案。 */
export async function runShiguangJevPairRead(photoDataUrls: readonly unknown[]): Promise<ShiguangJevPairReadResponse> {
  const unavailable: ShiguangJevPairReadResponse = { scene: "pair-read", available: false };
  const images = photoDataUrls.map(decodeDataUrl).filter((img) => img !== null);
  if (images.length !== 2) return unavailable;
  const cfg = resolveRuntimeServiceConfig("jev");
  if (!cfg) return unavailable;
  const cacheKey = `pair-read|${cfg.modelId}|${images.map((i) => i.sha256).join(",")}`;
  const cached = getCached<ShiguangJevPairReadResponse>(cacheKey);
  if (cached) return cached;

  const res = await callSystemOne(
    cfg,
    "shiguang-read",
    { task: "Two studio photos belong to the same customer order. Identify what was shot and who is in it, judging both photos together." },
    images,
    ([a, b]) => {
      const both = `photos.${a} and photos.${b}`;
      return {
        scene: choiceQ(
          `Which portrait type describes the people and clothing in ${both}? When several types fit, choose the one listed first.`,
          Object.fromEntries(SHIGUANG_SCENES.map((scene) => [scene.id, scene.criteria])),
        ),
        age: choiceQ(`How old is the main person in ${both}? If there are several people, judge the youngest who is not a baby.`, {
          baby: "about 0 to 2 years old, only when nobody older is present",
          child: "about 3 to 8 years old",
          about_ten: "about 9 to 11 years old",
          teen: "about 12 to 17 years old",
          young_adult: "about 18 to 39 years old",
          mature: "about 40 years old or older",
        }),
        is_female: noulQ(`Is the main person in ${both} female?`, "a girl or woman", "a boy or man"),
        is_group: noulQ(`Does either of ${both} show two or more people together?`, "two or more people in one photo", "only one person in each photo"),
        has_baby: noulQ(`Does either of ${both} show a newborn or an infant under about one year old?`, "a real baby is visible", "no baby, or only a pregnant belly"),
      };
    },
  );
  if (!res) return unavailable;
  const scene = readChoice(res.answers, "scene", SHIGUANG_SCENES.map((item) => item.id));
  const age = readChoice(res.answers, "age", SHIGUANG_AGES);
  const female = readNoul(res.answers, "is_female");
  const group = readNoul(res.answers, "is_group");
  const baby = readNoul(res.answers, "has_baby");
  if (!scene || !age || female === null || group === null || baby === null) return unavailable;
  const result: ShiguangJevPairReadResponse = {
    scene: "pair-read", available: true,
    read: { scene, age, female: female >= 0.5, isGroup: group >= 0.55, hasBaby: baby >= 0.6 },
  };
  setCached(cacheKey, result);
  return result;
}

/** 判断一面空墙适合哪几类客片；Jev 不可用时返回 null，由人来选。 */
export async function runShiguangJevWallScenes(thumbDataUrl: string): Promise<readonly ShiguangSceneId[] | null> {
  const img = decodeDataUrl(thumbDataUrl);
  if (!img) return null;
  const cfg = resolveRuntimeServiceConfig("jev");
  if (!cfg) return null;
  const themed = SHIGUANG_SCENES.filter((scene) => scene.id !== "daily");
  const res = await callSystemOne(
    cfg,
    "shiguang-wall-scenes",
    { task: "Decide which portrait themes an empty studio wall suits, judging its structure, light pattern, and mood. Ignore its colour, because the wall is recoloured later." },
    [img],
    ([ref]) => Object.fromEntries(themed.map((scene) => [
      scene.id,
      noulQ(`Does the empty wall in photos.${ref} clearly suit this theme: ${scene.wallCriteria}?`, "the structure or light pattern clearly fits this theme", "no clear link to this theme"),
    ])),
  );
  if (!res) return null;
  const scored = themed.map((scene) => ({ id: scene.id, prob: readNoul(res.answers, scene.id) }));
  if (scored.some((item) => item.prob === null)) return null;
  const matched = scored
    .filter((item) => (item.prob ?? 0) >= 0.6)
    .sort((a, b) => (b.prob ?? 0) - (a.prob ?? 0))
    .slice(0, 2)
    .map((item) => item.id);
  return matched.length > 0 ? matched : ["daily"];
}

const PITCH_CHOICES = ["up", "level", "down"] as const;

export async function runShiguangJevGazeQc(
  pairCropDataUrl: string,
  headCropDataUrl: string,
): Promise<ShiguangJevGazeQcResponse> {
  const unavailable: ShiguangJevGazeQcResponse = { scene: "gaze-qc", available: false };
  const pairImg = decodeDataUrl(pairCropDataUrl);
  const headImg = decodeDataUrl(headCropDataUrl);
  if (!pairImg || !headImg) return unavailable;
  const cfg = resolveRuntimeServiceConfig("jev");
  if (!cfg) return unavailable;
  const cacheKey = `gaze-qc|${cfg.modelId}|${pairImg.sha256},${headImg.sha256}`;
  const cached = getCached<ShiguangJevGazeQcResponse>(cacheKey);
  if (cached) return cached;

  const res = await callSystemOne(
    cfg,
    "shiguang-check",
    { task: "Verify eye-contact gaze quality between a standing figure on the right and a framed portrait on the left." },
    [pairImg, headImg],
    ([pairRef, headRef]) => ({
      looking_at_camera: noulQ(`In the head close-up photos.${headRef}, is the standing figure looking straight out at the camera instead of turning sideways?`, "eyes directed straight at camera", "eyes turned sideways toward frame"),
      gaze_toward_frame: noulQ(`In photos.${pairRef}, is the standing figure on the right directing their head and gaze toward the framed portrait on the left?`, "gaze clearly directed toward framed portrait", "looking away or blankly forward"),
      hand_covering_inner_photo: noulQ(`In photos.${pairRef}, does the outside standing figure's hand, arm, or body overlap and cover the inner portrait inside the frame?`, "hand/arm/body covers inner portrait", "inner portrait unobstructed"),
      vertical_pitch: choiceQ(`In photos.${pairRef} and photos.${headRef}, what is the vertical pitch of the standing figure's gaze toward the framed portrait?`, {
        up: "looking slightly or clearly upward",
        level: "looking roughly horizontal / eye-level",
        down: "looking slightly or clearly downward",
      }),
    }),
  );
  if (!res) return unavailable;

  const lookingAtCameraProb = readNoul(res.answers, "looking_at_camera");
  const gazeTowardFrameProb = readNoul(res.answers, "gaze_toward_frame");
  const handCoveringInnerProb = readNoul(res.answers, "hand_covering_inner_photo");
  const detectedPitch = readChoice(res.answers, "vertical_pitch", PITCH_CHOICES);
  if (lookingAtCameraProb === null || gazeTowardFrameProb === null || handCoveringInnerProb === null || detectedPitch === null) {
    return unavailable;
  }

  const issues: string[] = [];
  if (lookingAtCameraProb >= 0.55) issues.push("框外人物视线偏向直视镜头，缺少对望感，建议重新生成或微调姿势。");
  if (gazeTowardFrameProb < 0.5) issues.push("框外人物目光未明确投向框内主角，请检查人物站位与视线方向。");
  if (handCoveringInnerProb >= 0.5) issues.push("框外人物手臂或身体疑似遮挡框内原片主体，建议适当增大「人物与框距」。");

  const result: ShiguangJevGazeQcResponse = {
    scene: "gaze-qc", available: true, latencyMs: res.latencyMs, passed: issues.length === 0,
    lookingAtCameraProb, gazeTowardFrameProb, handCoveringInnerProb, detectedPitch, issues,
  };
  setCached(cacheKey, result);
  return result;
}

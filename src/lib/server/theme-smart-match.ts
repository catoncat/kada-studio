import { runAiJsonTask } from "@/lib/server/ai-service";
import type { SmartMatchCandidate } from "@/lib/theme-smart-match-solver";

export interface ThemeSmartMatchPhotoResult {
  /** 0-indexed photo position inside this batch */
  readonly photoIndex: number;
  readonly candidates: readonly SmartMatchCandidate[];
}

export interface ThemeSmartMatchScoreInput {
  readonly themeName: string;
  readonly photoCount: number;
  readonly variantCount: number;
  readonly photoImages: readonly string[];
  readonly variantImages: readonly string[];
}

export type ThemeSmartMatchScoreOutput =
  | {
      readonly ok: true;
      readonly matches: readonly ThemeSmartMatchPhotoResult[];
      readonly model: string;
      readonly cached: boolean;
      readonly latencyMs: number;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly latencyMs: number;
    };

const MAX_REASON_LEN = 26;
const MAX_CANDIDATES_PER_PHOTO = 5;

const record = (raw: unknown): Record<string, unknown> | null =>
  raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;

function sanitizeReason(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/\s+/g, " ")
    .replace(/[A-Za-z0-9#_-]+/g, "")
    .trim()
    .replace(/^[，。；：、,.]+|[，。；：、,.]+$/g, "");
  if (cleaned.length <= MAX_REASON_LEN) return cleaned;
  return cleaned.slice(0, MAX_REASON_LEN).replace(/[，。；：、]$/, "");
}

function parseIndexLabel(raw: unknown, prefix: "P" | "V", maxCount: number): number | null {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    const idx = raw - 1;
    return idx >= 0 && idx < maxCount ? idx : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toUpperCase();
  const match =
    trimmed.match(new RegExp(`^${prefix}\\s*(\\d+)`)) ??
    trimmed.match(/^#?(\d+)$/);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isInteger(num) || num < 1 || num > maxCount) return null;
  return num - 1;
}

export function buildSmartMatchPrompt(input: {
  readonly themeName: string;
  readonly photoCount: number;
  readonly variantCount: number;
  readonly photoSheetCount: number;
  readonly variantSheetCount: number;
}): string {
  const topK = Math.min(MAX_CANDIDATES_PER_PHOTO, input.variantCount);
  const photoRange = input.photoCount === 1 ? "P1" : `P1 至 P${input.photoCount}`;
  const variantRange = `V1 至 V${input.variantCount}`;

  return [
    `你在为商业影楼「一键同款」主题「${input.themeName}」做整组客片智能场景配对。`,
    `前面 ${input.photoSheetCount} 张拼图是客片原图（琥珀色标签 ${photoRange}）；后面 ${input.variantSheetCount} 张拼图是当前主题的全部参考场景（深色标签 ${variantRange}）。`,
    "",
    `请逐一仔细观察每张客片（${photoRange}），从全部参考场景（${variantRange}）中挑出最契合的前 ${topK} 个候选方案并按契合度打分（0-100）。`,
    "",
    "打分优先级（从高到低）：",
    "1. 人数一致（最关键）：单人客片优先配单人参考图，双人/亲子/多人客片优先配同人数参考图；人数明显不符时分数不超过 25。",
    "2. 姿势与动作：站姿、坐姿、蹲姿、行走、骑车、抱道具、倚靠等动作姿态越接近分数越高。",
    "3. 景别与构图：特写/半身/全身、竖构图/横构图、人物在画面中的占比与位置越契合分数越高。",
    "4. 拍摄角度与朝向：平视、俯拍、仰拍、正面/侧面及视线方向越一致分数越高。",
    "",
    "要求：",
    `- 必须覆盖全部 ${input.photoCount} 张客片（${photoRange}），每张返回 ${topK} 个不重复的候选方案，按 score 从高到低排列。`,
    "- 尽量拉开不同候选的分数差距，方便系统为整组客片做全局不重复分配。",
    "- reason 用平实中文写给摄影师看（不超过 18 字），只说构图、姿势、角度或人数特征，不要出现编号或英文。",
    "",
    '严格只返回 JSON：{"matches":[{"photo":"P1","candidates":[{"variant":"V3","score":94,"reason":"单人坐姿俯拍，景别与构图最契合"}]}]}',
  ].join("\n");
}

export function parseSmartMatchScores(
  raw: unknown,
  photoCount: number,
  variantCount: number
): ThemeSmartMatchPhotoResult[] | null {
  const root = record(Array.isArray(raw) ? raw[0] : raw);
  const rawList = Array.isArray(root?.matches)
    ? root.matches
    : Array.isArray(raw)
      ? raw
      : null;
  if (!rawList || rawList.length === 0) return null;

  const byPhoto = new Map<number, SmartMatchCandidate[]>();

  for (const item of rawList) {
    const entry = record(item);
    if (!entry) continue;
    const photoIndex = parseIndexLabel(entry.photo ?? entry.photoId ?? entry.id, "P", photoCount);
    if (photoIndex === null || byPhoto.has(photoIndex)) continue;

    const rawCandidates = Array.isArray(entry.candidates) ? entry.candidates : [];
    const seenVariants = new Set<number>();
    const candidates: SmartMatchCandidate[] = [];

    for (const cItem of rawCandidates) {
      const cObj = record(cItem);
      if (!cObj) continue;
      const variantIndex = parseIndexLabel(
        cObj.variant ?? cObj.variantId ?? cObj.scene ?? cObj.id,
        "V",
        variantCount
      );
      if (variantIndex === null || seenVariants.has(variantIndex)) continue;
      const rawScore = Number(cObj.score);
      const score = Number.isFinite(rawScore)
        ? Math.round(Math.min(100, Math.max(0, rawScore)))
        : 50;
      seenVariants.add(variantIndex);
      candidates.push({
        variantIndex,
        score,
        reason: sanitizeReason(cObj.reason),
      });
      if (candidates.length >= MAX_CANDIDATES_PER_PHOTO) break;
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score);
      byPhoto.set(photoIndex, candidates);
    }
  }

  if (byPhoto.size === 0) return null;

  return Array.from(byPhoto.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([photoIndex, candidates]) => ({ photoIndex, candidates }));
}

export async function runThemeSmartMatchScore(
  input: ThemeSmartMatchScoreInput
): Promise<ThemeSmartMatchScoreOutput> {
  const allImages = [...input.photoImages, ...input.variantImages];
  const result = await runAiJsonTask({
    taskName: "theme-smart-match",
    model: "auto/deepseek-v4.1-flash",
    reasoningEffort: "none",
    fallbackModels: ["google/models/gemini-flash-lite-latest"],
    timeoutMs: 28_000,
    maxTokens: Math.min(6_000, Math.max(1_400, input.photoCount * 280)),
    temperature: 0.15,
    images: allImages,
    systemPrompt:
      "你是商业人像影楼资深美术指导，擅长根据人物数量、姿势、构图景别与拍摄角度做客片与样片场景的精准匹配。只返回严格 JSON。",
    userPrompt: buildSmartMatchPrompt({
      themeName: input.themeName,
      photoCount: input.photoCount,
      variantCount: input.variantCount,
      photoSheetCount: input.photoImages.length,
      variantSheetCount: input.variantImages.length,
    }),
    parse: (raw) => parseSmartMatchScores(raw, input.photoCount, input.variantCount),
  });

  if (!result.ok) {
    console.warn(`[theme-smart-match] score failed: ${result.reason} (${result.latencyMs}ms)`);
    return { ok: false, reason: result.reason, latencyMs: result.latencyMs };
  }

  return {
    ok: true,
    matches: result.data,
    model: result.model,
    cached: result.cached,
    latencyMs: result.latencyMs,
  };
}

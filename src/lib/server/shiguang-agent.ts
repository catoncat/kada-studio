import { getShiguangCopyByNo } from "@/data/shiguang-catalog";
import { getShiguangCopyTextLayout } from "@/data/shiguang-copy-text";
import type { ShiguangTone, ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { runAiJsonTask, type AiTaskResult } from "@/lib/server/ai-service";
import { allowedCopies, allowedWalls, planLooks, sceneLabel, type ShiguangClothing, type ShiguangPairRead } from "@/lib/shiguang-auto-plan";
import { hueGap, lchToHex, normalizeHexColor, rgbToLch, hexToRgb } from "@/lib/shiguang-tone";
import type { ShiguangAgentLook, ShiguangAgentPick, ShiguangAgentVerdict } from "@/types/shiguang-agent";

type ShiguangCandidate = Pick<ShiguangAgentLook, "wallId" | "copyNo">;

const LOOKS = 3;
const MAX_TINT_CHROMA = 28;
const MAX_LIGHTNESS_SHIFT = 22;
const MAX_SHADE = 20;
const MAX_REASON = 48;
/** 鲜艳度低于这个数的衣服算白、黑、灰，不拿来给墙换色。 */
const NEUTRAL_CHROMA = 8;
/** 顾客可能就在旁边看屏幕：理由里不出现年龄、长相、身材的判断。 */
const UNKIND = /岁|年龄|年纪|中年|老年|年轻|显老|身材|胖|瘦|肤色|皮肤|长相|颜值/;

/** 只给 AI 看的选墙依据，出现在理由里顾客看不懂。 */
const INTERNAL = /门店|标注|首选|百搭|[无没][^，。；]{0,4}图案/;

const WRITING_RULES = [
  "理由写给影楼的摄影师和顾客看，用平实的中文，每句不超过 24 个字。",
  "只说照片里真实看得见的：造型、配饰、衣服的颜色和材质、墙上的光影和图案、文案的意思。看不清就不写。",
  "不要提年龄、长相、身材、皮肤，不要写“高级感”“氛围感”这类空话，不要出现编号和英文。",
  "门店标注、首选、有没有图案只供你挑选时参考，理由里不要提，直接说这面墙和这位顾客的造型怎么搭。",
].join("\n");

const record = (raw: unknown): Record<string, unknown> | null =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;

/** 有的模型会把结果多包一层数组。 */
const unwrap = (raw: unknown) => record(Array.isArray(raw) ? raw[0] : raw);

function reason(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const text = (raw.replace(/\s+/g, " ").match(/[^，。；]+[，。；]?/g) ?? [])
    .filter((clause) => !INTERNAL.test(clause)).join("").trim().replace(/[，。；.]$/, "");
  if (UNKIND.test(text)) return "";
  if (text.length <= MAX_REASON) return text;
  // 太长时在标点处收住，不留半句话。
  const head = text.slice(0, MAX_REASON);
  const stop = Math.max(...["。", "；", "，"].map((mark) => head.lastIndexOf(mark)));
  return stop > 10 ? head.slice(0, stop) : head;
}

/** 理由要和成片一致：换色没有采用、或深墙换完并不浅时，不照抄 AI 的说法。 */
function toneReason(look: Record<string, unknown>, wall: ShiguangTone, tintHex: string | undefined, neutral: boolean): string {
  if (neutral && look.tint) return "衣服是黑白灰，保留墙的原色";
  const why = reason(look.whyTone);
  return tintHex && wall === "dark" && /[浅淡]/.test(why) ? "墙色往衣服的颜色靠" : why;
}

/** AI 可以自由选背景色，但不许比衣服更抢眼，也不许把墙调到失真。 */
export function clampAgentTone(wallRgb: readonly [number, number, number], tint: unknown, shade: unknown): ShiguangAgentLook["wallTone"] {
  const wall = rgbToLch(wallRgb);
  const hex = typeof tint === "string" ? normalizeHexColor(tint) : null;
  const wanted = hex ? rgbToLch(hexToRgb(hex)) : null;
  const same = wanted && Math.abs(wanted.l - wall.l) < 6 && Math.abs(wanted.c - wall.c) < 6 && hueGap(wanted.h, wall.h) < 12;
  const tintHex = wanted && !same
    ? lchToHex({
        l: Math.min(wall.l + MAX_LIGHTNESS_SHIFT, Math.max(wall.l - MAX_LIGHTNESS_SHIFT, wanted.l)),
        c: Math.min(MAX_TINT_CHROMA, wanted.c),
        h: wanted.h,
      })
    : undefined;
  const amount = typeof shade === "number" && Number.isFinite(shade)
    ? Math.round(Math.min(MAX_SHADE, Math.max(-MAX_SHADE, shade))) : 0;
  return tintHex || amount ? { ...(tintHex ? { tintHex } : {}), shade: amount } : undefined;
}

/** 程序取样能给出准确的色值，但分不清衣服和手里的道具，所以衣服是什么颜色以 AI 看到的为准。 */
function toneRule(clothing: ShiguangClothing | null): string {
  const sampled = clothing && clothing.hue !== null
    ? `程序取样的颜色是 ${lchToHex({ l: clothing.lightness, c: clothing.chroma, h: clothing.hue })}，可能混进了道具或背景，和图里的衣服对不上就不用它。`
    : "";
  return [
    `- 背景色：先看图认出衣服的主要颜色，手里的蛋糕、花、玩具不算衣服。${sampled}`,
    "衣服是白、黑、灰，或墙的原色和衣服同色系时，tint 填 null，保留原色。衣服有明显颜色、和墙的原色不同色系时，3 套里至少 1 套把 tint 设成和衣服同色系的低饱和颜色，至少 1 套保留原色，方便比较。",
    "tint 改变的是墙的色调，深墙换色后仍是深墙，理由按换色后的样子写。",
    "shade 是整体深浅，-20 到 20，多数情况填 0；衣服和墙一样深浅、人会融进墙里时才调。",
  ].join("");
}

export function buildPickPrompt(
  library: ShiguangWallLibrary, read: ShiguangPairRead | null, clothing: ShiguangClothing | null,
): string {
  const walls = allowedWalls(library, read).map((card) => {
    const suits = card.scenes.map((id) => sceneLabel(id) + (library.firstPicks[id] === card.style.id ? "(首选)" : ""));
    return `${card.style.id} ${card.style.label}｜${card.tone === "dark" ? "深墙" : "浅墙"}｜原色 rgb(${card.style.wallToneRgb.join(",")})｜门店标注适合：${suits.join("、")}｜${card.style.desc}`;
  });
  const copies = allowedCopies(read).map((no) => {
    const lines = getShiguangCopyTextLayout(no)?.rows.map(([text]) => text).filter((text) => /\p{Script=Han}/u.test(text)) ?? [];
    return `${no} ${getShiguangCopyByNo(no).label.replace(/（.*）$/, "")}：${lines.join("／")}`;
  });
  return [
    "影楼产品《时光对望》：左页是墙和一首文案，右页的墙上挂着顾客的一张照片，顾客本人站在画框外，看向画框里的自己。",
    "第 1 张图：左边是挂进画框的照片，右边是站在画框外的人（影棚背景会被去掉，只留下人）。其余的图是可用的空墙，左上角是墙的编号。",
    "请看着图，为这位顾客配 3 套各不相同的方案，按推荐程度排序。",
    "",
    "怎么选：",
    "- 墙：先从门店标注适合这类照片的墙里选，再看图案和光影跟造型是否呼应、深浅能不能衬出人。标注适合的不足 3 面时，用没有图案的墙补齐。3 套用 3 面不同的墙。",
    toneRule(clothing),
    "- 文案：只能从下面的清单选，意思要合适。3 套尽量用不同的文案。《恰好十岁》不要放在第 1 套。",
    "",
    read ? `照片类型：${sceneLabel(read.scene)}。` : "",
    "可用的墙：", ...walls, "",
    "可用的文案：", ...copies, "",
    WRITING_RULES,
    "",
    '只返回 JSON：{"saw":"照片里的衣服和配饰，一句话，不写谁在画框里外","clothes":"衣服主要颜色 #RRGGBB，不算手里的东西","looks":[{"wall":"编号","tint":"#RRGGBB 或 null","shade":0,"copy":"编号","whyWall":"为什么用这面墙","whyTone":"背景为什么保留原色，或为什么调成这个颜色","whyCopy":"为什么用这首文案"}]}',
  ].filter((line, i, all) => line || all[i - 1]).join("\n");
}

export function parsePick(
  raw: unknown, library: ShiguangWallLibrary, read: ShiguangPairRead | null, clothing: ShiguangClothing | null,
): ShiguangAgentPick | null {
  const root = unwrap(raw);
  if (!root || !Array.isArray(root.looks)) return null;
  const walls = allowedWalls(library, read);
  const copies = allowedCopies(read);
  const clothes = typeof root.clothes === "string" ? normalizeHexColor(root.clothes) : null;
  const neutral = clothes !== null && rgbToLch(hexToRgb(clothes)).c < NEUTRAL_CHROMA;
  const looks: ShiguangAgentLook[] = [];
  for (const item of root.looks) {
    const look = record(item);
    // 编号后面有时会带上名字，如「09 家的样子」。
    const wallId = String(look?.wall ?? "").trim().split(/\s/)[0];
    const card = walls.find((entry) => entry.style.id === wallId);
    const copyNo = String(look?.copy ?? "").trim().split(/\s/)[0].padStart(2, "0");
    if (!look || !card || !copies.includes(copyNo) || looks.some((entry) => entry.wallId === card.style.id)) continue;
    const wallTone = clampAgentTone(card.style.wallToneRgb, neutral ? null : look.tint, look.shade);
    looks.push({
      wallId: card.style.id, copyNo, ...(wallTone ? { wallTone } : {}),
      whyWall: reason(look.whyWall), whyTone: toneReason(look, card.tone, wallTone?.tintHex, neutral), whyCopy: reason(look.whyCopy),
    });
    if (looks.length === LOOKS) break;
  }
  if (looks.length === 0) return null;
  // 有方案被拦下时用搭配表补满，后面才有得比较。
  for (const { wallId, wallTone, copyNo, whyWall = "", whyTone = "" } of planLooks(library, read, clothing && neutral ? { ...clothing, hue: null } : clothing)) {
    if (looks.length < LOOKS && !looks.some((entry) => entry.wallId === wallId)) {
      looks.push({ wallId, copyNo, ...(wallTone ? { wallTone } : {}), whyWall, whyTone, whyCopy: "" });
    }
  }
  return { saw: reason(root.saw), looks };
}

export function buildJudgePrompt(looks: readonly ShiguangCandidate[], library: ShiguangWallLibrary): string {
  const label = (id: string) => library.cards.find((card) => card.style.id === id)?.style.label ?? "";
  return [
    "影楼产品《时光对望》。第 1 张图：左边是挂进画框的照片，右边是将要站在画框外的人（影棚背景会被去掉）。",
    `第 2 张图从上到下是 ${looks.length} 套真实小样，左上角是序号。人物还没有放上去，会站在画框右边。`,
    ...looks.map((look, i) => `第 ${i + 1} 套：${label(look.wallId)}，文案《${getShiguangCopyByNo(look.copyNo).label.replace(/（.*）$/, "")}》。`),
    "请看着小样选出最终方案。依次看：人站上去能不能从墙里衬出来；墙色和框内照片、衣服放在一起顺不顺眼；左页文案看不看得清；图案和造型搭不搭。",
    WRITING_RULES,
    '只返回 JSON：{"choice":1,"why":"比较小样后为什么选这一套，只写一句，不超过 30 个字"}',
  ].join("\n");
}

export function parseVerdict(raw: unknown, count: number): ShiguangAgentVerdict | null {
  const root = unwrap(raw);
  const choice = Number(root?.choice);
  return root && Number.isInteger(choice) && choice >= 1 && choice <= count ? { choice: choice - 1, why: reason(root.why) } : null;
}

/** 实测 Gemini 3.6 Flash 配色更准但偶尔很慢，超时就换 Flash-Lite；定稿只需比较三张图，直接用 Flash-Lite。 */
const FAST_MODEL = "google/models/gemini-flash-lite-latest";
const PICK_MODEL = "google/models/gemini-3.6-flash";
const SYSTEM = "你是影楼的资深版面设计师，看图做决定，只返回 JSON。";

function settle<T>(step: string, result: AiTaskResult<T>): T | null {
  if (result.ok) return result.data;
  console.warn(`[shiguang-agent] ${step} failed: ${result.reason} (${result.latencyMs}ms)`);
  return null;
}

export async function runShiguangAgentPick(
  library: ShiguangWallLibrary, read: ShiguangPairRead | null, clothing: ShiguangClothing | null, images: readonly string[],
): Promise<ShiguangAgentPick | null> {
  const result = await runAiJsonTask({
    taskName: "shiguang-pick", model: PICK_MODEL, reasoningEffort: "low", fallbackModels: [FAST_MODEL],
    timeoutMs: 25_000, maxTokens: 6_000, temperature: 0.3, images, systemPrompt: SYSTEM,
    userPrompt: buildPickPrompt(library, read, clothing),
    parse: (raw) => parsePick(raw, library, read, clothing),
  });
  return settle("pick", result);
}

export async function runShiguangAgentJudge(
  library: ShiguangWallLibrary, looks: readonly ShiguangCandidate[], images: readonly string[],
): Promise<ShiguangAgentVerdict | null> {
  const result = await runAiJsonTask({
    taskName: "shiguang-judge", model: FAST_MODEL, fallbackModels: [],
    timeoutMs: 25_000, maxTokens: 2_000, temperature: 0.3, images, systemPrompt: SYSTEM,
    userPrompt: buildJudgePrompt(looks, library),
    parse: (raw) => parseVerdict(raw, looks.length),
  });
  return settle("judge", result);
}

import { getShiguangCopyByNo } from "@/data/shiguang-catalog";
import { getShiguangCopyTextLayout } from "@/data/shiguang-copy-text";
import type { ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { runAiJsonTask } from "@/lib/server/ai-service";
import { allowedCopies, allowedWalls, planLooks, sceneLabel, whyTuned, whyWallFits, type ShiguangClothing, type ShiguangPairRead } from "@/lib/shiguang-auto-plan";
import { hueGap, lchToHex, normalizeHexColor, rgbToLch, hexToRgb } from "@/lib/shiguang-tone";
import type { ShiguangAgentLook, ShiguangAgentPick } from "@/types/shiguang-agent";

const LOOKS = 3;
const MAX_TINT_CHROMA = 28;
const MAX_LIGHTNESS_SHIFT = 22;
const MAX_SHADE = 20;
/** 鲜艳度低于这个数的衣服算白、黑、灰，不拿来给墙换色。 */
const NEUTRAL_CHROMA = 8;
/** 《恰好十岁》写明年龄，《第三帧的我》不好懂，都不直接用在成片上。 */
const BACKUP_COPIES: readonly string[] = ["08", "14"];

const record = (raw: unknown): Record<string, unknown> | null =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;

/** 有的模型会把结果多包一层数组。 */
const unwrap = (raw: unknown) => record(Array.isArray(raw) ? raw[0] : raw);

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
    "- 文案：只能从下面的清单选，意思要合适。3 套尽量用不同的文案。《恰好十岁》《第三帧的我》不要放在第 1 套。",
    "",
    read ? `照片类型：${sceneLabel(read.scene)}。` : "",
    "可用的墙：", ...walls, "",
    "可用的文案：", ...copies, "",
    '不写理由。只返回 JSON：{"clothes":"衣服主要颜色 #RRGGBB，不算手里的东西","looks":[{"wall":"编号","tint":"#RRGGBB 或 null","shade":0,"copy":"编号"}]}',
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
      whyWall: whyWallFits(card, read), whyTone: neutral && !wallTone ? "衣服是黑白灰，保留墙的原色" : whyTuned(wallTone),
    });
    if (looks.length === LOOKS) break;
  }
  if (looks.length === 0) return null;
  // 有方案被拦下时用搭配表补满，人才有得换。
  for (const { wallId, wallTone, copyNo, whyWall = "", whyTone = "" } of planLooks(library, read, clothing && neutral ? { ...clothing, hue: null } : clothing)) {
    if (looks.length < LOOKS && !looks.some((entry) => entry.wallId === wallId)) {
      looks.push({ wallId, copyNo, ...(wallTone ? { wallTone } : {}), whyWall, whyTone });
    }
  }
  const spare = looks.find(({ copyNo }) => !BACKUP_COPIES.includes(copyNo));
  if (spare && BACKUP_COPIES.includes(looks[0].copyNo)) {
    const { copyNo } = looks[0];
    return { looks: looks.map((look) => (look === looks[0] ? { ...look, copyNo: spare.copyNo } : look === spare ? { ...look, copyNo } : look)) };
  }
  return { looks };
}

/** 只让 AI 直接给结论：不思考、不写理由时 2 到 5 秒就有结果；超时换 Flash-Lite。 */
export async function runShiguangAgentPick(
  library: ShiguangWallLibrary, read: ShiguangPairRead | null, clothing: ShiguangClothing | null, images: readonly string[],
): Promise<ShiguangAgentPick | null> {
  const result = await runAiJsonTask({
    taskName: "shiguang-pick", model: "auto/deepseek-v4.1-flash", reasoningEffort: "none",
    fallbackModels: ["google/models/gemini-flash-lite-latest"],
    timeoutMs: 12_000, maxTokens: 6_000, temperature: 0.3, images,
    systemPrompt: "你是影楼的资深版面设计师，看图做决定，只返回 JSON。",
    userPrompt: buildPickPrompt(library, read, clothing),
    parse: (raw) => parsePick(raw, library, read, clothing),
  });
  if (result.ok) return result.data;
  console.warn(`[shiguang-agent] pick failed: ${result.reason} (${result.latencyMs}ms)`);
  return null;
}

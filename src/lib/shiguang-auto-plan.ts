import {
  createDefaultLeftMount,
  getShiguangStyleById,
  SHIGUANG_COPY_TEMPLATES,
  type ShiguangEditionId,
  type ShiguangOrderState,
  type ShiguangWallTone,
} from "@/data/shiguang-catalog";
import {
  rankWallsForPhoto,
  SHIGUANG_SCENES,
  type ShiguangSceneId,
  type ShiguangTone,
  type ShiguangWallCard,
  type ShiguangWallLibrary,
} from "@/data/shiguang-wall-cards";
import { hueGap, lchToHex, rgbToLch } from "@/lib/shiguang-tone";

export const SHIGUANG_AGES = ["baby", "child", "about_ten", "teen", "young_adult", "mature"] as const;
export type ShiguangAge = (typeof SHIGUANG_AGES)[number];

/** Jev 从两张照片里认出的内容；认不出时为 null，按通用搭配出片。 */
export interface ShiguangPairRead {
  readonly scene: ShiguangSceneId;
  readonly age: ShiguangAge;
  readonly female: boolean;
  readonly isGroup: boolean;
  readonly hasBaby: boolean;
}

/** 衣服的颜色。hue 为 null 表示黑白灰，没有明显色调。 */
export interface ShiguangClothing {
  readonly tone: ShiguangTone;
  readonly lightness: number;
  readonly chroma: number;
  readonly hue: number | null;
}

export interface ShiguangLook {
  readonly wallId: string;
  readonly wallTone?: ShiguangWallTone;
  readonly copyNo: string;
  readonly framePresetId: string;
  /** 选它时的理由，显示在制作过程里。 */
  readonly whyWall?: string;
  readonly whyTone?: string;
  readonly whyCopy?: string;
}

/** 生成一次框外人物。issues 为 null 表示没能检查，没有这一项表示还没检查。 */
export interface ShiguangFigureTry {
  readonly seconds?: number;
  readonly issues?: readonly string[] | null;
  readonly failed?: "failed" | "unknown";
}

/** 制作过程的记录。选中的墙、颜色、文案和理由看 looks 的第一套。 */
export interface ShiguangAutoTrace {
  readonly saw?: string;
  /** AI 比较过几套小样，以及为什么选定第一套。 */
  readonly compared?: { readonly count: number; readonly why: string };
  readonly figures: readonly ShiguangFigureTry[];
  readonly seconds?: number;
}

export interface ShiguangAutoPlan {
  readonly read: ShiguangPairRead | null;
  readonly clothing: ShiguangClothing | null;
  /** 第一套用于成片，其余是备选；换一套不用重新生成人物。 */
  readonly looks: readonly ShiguangLook[];
  /** 人物检查后仍需要人看一眼的地方。 */
  readonly figureNote?: string;
  /** 早先的单子没有。 */
  readonly trace?: ShiguangAutoTrace;
}

const MAX_LOOKS = 3;

export const sceneLabel = (id: ShiguangSceneId) => SHIGUANG_SCENES.find((scene) => scene.id === id)?.label ?? "";

/** 文案按人来配。《恰好十岁》写明了年龄，AI 只能估个大概，所以只作备选。 */
function copiesFor(read: ShiguangPairRead | null): readonly string[] {
  if (!read) return ["01", "03", "11"];
  if (read.hasBaby && read.scene === "wedding") return ["21", "23", "22", "24", "25"];
  if (read.hasBaby && read.scene === "newborn") return ["16", "18", "20", "19", "17"];
  const young = read.age === "baby" || read.age === "child" || read.age === "about_ten";
  if (read.scene === "family" || (read.isGroup && young)) return ["09", "24", "01"];
  if (read.isGroup) return ["01", "13", "03"];
  if (read.age === "about_ten") return ["04", "05", "08"];
  if (young) return ["05", "04", "06"];
  if (read.age === "teen") return ["07", "11", "06"];
  if (!read.female) return ["02", "11", "07"];
  return read.age === "mature" ? ["10", "12", "15"] : ["15", "03", "13"];
}

/** 这几类的墙上有皇冠、花蝶、远山、拱窗，用在别的照片上会文不对题。 */
const MOTIF_SCENES: readonly ShiguangSceneId[] = ["wedding", "crown", "fairy", "chinese"];

/** AI 选墙时的可选范围，图和清单都按它给。 */
export function allowedWalls(library: ShiguangWallLibrary, read: ShiguangPairRead | null): readonly ShiguangWallCard[] {
  return library.cards.filter(({ enabled, scenes }) => enabled &&
    (!read || scenes.length === 0 || scenes.some((id) => id === read.scene || !MOTIF_SCENES.includes(id))));
}

/** AI 自己挑文案时的可选范围：写明了身份的文案，对得上人才给。 */
export function allowedCopies(read: ShiguangPairRead | null): readonly string[] {
  const young = read?.age === "baby" || read?.age === "child" || read?.age === "about_ten";
  return SHIGUANG_COPY_TEMPLATES.filter(({ no, audienceKind }) => {
    if (audienceKind === "general") return true;
    if (!read) return false;
    if (audienceKind === "family") return read.isGroup;
    if (audienceKind === "maternity") return read.hasBaby && read.scene === "newborn";
    if (audienceKind === "wedding") return read.hasBaby && read.scene === "wedding";
    if (audienceKind === "child") return young && !read.isGroup && (no !== "08" || read.age === "about_ten");
    // 「半生」两首只适合有阅历的女性。
    return read.female && !read.isGroup && (read.age === "mature" || (read.age === "young_adult" && no === "15"));
  }).map(({ no }) => no);
}

const FRAME_BY_SCENE: Readonly<Record<ShiguangSceneId, string>> = {
  wedding: "champagne_brush", newborn: "warm_oak", crown: "champagne_brush", fairy: "ivory_matte",
  chinese: "walnut_grain", dance: "ivory_matte", suit: "matte_black", jacket: "matte_black",
  family: "warm_oak", gown: "champagne_brush", sweet: "ivory_matte", daily: "matte_black",
};

export function frameFor(read: ShiguangPairRead | null, wallTone: ShiguangTone): string {
  return wallTone === "dark" ? "champagne_brush" : FRAME_BY_SCENE[read?.scene ?? "daily"];
}

/**
 * 墙先选好，再定背景色：墙的色调和衣服本来就接近时保留原色，差得远才往衣服的色系调，
 * 并压低鲜艳度，不和衣服抢眼。衣服和墙一样深浅时，把墙调开一点，免得人融进背景。
 */
export function tuneWallTone(
  wallRgb: readonly [number, number, number],
  clothing: ShiguangClothing | null,
): ShiguangWallTone | undefined {
  if (!clothing) return undefined;
  const wall = rgbToLch(wallRgb);
  const offHue = clothing.hue !== null && (wall.c < 6 || hueGap(wall.h, clothing.hue) > 40);
  const tintHex = offHue && clothing.hue !== null
    ? lchToHex({ l: wall.l, c: Math.max(12, Math.min(24, clothing.chroma * 0.5)), h: clothing.hue })
    : undefined;
  const shade = Math.abs(clothing.lightness - wall.l) >= 8 ? 0 : wall.l > 50 ? -14 : 14;
  return tintHex || shade ? { ...(tintHex ? { tintHex } : {}), shade } : undefined;
}

/** 选这面墙的依据，显示在制作过程里。 */
export function whyWallFits(card: ShiguangWallCard, read: ShiguangPairRead | null): string {
  const scene = read?.scene ?? "daily";
  return card.scenes.includes(scene) ? `搭配表里适合「${sceneLabel(scene)}」` : "搭配表里的通用墙";
}

export function whyTuned(tuned: ShiguangWallTone | undefined): string {
  if (tuned?.tintHex) return "墙色往衣服的颜色靠";
  if (tuned?.shade) return tuned.shade < 0 ? "墙调深一点，和衣服拉开" : "墙调浅一点，和衣服拉开";
  return "原色和衣服协调，保留";
}

/** 按搭配表排出几套；AI 没有给出方案时就用它。 */
export function planLooks(
  library: ShiguangWallLibrary,
  read: ShiguangPairRead | null,
  clothing: ShiguangClothing | null,
): readonly ShiguangLook[] {
  const scene = read?.scene ?? "daily";
  const tone = clothing?.tone ?? "light";
  const walls: ShiguangWallCard[] = [];
  for (const card of [...rankWallsForPhoto(library, scene, tone), ...rankWallsForPhoto(library, "daily", tone)]) {
    if (walls.length < MAX_LOOKS && !walls.includes(card)) walls.push(card);
  }
  const copies = [...copiesFor(read)];
  return walls.map((card) => {
    const { style, tone: wallTone } = card;
    // 这面墙的官配文案也适合这位顾客时优先用官配；《恰好十岁》除外，见 copiesFor。
    const paired = style.recommendedCopyNo === "08" ? -1 : copies.indexOf(style.recommendedCopyNo);
    const [copyNo] = copies.splice(Math.max(0, paired), 1);
    const tuned = tuneWallTone(style.wallToneRgb, clothing);
    return {
      wallId: style.id,
      ...(tuned ? { wallTone: tuned } : {}),
      copyNo,
      framePresetId: frameFor(read, wallTone),
      whyWall: whyWallFits(card, read),
      whyTone: whyTuned(tuned),
    };
  });
}

export function lookPatch(look: ShiguangLook): Partial<ShiguangOrderState> {
  const style = getShiguangStyleById(look.wallId);
  return {
    title: `${style.id} ${style.label}`,
    wall: { kind: "builtin", styleId: style.id },
    wallTone: look.wallTone,
    mount: createDefaultLeftMount(style),
    copy: { kind: "stock", copyNo: look.copyNo },
    framePresetId: look.framePresetId,
    frameTone: undefined,
  };
}

/** 抱着新生儿、或带宝宝的婚纱合影，用上门新生儿的站位和抠图要求。 */
export function editionFor(read: ShiguangPairRead | null, outsideIsGroup: boolean): ShiguangEditionId {
  if (!read?.hasBaby || !outsideIsGroup) return "standard";
  return read.scene === "wedding" ? "newborn-wedding" : read.scene === "newborn" ? "newborn-maternity" : "standard";
}

import {
  createDefaultLeftMount,
  getShiguangStyleById,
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
  readonly label: string;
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
}

export interface ShiguangAutoPlan {
  readonly read: ShiguangPairRead | null;
  readonly clothing: ShiguangClothing | null;
  /** 第一套用于成片，其余是备选；换一套不用重新生成人物。 */
  readonly looks: readonly ShiguangLook[];
  /** 人物检查后仍需要人看一眼的地方。 */
  readonly figureNote?: string;
}

const MAX_LOOKS = 3;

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

const FRAME_BY_SCENE: Readonly<Record<ShiguangSceneId, string>> = {
  wedding: "champagne_brush", newborn: "warm_oak", crown: "champagne_brush", fairy: "ivory_matte",
  chinese: "walnut_grain", dance: "ivory_matte", suit: "matte_black", jacket: "matte_black",
  family: "warm_oak", gown: "champagne_brush", sweet: "ivory_matte", daily: "matte_black",
};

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
  return walls.map(({ style, tone: wallTone }) => {
    // 这面墙的官配文案也适合这位顾客时优先用官配；《恰好十岁》除外，见 copiesFor。
    const paired = style.recommendedCopyNo === "08" ? -1 : copies.indexOf(style.recommendedCopyNo);
    const [copyNo] = copies.splice(Math.max(0, paired), 1);
    const tuned = tuneWallTone(style.wallToneRgb, clothing);
    return {
      wallId: style.id,
      ...(tuned ? { wallTone: tuned } : {}),
      copyNo,
      framePresetId: wallTone === "dark" ? "champagne_brush" : FRAME_BY_SCENE[scene],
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

const AGE_LABEL: Readonly<Record<ShiguangAge, string>> = {
  baby: "宝宝", child: "小朋友", about_ten: "十岁左右", teen: "少年", young_adult: "成年", mature: "中年以上",
};

/** 给人看的理由：看到了什么，背景为什么是这个颜色。 */
export function explainPlan(plan: ShiguangAutoPlan, wallTone: ShiguangWallTone | undefined): readonly string[] {
  const { read, clothing } = plan;
  const lines: string[] = [];
  if (read) {
    const scene = SHIGUANG_SCENES.find((item) => item.id === read.scene)?.label ?? "";
    lines.push(`照片：${scene}，${read.isGroup ? "合影" : AGE_LABEL[read.age]}`);
  } else {
    lines.push("AI 没看清照片，先用了通用搭配");
  }
  if (clothing) {
    lines.push(
      wallTone?.tintHex
        ? `衣服：${clothing.label}，背景往同色系调`
        : wallTone?.shade
          ? `衣服：${clothing.label}，背景调${wallTone.shade < 0 ? "深" : "浅"}一点衬出人物`
          : `衣服：${clothing.label}，墙的原色就合适`,
    );
  }
  return lines;
}

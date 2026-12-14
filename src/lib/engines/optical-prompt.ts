import { clamp } from "./_shared";

export type FramingOption = "closeup" | "half" | "medium" | "full";
export type FocalLengthOption = 35 | 50 | 85 | 135;
export type LightQualityOption = "soft" | "hard" | "rim";
export type SpecialLightEffect =
  | "none"
  | "blinds"
  | "tyndall"
  | "ripple"
  | "sunset-rim"
  | "rembrandt"
  | "butterfly"
  | "dappled";

export interface CameraOpticalParams {
  azimuth: number;           // -180..180 deg (0 = front)
  elevation: number;         // -45..80 deg (0 = eye-level)
  framing: FramingOption;
  focalMm: FocalLengthOption;
}

export interface LightingOpticalParams {
  mainAzimuth: number;       // -180..180 deg
  mainElevation: number;     // -45..80 deg
  fillEnabled: boolean;
  fillAzimuth?: number;      // -180..180 deg (default opposite/low fill)
  fillElevation?: number;    // -45..80 deg
  quality: LightQualityOption;
  colorTempK: number;        // 2800..8000 K
  fillColorTempK?: number;   // 2800..8000 K
  specialEffect?: SpecialLightEffect;
}

export interface CompiledOpticalPrompt {
  chipLabel: string;
  promptClause: string;
}

export const DEFAULT_CAMERA_OPTICAL_PARAMS: CameraOpticalParams = {
  azimuth: 0,
  elevation: 8,
  framing: "half",
  focalMm: 85,
};

export const DEFAULT_LIGHTING_OPTICAL_PARAMS: LightingOpticalParams = {
  mainAzimuth: -45,
  mainElevation: 38,
  fillEnabled: true,
  fillAzimuth: 45,
  fillElevation: 0,
  quality: "soft",
  colorTempK: 5200,
  fillColorTempK: 5600,
  specialEffect: "none",
};

export const CAMERA_AZIMUTH_PRESETS: readonly { label: string; angle: number }[] = [
  { label: "正面", angle: 0 },
  { label: "右前 45°", angle: 45 },
  { label: "右侧 90°", angle: 90 },
  { label: "右后 135°", angle: 135 },
  { label: "背面 180°", angle: 180 },
  { label: "左后 -135°", angle: -135 },
  { label: "左侧 -90°", angle: -90 },
  { label: "左前 -45°", angle: -45 },
];

export const CAMERA_ELEVATION_PRESETS: readonly { label: string; angle: number }[] = [
  { label: "低机位仰拍", angle: -22 },
  { label: "微仰拍", angle: -10 },
  { label: "平视视角", angle: 0 },
  { label: "略微俯拍", angle: 16 },
  { label: "高角度俯拍", angle: 36 },
  { label: "顶视鸟瞰", angle: 64 },
];

export const CAMERA_FRAMING_OPTIONS: readonly {
  id: FramingOption;
  label: string;
  radius: number;
  promptDesc: string;
}[] = [
  { id: "closeup", label: "特写", radius: 2.05, promptDesc: "面部特写构图，聚焦眼神光与肌肤微距质感" },
  { id: "half", label: "半身", radius: 2.85, promptDesc: "经典半身肖像景别，兼顾人物神态与服装版型" },
  { id: "medium", label: "中景", radius: 3.75, promptDesc: "中景构图（膝上/腰身），平衡人物姿态与环境氛围" },
  { id: "full", label: "全景", radius: 4.95, promptDesc: "全身全景构图，完整展现人物比例与空间纵深" },
];

export const CAMERA_FOCAL_OPTIONS: readonly {
  mm: FocalLengthOption;
  fov: number;
  label: string;
  promptDesc: string;
}[] = [
  { mm: 35, fov: 56, label: "35mm 广角", promptDesc: "35mm 人文广角镜头，适度环境透视张力与空间代入感" },
  { mm: 50, fov: 42, label: "50mm 标准", promptDesc: "50mm 标准人眼视角，透视自然真实无畸变" },
  { mm: 85, fov: 27, label: "85mm 人像", promptDesc: "85mm f/1.4 经典人像镜头，柔美奶油虚化与立体五官压缩" },
  { mm: 135, fov: 18, label: "135mm 长焦", promptDesc: "135mm f/1.8 长焦空气切割感，极致背景虚化与空间压缩" },
];

export const LIGHT_QUALITY_OPTIONS: readonly {
  id: LightQualityOption;
  label: string;
  shortLabel: string;
  desc: string;
}[] = [
  { id: "soft", label: "柔光漫射", shortLabel: "柔光", desc: "八角柔光箱漫射光质，阴影边缘柔和自然、肤质细腻" },
  { id: "hard", label: "硬光高反差", shortLabel: "硬光", desc: "裸灯硬质直射光，高光锐利、投影边界清晰极具时尚大片感" },
  { id: "rim", label: "轮廓边缘光", shortLabel: "轮廓光", desc: "高强度边缘轮廓勾勒光，使主体从深色背景中立体剥离" },
];

export const SPECIAL_LIGHT_EFFECT_PRESETS: readonly {
  id: SpecialLightEffect;
  label: string;
  promptDesc: string;
}[] = [
  { id: "none", label: "常规棚拍", promptDesc: "" },
  { id: "blinds", label: "百叶窗", promptDesc: "阳光穿过木质百叶窗投射斑驳几何格栅投影光斑（Gobo 光影），增强前卫杂志高级感" },
  { id: "tyndall", label: "丁达尔", promptDesc: "空气感丁达尔效应体积光束穿透空间，自带微尘耶稣光束与通透景深" },
  { id: "ripple", label: "水波纹", promptDesc: "水面折射波光粼粼的动态水波纹投影光影散落于人物与背景，灵动清透" },
  { id: "sunset-rim", label: "夕阳逆光", promptDesc: "日落黄金时刻低角度暖金色夕阳逆光，发丝与肩部形成通透金边轮廓辉光" },
  { id: "rembrandt", label: "伦勃朗光", promptDesc: "经典伦勃朗三角侧光布光，暗部脸颊保留标志性倒三角受光区与深邃眼神光" },
  { id: "butterfly", label: "蝴蝶光", promptDesc: "正面高位蝴蝶光，鼻下精致蝶形阴影，肌肤受光匀净通透" },
  { id: "dappled", label: "树影斑驳", promptDesc: "穿过树叶缝隙的自然斑驳光影散落在皮肤与服饰上，富有呼吸感" },
];

/**
 * Convert color temperature (Kelvin) to approximate RGB for 2D/3D stage preview.
 */
export function kelvinToRgb(kelvin: number): { r: number; g: number; b: number } {
  const t = clamp(kelvin, 2000, 10000) / 100;
  let r = 255;
  let g = 255;
  let b = 255;

  if (t <= 66) {
    r = 255;
    g = clamp(99.4708025861 * Math.log(t) - 161.1195681661, 0, 255);
    b = t <= 19 ? 0 : clamp(138.5177312231 * Math.log(t - 10) - 305.0447927307, 0, 255);
  } else {
    r = clamp(329.698727446 * Math.pow(t - 60, -0.1332047592), 0, 255);
    g = clamp(288.1221695283 * Math.pow(t - 60, -0.0755148492), 0, 255);
    b = 255;
  }
  return { r: Math.round(r), g: Math.round(g), b: Math.round(b) };
}

/**
 * Convert 2D spherical lighting stage coordinates (x, y in [-1..1]) to (azimuth, elevation) degrees.
 */
export function lightStageCoordsToAngles(
  x: number,
  y: number
): { azimuth: number; elevation: number } {
  const cx = clamp(x, -1, 1);
  const cy = clamp(y, -1, 1);
  const azimuth = Math.round(cx * 180);
  const elevation = Math.round(clamp(-cy * 60 + 10, -45, 80));
  return { azimuth, elevation };
}

/**
 * Convert (azimuth, elevation) degrees back to 2D lighting stage coordinates [-1..1].
 */
export function lightAnglesToStageCoords(
  azimuth: number,
  elevation: number
): { x: number; y: number } {
  const x = clamp(azimuth / 180, -1, 1);
  const y = clamp(-(elevation - 10) / 60, -1, 1);
  const dist = Math.hypot(x, y);
  if (dist > 1) {
    return { x: x / dist, y: y / dist };
  }
  return { x, y };
}

function normalizeSignedDeg(deg: number): number {
  return (((deg + 180) % 360) + 360) % 360 - 180;
}

function describeCameraAzimuth(deg: number): { short: string; full: string } {
  const norm = normalizeSignedDeg(deg);
  const rounded = Math.round(norm);
  if (Math.abs(norm) <= 15) {
    return { short: "正面", full: "正面平视机位，主体正对镜头" };
  }
  if (norm > 15 && norm <= 68) {
    return { short: `右前${rounded}°`, full: `右前侧 ${rounded}° 四分之三侧面机位` };
  }
  if (norm > 68 && norm <= 112) {
    return { short: `右侧${rounded}°`, full: `右侧 ${rounded}° 正侧影机位` };
  }
  if (norm > 112 && norm < 160) {
    return { short: `右后${rounded}°`, full: `右后方 ${rounded}° 侧背影机位` };
  }
  if (Math.abs(norm) >= 160) {
    return { short: "背面", full: "正后方背影机位，展现背影与环境纵深" };
  }
  const absDeg = Math.round(Math.abs(norm));
  if (norm < -15 && norm >= -68) {
    return { short: `左前${absDeg}°`, full: `左前侧 ${absDeg}° 四分之三侧面机位` };
  }
  if (norm < -68 && norm >= -112) {
    return { short: `左侧${absDeg}°`, full: `左侧 ${absDeg}° 正侧影机位` };
  }
  return { short: `左后${absDeg}°`, full: `左后方 ${absDeg}° 侧背影机位` };
}

function describeCameraElevation(deg: number): { short: string; full: string } {
  const el = clamp(Math.round(deg), -45, 80);
  if (el <= -20) {
    return { short: `仰拍${el}°`, full: `低机位大幅仰拍（${el}°），拉长人物比例并增强气场压迫感` };
  }
  if (el < -6) {
    return { short: `微仰${el}°`, full: `微仰拍机位（${el}°），突出人物自信神态` };
  }
  if (el <= 6) {
    return { short: "平视", full: "水平平视机位（0°），视角自然平实极具代入感" };
  }
  if (el <= 25) {
    return { short: `微俯+${el}°`, full: `略微俯拍视角（+${el}°），修饰下颌线与面部轮廓` };
  }
  if (el <= 50) {
    return { short: `俯拍+${el}°`, full: `高角度俯拍（+${el}°），呈现独特空间构成感` };
  }
  return { short: `顶视+${el}°`, full: `高空顶视鸟瞰视角（+${el}°），几何平面视觉张力` };
}

function describeLightAzimuth(deg: number): { short: string; full: string } {
  const norm = normalizeSignedDeg(deg);
  const absDeg = Math.round(Math.abs(norm));
  if (Math.abs(norm) <= 18) {
    return { short: "正面光", full: "正面顺光，五官受光均匀通透" };
  }
  if (norm > 18 && norm <= 68) {
    return { short: `右前${absDeg}°`, full: `右前方 ${absDeg}° 立体侧顺光` };
  }
  if (norm > 68 && norm <= 115) {
    return { short: `右侧${absDeg}°`, full: `右侧 ${absDeg}° 戏剧性侧影光` };
  }
  if (Math.abs(norm) >= 145) {
    return { short: "逆光", full: "后方逆光，发丝与肩部形成通透轮廓辉光" };
  }
  if (norm > 115) {
    return { short: `右后${absDeg}°`, full: `右后方 ${absDeg}° 侧逆轮廓光` };
  }
  if (norm < -18 && norm >= -68) {
    return { short: `左前${absDeg}°`, full: `左前方 ${absDeg}° 经典立体侧光` };
  }
  if (norm < -68 && norm >= -115) {
    return { short: `左侧${absDeg}°`, full: `左侧 ${absDeg}° 分割侧光` };
  }
  return { short: `左后${absDeg}°`, full: `左后方 ${absDeg}° 侧逆轮廓光` };
}

function describeLightElevation(deg: number): string {
  const el = clamp(Math.round(deg), -45, 80);
  if (el <= -10) return `低位底光（${el}°）营造戏剧性反常规光影`;
  if (el <= 15) return `水平等高光线（${el}°），自然柔和平滑过渡`;
  if (el <= 52) return `高位 ${el}° 经典棚拍主光角度`;
  return `顶部高聚光（+${el}°），突出发丝光泽与立体投影`;
}

function describeColorTemp(kelvin: number): { short: string; full: string } {
  const k = Math.round(clamp(kelvin, 2800, 8000));
  if (k <= 3400) return { short: `${k}K暖金`, full: `${k}K 浓郁暖金光色` };
  if (k <= 4600) return { short: `${k}K暖白`, full: `${k}K 柔和暖白光色` };
  if (k <= 5800) return { short: `${k}K日光`, full: `${k}K 中性标准日光` };
  if (k <= 6800) return { short: `${k}K冷白`, full: `${k}K 清冷天光色调` };
  return { short: `${k}K冷蓝`, full: `${k}K 冷峻青蓝光色` };
}

/**
 * Pure deterministic compiler: 3D camera parameters -> transparent Chinese prompt clause & chip label.
 */
export function compileCameraPrompt(
  params: CameraOpticalParams
): CompiledOpticalPrompt {
  const framingMeta =
    CAMERA_FRAMING_OPTIONS.find((f) => f.id === params.framing) ??
    CAMERA_FRAMING_OPTIONS[1];
  const focalMeta =
    CAMERA_FOCAL_OPTIONS.find((f) => f.mm === params.focalMm) ??
    CAMERA_FOCAL_OPTIONS[2];
  const az = describeCameraAzimuth(params.azimuth);
  const el = describeCameraElevation(params.elevation);

  const chipLabel = `${params.focalMm}mm · ${framingMeta.label} · ${az.short} ${el.short}`;
  const promptClause = [
    `专业商业摄影机位：${az.full}，${el.full}`,
    `${framingMeta.promptDesc}，采用${focalMeta.promptDesc}`,
    "真实光学镜头景深与自然高动态范围影调",
    "保持原图人物身份、五官、服装与动作不变，只调整机位、透视、景别和镜头语言；人物比例准确、透视自然，避免肢体变形、脸部变化、背景错位和过度广角畸变",
  ].join("；") + "。";

  return { chipLabel, promptClause };
}

/**
 * Pure deterministic compiler: 2D dual-light parameters -> transparent Chinese prompt clause & chip label.
 */
export function compileLightingPrompt(
  params: LightingOpticalParams
): CompiledOpticalPrompt {
  const mainAz = describeLightAzimuth(params.mainAzimuth);
  const mainEl = describeLightElevation(params.mainElevation);
  const qualityMeta =
    LIGHT_QUALITY_OPTIONS.find((q) => q.id === params.quality) ??
    LIGHT_QUALITY_OPTIONS[0];
  const mainTemp = describeColorTemp(params.colorTempK);
  const effectMeta = SPECIAL_LIGHT_EFFECT_PRESETS.find(
    (e) => e.id === (params.specialEffect ?? "none")
  );

  const chipParts = [qualityMeta.shortLabel, mainAz.short, mainTemp.short];
  if (effectMeta && effectMeta.id !== "none") {
    chipParts.push(effectMeta.label);
  } else if (params.fillEnabled) {
    chipParts.push("双灯补光");
  }

  const clauseParts: string[] = [
    `棚拍布光：主光位于${mainAz.full}，${mainEl}，色温${mainTemp.full}`,
    qualityMeta.desc,
  ];

  if (params.fillEnabled) {
    const fillAz = describeLightAzimuth(
      params.fillAzimuth ?? -normalizeSignedDeg(params.mainAzimuth)
    );
    const fillTemp =
      params.fillColorTempK !== undefined
        ? `（色温${describeColorTemp(params.fillColorTempK).full}）`
        : "";
    clauseParts.push(
      `开启${fillAz.short}柔和辅助补光${fillTemp}，温和提亮面部暗部与眼底阴影并保留真实立体光比`
    );
  } else {
    clauseParts.push("关闭辅光，保留高反差深邃阴影层次");
  }

  if (effectMeta && effectMeta.id !== "none" && effectMeta.promptDesc) {
    clauseParts.push(`特种光效「${effectMeta.label}」：${effectMeta.promptDesc}`);
  }

  clauseParts.push("严格保持人物五官神态与服装结构不变，重塑真实高光阴影过渡");

  return {
    chipLabel: chipParts.join(" · "),
    promptClause: clauseParts.join("；") + "。",
  };
}

/**
 * Combined 3D camera + 2D lighting pure Chinese prompt compiler.
 */
export function compileOpticalPrompt(params: {
  camera?: CameraOpticalParams;
  lighting?: LightingOpticalParams;
}): CompiledOpticalPrompt {
  const cam = params.camera ? compileCameraPrompt(params.camera) : null;
  const light = params.lighting ? compileLightingPrompt(params.lighting) : null;

  if (cam && light) {
    return {
      chipLabel: `${cam.chipLabel} | ${light.chipLabel}`,
      promptClause: `${cam.promptClause.replace(/。$/, "")}；${light.promptClause}`,
    };
  }
  if (cam) return cam;
  if (light) return light;
  return { chipLabel: "默认光学", promptClause: "" };
}

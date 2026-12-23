import type {
  ShiguangFramePreset,
  ShiguangFrameTone,
  ShiguangWallTone,
} from "@/data/shiguang-catalog";

export const SHIGUANG_WALL_SHADE_MIN = -40;
export const SHIGUANG_WALL_SHADE_MAX = 40;
export const SHIGUANG_FRAME_SHADE_MIN = -50;
export const SHIGUANG_FRAME_SHADE_MAX = 50;

const HEX6_RE = /^#?[0-9a-f]{6}$/i;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function normalizeHexColor(hex?: string | null): string | null {
  if (!hex) return null;
  const trimmed = hex.trim();
  if (!HEX6_RE.test(trimmed)) return null;
  const body = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  return `#${body.toUpperCase()}`;
}

export function hexToRgb(hex: string): readonly [number, number, number] {
  const norm = normalizeHexColor(hex);
  if (!norm) return [48, 36, 30];
  return [
    Number.parseInt(norm.slice(1, 3), 16),
    Number.parseInt(norm.slice(3, 5), 16),
    Number.parseInt(norm.slice(5, 7), 16),
  ];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (n: number) =>
    Math.round(clamp(n, 0, 255))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function rgbLuminance(rgb: readonly [number, number, number]): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function mixRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): readonly [number, number, number] {
  const k = clamp(t, 0, 1);
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encoded = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** sRGB → CIE Lab（D65），用于按人眼感受比较颜色。 */
export function rgbToLab(rgb: readonly [number, number, number]): readonly [number, number, number] {
  const [r, g, b] = rgb.map((v) => linear(v / 255));
  const f = (v: number) => (v > 216 / 24389 ? Math.cbrt(v) : (v * (24389 / 27) + 16) / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

export interface LchColor {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}

export function rgbToLch(rgb: readonly [number, number, number]): LchColor {
  const [l, a, b] = rgbToLab(rgb);
  return { l, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

export function lchToHex({ l, c, h }: LchColor): string {
  const fy = (l + 16) / 116;
  const fx = fy + (c * Math.cos((h * Math.PI) / 180)) / 500;
  const fz = fy - (c * Math.sin((h * Math.PI) / 180)) / 200;
  const inv = (v: number) => (v ** 3 > 216 / 24389 ? v ** 3 : (116 * v - 16) / (24389 / 27));
  const x = inv(fx) * 0.95047;
  const y = inv(fy);
  const z = inv(fz) * 1.08883;
  const channel = (v: number) => encoded(clamp(v, 0, 1)) * 255;
  return rgbToHex(
    channel(3.2404542 * x - 1.5371385 * y - 0.4985314 * z),
    channel(-0.969266 * x + 1.8760108 * y + 0.041556 * z),
    channel(0.0556434 * x - 0.2040259 * y + 1.0572252 * z),
  );
}

export function hueGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * 调整十六进制颜色深浅：shade ∈ [-50, +50]（负值变深，正值变浅）。
 * 对极深色（如哑黑）和极浅色（如象牙白）均保持平滑可感知变化。
 */
export function adjustHexShade(hex: string, shade: number): string {
  const clamped = clamp(shade, SHIGUANG_FRAME_SHADE_MIN, SHIGUANG_FRAME_SHADE_MAX);
  if (clamped === 0) return normalizeHexColor(hex) ?? hex;
  const rgb = hexToRgb(hex);
  const t = clamped / 50;
  const next =
    t > 0
      ? mixRgb(rgb, [255, 255, 255], t * 0.65)
      : mixRgb(rgb, [0, 0, 0], -t * 0.72);
  return rgbToHex(next[0], next[1], next[2]);
}

export interface EffectiveFrameColors {
  readonly frontHex: string;
  readonly sideHex: string;
  readonly matHex: string;
}

export function resolveEffectiveFrameColors(
  preset: ShiguangFramePreset,
  frameTone?: ShiguangFrameTone,
): EffectiveFrameColors {
  const customHex = normalizeHexColor(frameTone?.colorHex);
  const shade = clamp(
    frameTone?.shade ?? 0,
    SHIGUANG_FRAME_SHADE_MIN,
    SHIGUANG_FRAME_SHADE_MAX,
  );
  if (!customHex && shade === 0) {
    return {
      frontHex: preset.frontHex,
      sideHex: preset.sideHex,
      matHex: preset.matHex,
    };
  }
  const baseFront = customHex ?? preset.frontHex;
  const frontHex = shade !== 0 ? adjustHexShade(baseFront, shade) : baseFront;
  const frontRgb = hexToRgb(frontHex);
  const luma = rgbLuminance(frontRgb);
  // 极深色画框（如哑黑）侧面略提亮以保留立体倒角；其余色系侧面压暗 24%
  const sideRgb =
    luma < 42
      ? mixRgb(frontRgb, [255, 255, 255], 0.14)
      : mixRgb(frontRgb, [0, 0, 0], 0.24);
  return {
    frontHex,
    sideHex: rgbToHex(sideRgb[0], sideRgb[1], sideRgb[2]),
    matHex: preset.matHex,
  };
}

export function hasCustomWallTone(wallTone?: ShiguangWallTone): boolean {
  if (!wallTone) return false;
  return Boolean(normalizeHexColor(wallTone.tintHex)) || (wallTone.shade ?? 0) !== 0;
}

export function hasCustomFrameTone(frameTone?: ShiguangFrameTone): boolean {
  if (!frameTone) return false;
  return Boolean(normalizeHexColor(frameTone.colorHex)) || (frameTone.shade ?? 0) !== 0;
}

/**
 * 对已绘制在画布上的光影墙执行摄影级调色与深浅调节：
 * - 换色采用 Canvas `color` 混合模式保留墙面肌理、拱廊阴影与斜光束，
 *   再按目标色与原墙明度差温和叠加 `multiply`/`screen`，避免深色变粉或浅色发灰；
 * - 深浅调节使用 `multiply`（变深）或 `soft-light + screen`（变浅），
 *   全浏览器一致且支持 7200×3600 印刷导出。
 */
export function applyWallToneToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  baseWallToneRgb: readonly [number, number, number],
  wallTone?: ShiguangWallTone,
): void {
  if (!wallTone) return;
  const tintHex = normalizeHexColor(wallTone.tintHex);
  const shade = clamp(
    wallTone.shade ?? 0,
    SHIGUANG_WALL_SHADE_MIN,
    SHIGUANG_WALL_SHADE_MAX,
  );
  if (!tintHex && shade === 0) return;

  if (tintHex) {
    const baseLuma = rgbLuminance(baseWallToneRgb) / 255;
    const targetLuma = rgbLuminance(hexToRgb(tintHex)) / 255;
    const delta = targetLuma - baseLuma;

    ctx.save();
    ctx.globalCompositeOperation = "color";
    ctx.globalAlpha = 0.88;
    ctx.fillStyle = tintHex;
    ctx.fillRect(0, 0, width, height);

    if (delta < -0.06) {
      ctx.globalCompositeOperation = "multiply";
      ctx.globalAlpha = Math.min(0.5, -delta * 0.78);
      ctx.fillStyle = tintHex;
      ctx.fillRect(0, 0, width, height);
    } else if (delta > 0.06) {
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = Math.min(0.4, delta * 0.65);
      ctx.fillStyle = tintHex;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
  }

  if (shade !== 0) {
    const t = shade / SHIGUANG_WALL_SHADE_MAX;
    ctx.save();
    if (t < 0) {
      ctx.globalCompositeOperation = "multiply";
      ctx.globalAlpha = -t * 0.58;
      ctx.fillStyle = "#14110E";
      ctx.fillRect(0, 0, width, height);
    } else {
      ctx.globalCompositeOperation = "soft-light";
      ctx.globalAlpha = Math.min(0.45, t * 0.5);
      ctx.fillStyle = "#FFFDF9";
      ctx.fillRect(0, 0, width, height);

      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = t * 0.28;
      ctx.fillStyle = "#FFFDF9";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
  }
}

/**
 * 计算调色/深浅调整后的墙面环境主色，用于墙外人物的柔和环境融光。
 */
export function resolveEffectiveWallToneRgb(
  baseWallToneRgb: readonly [number, number, number],
  wallTone?: ShiguangWallTone,
): readonly [number, number, number] {
  if (!wallTone) return baseWallToneRgb;
  const tintHex = normalizeHexColor(wallTone.tintHex);
  const shade = clamp(
    wallTone.shade ?? 0,
    SHIGUANG_WALL_SHADE_MIN,
    SHIGUANG_WALL_SHADE_MAX,
  );
  let rgb: readonly [number, number, number] = baseWallToneRgb;
  if (tintHex) {
    rgb = mixRgb(rgb, hexToRgb(tintHex), 0.85);
  }
  if (shade !== 0) {
    const t = shade / SHIGUANG_WALL_SHADE_MAX;
    rgb =
      t > 0
        ? mixRgb(rgb, [255, 253, 249], t * 0.4)
        : mixRgb(rgb, [20, 17, 14], -t * 0.5);
  }
  return [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])];
}

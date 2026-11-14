/**
 * Internal shared math & Canvas image utilities for Engine E3.
 * Pure browser-local deterministic helpers; zero network or framework coupling.
 */

export const MAX_SAFE_CANVAS_SIDE = 4096;
export const MAX_SAFE_CANVAS_PIXELS = 16_777_216;

export type EngineImageMime = "image/png" | "image/jpeg" | "image/webp";

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function clampByte(val: number): number {
  return val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
}

export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith("data:") && !src.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片加载失败"));
    img.src = src;
  });
}

export function computeSafeCanvasSize(
  natW: number,
  natH: number,
  maxDim = MAX_SAFE_CANVAS_SIDE
): { width: number; height: number; scale: number } {
  const safeW = Math.max(1, natW);
  const safeH = Math.max(1, natH);
  const effectiveMaxSide = Math.min(MAX_SAFE_CANVAS_SIDE, Math.max(1, maxDim));
  const sideScale = Math.min(1, effectiveMaxSide / Math.max(safeW, safeH));
  const areaScale = Math.min(
    1,
    Math.sqrt(MAX_SAFE_CANVAS_PIXELS / Math.max(1, safeW * safeH))
  );
  const scale = Math.min(sideScale, areaScale);
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scale,
  };
}

export function canvasToSafeDataUrl(
  canvas: HTMLCanvasElement,
  mime: EngineImageMime = "image/png",
  quality = 0.95
): string {
  const dataUrl =
    mime === "image/png"
      ? canvas.toDataURL(mime)
      : canvas.toDataURL(mime, quality);
  if (!dataUrl || dataUrl === "data:,") {
    throw new Error("导出图片失败：画布尺寸超出浏览器限制或图像数据为空");
  }
  return dataUrl;
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(v: number): number {
  const clamped = clamp(v, 0, 1);
  const s =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return clampByte(s * 255);
}

/**
 * Convert sRGB [0..255] to CIE L*a*b* (D65 illuminant).
 */
export function rgbToCieLab(
  r: number,
  g: number,
  b: number
): [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;

  const fx = x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116;
  const fy = y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116;
  const fz = z > 0.008856 ? Math.cbrt(z) : 7.787 * z + 16 / 116;

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/**
 * Convert CIE L*a*b* (D65 illuminant) back to sRGB [0..255].
 */
export function cieLabToRgb(
  l: number,
  a: number,
  b: number
): [number, number, number] {
  const fy = (l + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const fx3 = fx * fx * fx;
  const fy3 = fy * fy * fy;
  const fz3 = fz * fz * fz;

  const x = (fx3 > 0.008856 ? fx3 : (fx - 16 / 116) / 7.787) * 0.95047;
  const y = fy3 > 0.008856 ? fy3 : (fy - 16 / 116) / 7.787;
  const z = (fz3 > 0.008856 ? fz3 : (fz - 16 / 116) / 7.787) * 1.08883;

  const lr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const lg = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const lb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;

  return [linearToSrgbByte(lr), linearToSrgbByte(lg), linearToSrgbByte(lb)];
}

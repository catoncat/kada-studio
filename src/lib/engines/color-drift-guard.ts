import {
  type EngineImageMime,
  canvasToSafeDataUrl,
  clamp,
  clampByte,
  computeSafeCanvasSize,
  loadHtmlImage,
} from "./_shared";

export interface WeightedLabChromaStats {
  meanL: number;
  meanA: number;
  meanB: number;
  neutralMeanA: number;
  neutralMeanB: number;
  neutralWeightRatio: number;
  validSamples: number;
}

export interface ColorDriftCorrectionPlan {
  shouldCorrect: boolean;
  driftMagnitude: number;
  deltaA: number;
  deltaB: number;
  shiftA: number;
  shiftB: number;
  strength: number;
}

export interface ColorDriftGuardOptions {
  /** Minimum CIE Lab Δab chromaticity drift before correction activates (default: 2.6) */
  driftThreshold?: number;
  /** Natural residual tint preserved for added effects (default: 1.4 Lab units) */
  residualAllowance?: number;
  /** Maximum per-channel shift magnitude in Lab units (default: 24) */
  maxChannelShift?: number;
  /** Downsample dimension for fast chroma statistics (default: 384) */
  sampleMaxDim?: number;
  /** Output quality for JPEG/WebP re-encode when correction is applied (default: 0.98) */
  outputQuality?: number;
}

export interface ColorDriftGuardResult {
  dataUrl: string;
  corrected: boolean;
  driftBefore: number;
  deltaA: number;
  deltaB: number;
  shiftA: number;
  shiftB: number;
}

const SRGB_TO_LINEAR_LUT = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  SRGB_TO_LINEAR_LUT[i] =
    v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

const LINEAR_TO_SRGB_LUT_SIZE = 16384;
const LINEAR_TO_SRGB_LUT = new Uint8Array(LINEAR_TO_SRGB_LUT_SIZE + 1);
for (let i = 0; i <= LINEAR_TO_SRGB_LUT_SIZE; i++) {
  const v = i / LINEAR_TO_SRGB_LUT_SIZE;
  const s =
    v <= 0.0031308
      ? 12.92 * v
      : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  LINEAR_TO_SRGB_LUT[i] = clampByte(s * 255);
}

const CBRT_LUT_MAX = 1.2;
const CBRT_LUT_SIZE = 8192;
const CBRT_LUT_SCALE = CBRT_LUT_SIZE / CBRT_LUT_MAX;
const CBRT_LUT = new Float64Array(CBRT_LUT_SIZE + 1);
for (let i = 0; i <= CBRT_LUT_SIZE; i++) {
  CBRT_LUT[i] = Math.cbrt((i / CBRT_LUT_SIZE) * CBRT_LUT_MAX);
}

function fastCbrt(v: number): number {
  if (v > 0 && v <= CBRT_LUT_MAX) {
    return CBRT_LUT[(v * CBRT_LUT_SCALE + 0.5) | 0];
  }
  return Math.cbrt(v);
}

function rgbToLabInto(
  r: number,
  g: number,
  b: number,
  out: Float64Array
): void {
  const lr = SRGB_TO_LINEAR_LUT[r & 255];
  const lg = SRGB_TO_LINEAR_LUT[g & 255];
  const lb = SRGB_TO_LINEAR_LUT[b & 255];

  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;

  const fx = x > 0.008856 ? fastCbrt(x) : 7.787 * x + 16 / 116;
  const fy = y > 0.008856 ? fastCbrt(y) : 7.787 * y + 16 / 116;
  const fz = z > 0.008856 ? fastCbrt(z) : 7.787 * z + 16 / 116;

  out[0] = 116 * fy - 16;
  out[1] = 500 * (fx - fy);
  out[2] = 200 * (fy - fz);
}

function labToRgbInto(
  l: number,
  a: number,
  b: number,
  out: Uint8ClampedArray,
  offset: number
): void {
  const fy = (l + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const fx3 = fx * fx * fx;
  const fy3 = fy * fy * fy;
  const fz3 = fz * fz * fz;

  const x = (fx3 > 0.008856 ? fx3 : (fx - 16 / 116) / 7.787) * 0.95047;
  const y = fy3 > 0.008856 ? fy3 : (fy - 16 / 116) / 7.787;
  const z = (fz3 > 0.008856 ? fz3 : (fz - 16 / 116) / 7.787) * 1.08883;

  const lr = clamp(3.2404542 * x - 1.5371385 * y - 0.4985314 * z, 0, 1);
  const lg = clamp(-0.969266 * x + 1.8760108 * y + 0.041556 * z, 0, 1);
  const lb = clamp(0.0556434 * x - 0.2040259 * y + 1.0572252 * z, 0, 1);

  out[offset] = LINEAR_TO_SRGB_LUT[Math.round(lr * LINEAR_TO_SRGB_LUT_SIZE)];
  out[offset + 1] = LINEAR_TO_SRGB_LUT[Math.round(lg * LINEAR_TO_SRGB_LUT_SIZE)];
  out[offset + 2] = LINEAR_TO_SRGB_LUT[Math.round(lb * LINEAR_TO_SRGB_LUT_SIZE)];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * 计算整图与低饱和中性区（雪景、白衣、天空、浅色背景）的加权 CIE Lab 色度均值。
 * 排除死黑 (L* < 8) 与过曝纯白 (L* > 96) 像素，避免雪花高光或暗部噪点干扰白平衡估计。
 */
export function computeWeightedLabChromaStats(
  pixels: Uint8ClampedArray
): WeightedLabChromaStats {
  const lab = new Float64Array(3);
  let sumW = 0;
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let neutralW = 0;
  let neutralSumA = 0;
  let neutralSumB = 0;
  let validSamples = 0;

  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 200) continue;
    rgbToLabInto(pixels[i], pixels[i + 1], pixels[i + 2], lab);
    const l = lab[0];
    if (l < 8 || l > 96) continue;

    const a = lab[1];
    const b = lab[2];
    const chroma = Math.hypot(a, b);
    // Mid-highlight low-chroma surfaces (snow, white clothes, studio walls) carry the cleanest WB signal.
    const isNeutral = chroma < 20 && l >= 20 && l <= 94;
    const w = isNeutral ? 1.5 : 1.0;

    sumW += w;
    sumL += l * w;
    sumA += a * w;
    sumB += b * w;
    validSamples += 1;

    if (isNeutral) {
      neutralW += 1;
      neutralSumA += a;
      neutralSumB += b;
    }
  }

  if (sumW <= 0) {
    return {
      meanL: 50,
      meanA: 0,
      meanB: 0,
      neutralMeanA: 0,
      neutralMeanB: 0,
      neutralWeightRatio: 0,
      validSamples: 0,
    };
  }

  const meanA = sumA / sumW;
  const meanB = sumB / sumW;
  return {
    meanL: sumL / sumW,
    meanA,
    meanB,
    neutralMeanA: neutralW > 0 ? neutralSumA / neutralW : meanA,
    neutralMeanB: neutralW > 0 ? neutralSumB / neutralW : meanB,
    neutralWeightRatio: validSamples > 0 ? neutralW / validSamples : 0,
    validSamples,
  };
}

/**
 * 对比原图与 AI 生成图的白平衡色度均值，计算是否需要防偏色拉回及平移量。
 * 仅在漂移超过阈值时触发；轻微自然氛围偏移直接放行（0 重编码、0 损画质）。
 */
export function computeColorDriftCorrection(
  srcStats: WeightedLabChromaStats,
  genStats: WeightedLabChromaStats,
  options?: Pick<
    ColorDriftGuardOptions,
    "driftThreshold" | "residualAllowance" | "maxChannelShift"
  >
): ColorDriftCorrectionPlan {
  const driftThreshold = options?.driftThreshold ?? 2.6;
  const residualAllowance = options?.residualAllowance ?? 1.4;
  const maxChannelShift = options?.maxChannelShift ?? 24;

  if (srcStats.validSamples < 32 || genStats.validSamples < 32) {
    return {
      shouldCorrect: false,
      driftMagnitude: 0,
      deltaA: 0,
      deltaB: 0,
      shiftA: 0,
      shiftB: 0,
      strength: 0,
    };
  }

  // Blend global weighted mean with neutral-surface mean when both images have substantial neutral area (e.g. snow/walls)
  const sharedNeutralRatio = Math.min(
    srcStats.neutralWeightRatio,
    genStats.neutralWeightRatio
  );
  const neutralBlend = sharedNeutralRatio >= 0.15 ? 0.45 : 0;

  const srcA = srcStats.meanA * (1 - neutralBlend) + srcStats.neutralMeanA * neutralBlend;
  const srcB = srcStats.meanB * (1 - neutralBlend) + srcStats.neutralMeanB * neutralBlend;
  const genA = genStats.meanA * (1 - neutralBlend) + genStats.neutralMeanA * neutralBlend;
  const genB = genStats.meanB * (1 - neutralBlend) + genStats.neutralMeanB * neutralBlend;

  const deltaA = genA - srcA;
  const deltaB = genB - srcB;
  const driftMagnitude = Math.hypot(deltaA, deltaB);

  if (driftMagnitude <= driftThreshold) {
    return {
      shouldCorrect: false,
      driftMagnitude,
      deltaA,
      deltaB,
      shiftA: 0,
      shiftB: 0,
      strength: 0,
    };
  }

  const ramp = smoothstep(driftThreshold, driftThreshold + 2.4, driftMagnitude);
  const excessRatio = clamp(
    (driftMagnitude - residualAllowance) / driftMagnitude,
    0,
    0.92
  );
  const strength = clamp(excessRatio * (0.55 + 0.45 * ramp), 0, 0.92);

  const shiftA = clamp(-deltaA * strength, -maxChannelShift, maxChannelShift);
  const shiftB = clamp(-deltaB * strength, -maxChannelShift, maxChannelShift);

  return {
    shouldCorrect: true,
    driftMagnitude,
    deltaA,
    deltaB,
    shiftA,
    shiftB,
    strength,
  };
}

/**
 * 在 CIE Lab 色度平面上执行保持 L* 亮度 100% 不变的白平衡拉回，
 * 并在极暗与极亮端平滑衰减，避免雪花高光与纯黑阴影产生色边。
 */
export function applyLabChromaShiftToPixels(
  pixels: Uint8ClampedArray,
  shiftA: number,
  shiftB: number
): void {
  const lab = new Float64Array(3);
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    rgbToLabInto(pixels[i], pixels[i + 1], pixels[i + 2], lab);
    const l = lab[0];
    const lumaFade =
      smoothstep(4, 14, l) * (1 - smoothstep(92, 99, l));
    if (lumaFade <= 0.001) continue;

    const nextA = clamp(lab[1] + shiftA * lumaFade, -128, 127);
    const nextB = clamp(lab[2] + shiftB * lumaFade, -128, 127);
    labToRgbInto(l, nextA, nextB, pixels, i);
  }
}

function sampleImagePixels(
  img: HTMLImageElement,
  maxDim: number
): Uint8ClampedArray {
  const { width, height } = computeSafeCanvasSize(
    img.naturalWidth || img.width || 1,
    img.naturalHeight || img.height || 1,
    maxDim
  );
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas 上下文不可用");
    ctx.drawImage(img, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function detectOutputMime(dataUrl: string): EngineImageMime {
  if (/^data:image\/jpe?g/i.test(dataUrl)) return "image/jpeg";
  if (/^data:image\/webp/i.test(dataUrl)) return "image/webp";
  return "image/png";
}

/**
 * 文字改图自动防偏色白平衡守护：
 * 1. 仅在浏览器环境运行；对原图与 AI 成片做快速低清 CIE Lab 色度采样。
 * 2. 若色度漂移在安全阈值内（<= 2.6 Lab），零重编码直接原样返回。
 * 3. 若发生明显偏黄/偏暖/偏冷漂移，在全分辨率上仅修正 CIE Lab (a*, b*) 白平衡偏移，
 *    100% 保持 L* 亮度、锐度与新增特效细节不变。
 */
export async function stabilizeTextEditColorDrift(
  sourceUrl: string,
  generatedUrl: string,
  options?: ColorDriftGuardOptions
): Promise<ColorDriftGuardResult> {
  if (
    typeof document === "undefined" ||
    typeof Image === "undefined" ||
    !sourceUrl ||
    !generatedUrl
  ) {
    return {
      dataUrl: generatedUrl,
      corrected: false,
      driftBefore: 0,
      deltaA: 0,
      deltaB: 0,
      shiftA: 0,
      shiftB: 0,
    };
  }

  const sampleMaxDim = options?.sampleMaxDim ?? 384;
  const [srcImg, genImg] = await Promise.all([
    loadHtmlImage(sourceUrl),
    loadHtmlImage(generatedUrl),
  ]);

  const srcStats = computeWeightedLabChromaStats(
    sampleImagePixels(srcImg, sampleMaxDim)
  );
  const genStats = computeWeightedLabChromaStats(
    sampleImagePixels(genImg, sampleMaxDim)
  );

  const plan = computeColorDriftCorrection(srcStats, genStats, options);
  if (!plan.shouldCorrect) {
    return {
      dataUrl: generatedUrl,
      corrected: false,
      driftBefore: plan.driftMagnitude,
      deltaA: plan.deltaA,
      deltaB: plan.deltaB,
      shiftA: 0,
      shiftB: 0,
    };
  }

  const { width, height } = computeSafeCanvasSize(
    genImg.naturalWidth || genImg.width || 1,
    genImg.naturalHeight || genImg.height || 1
  );
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return {
        dataUrl: generatedUrl,
        corrected: false,
        driftBefore: plan.driftMagnitude,
        deltaA: plan.deltaA,
        deltaB: plan.deltaB,
        shiftA: 0,
        shiftB: 0,
      };
    }
    ctx.drawImage(genImg, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    applyLabChromaShiftToPixels(imgData.data, plan.shiftA, plan.shiftB);
    ctx.putImageData(imgData, 0, 0);

    const mime = detectOutputMime(generatedUrl);
    const dataUrl = canvasToSafeDataUrl(
      canvas,
      mime,
      options?.outputQuality ?? 0.98
    );

    return {
      dataUrl,
      corrected: true,
      driftBefore: plan.driftMagnitude,
      deltaA: plan.deltaA,
      deltaB: plan.deltaB,
      shiftA: plan.shiftA,
      shiftB: plan.shiftB,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

import {
  type EngineImageMime,
  canvasToSafeDataUrl,
  cieLabToRgb,
  clamp,
  clampByte,
  computeSafeCanvasSize,
  loadHtmlImage,
  rgbToCieLab,
} from "./_shared";

export type ColorAlgorithm = "reinhard" | "histogram" | "curve" | "ycbcr";

export interface ColorTransferParams {
  algorithm: ColorAlgorithm;
  intensity: number;          // 0..100
  protectSubject: boolean;
  protectionStrength: number; // 0..100
  highlights: number;         // -50..50
  shadows: number;            // -50..50
  temperature: number;        // -50..50
  saturation: number;         // -50..50
}

export interface ApplyColorTransferOptions {
  maxDim?: number;
  outputMime?: EngineImageMime;
  outputQuality?: number;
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

function rgbToCieLabInto(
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

function cieLabToRgbInto(
  l: number,
  a: number,
  b: number,
  out: Uint8ClampedArray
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

  out[0] = LINEAR_TO_SRGB_LUT[Math.round(lr * LINEAR_TO_SRGB_LUT_SIZE)];
  out[1] = LINEAR_TO_SRGB_LUT[Math.round(lg * LINEAR_TO_SRGB_LUT_SIZE)];
  out[2] = LINEAR_TO_SRGB_LUT[Math.round(lb * LINEAR_TO_SRGB_LUT_SIZE)];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export const DEFAULT_COLOR_PARAMS: ColorTransferParams = {
  algorithm: "reinhard",
  intensity: 80,
  protectSubject: true,
  protectionStrength: 75,
  highlights: 0,
  shadows: 0,
  temperature: 0,
  saturation: 0,
};

export interface ColorAlgorithmMeta {
  id: ColorAlgorithm;
  title: string;
  subtitle: string;
}

export const COLOR_ALGORITHMS: ColorAlgorithmMeta[] = [
  { id: "reinhard", title: "Reinhard", subtitle: "Lab 均值/标准差传递" },
  { id: "histogram", title: "直方图匹配", subtitle: "Lab 平滑 CDF 映射" },
  { id: "curve", title: "亮度曲线", subtitle: "仅 L* 通道 CDF 映射" },
  { id: "ycbcr", title: "YCbCr", subtitle: "肤色友好色度迁移" },
];

export interface LabStats {
  meanL: number;
  meanA: number;
  meanB: number;
  stdL: number;
  stdA: number;
  stdB: number;
}

interface LabCdfSet {
  cdfL: Float64Array;
  cdfA: Float64Array;
  cdfB: Float64Array;
}

interface YCbCrStats {
  meanY: number;
  meanCb: number;
  meanCr: number;
  stdY: number;
  stdCb: number;
  stdCr: number;
}

interface CachedImageAnalysis {
  img?: HTMLImageElement;
  pixels: Uint8ClampedArray;
  labStats?: LabStats;
  labCdf?: LabCdfSet;
  ycbcrStats?: YCbCrStats;
}

const MAX_ANALYSIS_CACHE_ENTRIES = 6;
const refAnalysisCache = new Map<string, CachedImageAnalysis>();
const srcAnalysisCache = new Map<string, CachedImageAnalysis>();

function getSampleImageData(img: HTMLImageElement, maxDim = 512): ImageData {
  const { width: w, height: h } = computeSafeCanvasSize(
    img.naturalWidth || 1,
    img.naturalHeight || 1,
    maxDim
  );
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 上下文不可用");
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

async function getCachedImageAnalysis(
  cache: Map<string, CachedImageAnalysis>,
  url: string,
  retainImage = false
): Promise<CachedImageAnalysis> {
  const cached = cache.get(url);
  if (cached) {
    cache.delete(url);
    cache.set(url, cached);
    return cached;
  }
  const img = await loadHtmlImage(url);
  const sample = getSampleImageData(img, 512);
  const entry: CachedImageAnalysis = {
    pixels: sample.data,
    ...(retainImage && !url.startsWith("blob:") ? { img } : {}),
  };
  if (cache.size >= MAX_ANALYSIS_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(url, entry);
  return entry;
}

async function getCachedReferenceAnalysis(
  referenceUrl: string
): Promise<CachedImageAnalysis> {
  return getCachedImageAnalysis(refAnalysisCache, referenceUrl, false);
}

async function getCachedSourceAnalysis(
  sourceUrl: string
): Promise<{ img: HTMLImageElement; analysis: CachedImageAnalysis }> {
  const analysis = await getCachedImageAnalysis(srcAnalysisCache, sourceUrl, true);
  const img = analysis.img ?? (await loadHtmlImage(sourceUrl));
  return { img, analysis };
}

/**
 * Smooth skin probability in [0, 1] using BT.601 YCbCr elliptical skin locus.
 */
export function computeSkinWeight(r: number, g: number, b: number): number {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  const dCb = (cb - 102) / 22;
  const dCr = (cr - 152) / 20;
  const dist2 = dCb * dCb + dCr * dCr;
  if (dist2 > 4.5) return 0;
  return Math.exp(-0.5 * dist2);
}

/**
 * Neutral bright / white dress highlight protection weight in [0, 1] (lum > 0.72).
 */
export function computeWhiteNeutralWeight(
  r: number,
  g: number,
  b: number
): number {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum <= 0.72) return 0;
  const chroma = (maxC - minC) / 255;
  if (chroma >= 0.16) return 0;
  return clamp((lum - 0.72) / 0.22, 0, 1) * clamp(1 - chroma / 0.16, 0, 1);
}

/**
 * Smooth deep-black shadow protection weight in [0, 1] (lum < 0.15) to avoid tinting pure blacks.
 */
export function computeBlackNeutralWeight(
  r: number,
  g: number,
  b: number
): number {
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum >= 0.15) return 0;
  return clamp((0.15 - lum) / 0.15, 0, 1) * 0.65;
}

/**
 * Smooth dark-neutral / natural dark-brown & black hair protection weight in [0, 1].
 * Suppresses warm/magenta reference casts from tinting low-chroma dark hair (L* < 54, C* < 28)
 * into blotchy dark burgundy tones.
 */
export function computeDarkNeutralWeight(
  origL: number,
  origA: number,
  origB: number
): number {
  if (origL >= 54) return 0;
  const origChroma = Math.hypot(origA, origB);
  if (origChroma >= 28) return 0;
  return smoothstep(54, 24, origL) * smoothstep(28, 12, origChroma);
}

/**
 * Combined subject protection weight in [0, 1]: skin locus + white highlights + pure blacks.
 */
export function computeSubjectWeight(
  r: number,
  g: number,
  b: number
): number {
  return Math.max(
    computeSkinWeight(r, g, b),
    computeWhiteNeutralWeight(r, g, b) * 0.9,
    computeBlackNeutralWeight(r, g, b)
  );
}

function computeLabStats(data: Uint8ClampedArray): LabStats {
  const count = data.length / 4;
  if (count === 0) {
    return { meanL: 50, meanA: 0, meanB: 0, stdL: 1, stdA: 1, stdB: 1 };
  }
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  const arrL = new Float32Array(count);
  const arrA = new Float32Array(count);
  const arrB = new Float32Array(count);
  const labTmp = new Float64Array(3);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    rgbToCieLabInto(data[i], data[i + 1], data[i + 2], labTmp);
    const l = labTmp[0];
    const a = labTmp[1];
    const b = labTmp[2];
    arrL[p] = l;
    arrA[p] = a;
    arrB[p] = b;
    sumL += l;
    sumA += a;
    sumB += b;
  }

  const meanL = sumL / count;
  const meanA = sumA / count;
  const meanB = sumB / count;

  let varL = 0;
  let varA = 0;
  let varB = 0;
  for (let p = 0; p < count; p++) {
    const dl = arrL[p] - meanL;
    const da = arrA[p] - meanA;
    const db = arrB[p] - meanB;
    varL += dl * dl;
    varA += da * da;
    varB += db * db;
  }

  return {
    meanL,
    meanA,
    meanB,
    stdL: Math.sqrt(varL / count) || 1,
    stdA: Math.sqrt(varA / count) || 1,
    stdB: Math.sqrt(varB / count) || 1,
  };
}

function histToSmoothCdf(
  hist: Uint32Array,
  smoothRadius = 2,
  regWeight = 0.1
): Float64Array {
  const smoothed = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    let acc = 0;
    let wSum = 0;
    for (let d = -smoothRadius; d <= smoothRadius; d++) {
      const idx = i + d;
      if (idx < 0 || idx > 255) continue;
      const w = smoothRadius + 1 - Math.abs(d);
      acc += hist[idx] * w;
      wSum += w;
    }
    smoothed[i] = wSum > 0 ? acc / wSum : hist[i];
  }
  let total = 0;
  for (let i = 0; i < 256; i++) total += smoothed[i];
  const denom = total > 0 ? total : 1;
  const uniform = 1 / 256;
  const cdf = new Float64Array(256);
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += (1 - regWeight) * (smoothed[i] / denom) + regWeight * uniform;
    cdf[i] = acc;
  }
  cdf[255] = 1;
  return cdf;
}

function buildLabCdf(data: Uint8ClampedArray): LabCdfSet {
  const histL = new Uint32Array(256);
  const histA = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const labTmp = new Float64Array(3);
  for (let i = 0; i < data.length; i += 4) {
    rgbToCieLabInto(data[i], data[i + 1], data[i + 2], labTmp);
    histL[clampByte((labTmp[0] * 255) / 100)]++;
    histA[clampByte(labTmp[1] + 128)]++;
    histB[clampByte(labTmp[2] + 128)]++;
  }
  return {
    cdfL: histToSmoothCdf(histL, 4, 0.14),
    cdfA: histToSmoothCdf(histA, 2, 0.1),
    cdfB: histToSmoothCdf(histB, 2, 0.1),
  };
}

function sampleLutLinear(lut: Float32Array, idxFloat: number): number {
  const x = clamp(idxFloat, 0, 255);
  const i0 = Math.floor(x);
  const i1 = Math.min(255, i0 + 1);
  const t = x - i0;
  return lut[i0] * (1 - t) + lut[i1] * t;
}

function buildInterpolatedCdfLut(
  srcCdf: Float64Array,
  refCdf: Float64Array
): Float32Array {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const target = srcCdf[i];
    let lo = 0;
    let hi = 255;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (refCdf[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) {
      const span = refCdf[lo] - refCdf[lo - 1];
      if (span > 0) {
        lut[i] = lo - 1 + (target - refCdf[lo - 1]) / span;
        continue;
      }
    }
    lut[i] = lo;
  }
  return lut;
}

function computeYCbCrStats(data: Uint8ClampedArray): YCbCrStats {
  const count = data.length / 4;
  if (count === 0) {
    return { meanY: 128, meanCb: 128, meanCr: 128, stdY: 1, stdCb: 1, stdCr: 1 };
  }
  let sumY = 0;
  let sumCb = 0;
  let sumCr = 0;
  const arrY = new Float32Array(count);
  const arrCb = new Float32Array(count);
  const arrCr = new Float32Array(count);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    arrY[p] = y;
    arrCb[p] = cb;
    arrCr[p] = cr;
    sumY += y;
    sumCb += cb;
    sumCr += cr;
  }

  const meanY = sumY / count;
  const meanCb = sumCb / count;
  const meanCr = sumCr / count;
  let varY = 0;
  let varCb = 0;
  let varCr = 0;
  for (let p = 0; p < count; p++) {
    const dy = arrY[p] - meanY;
    const dcb = arrCb[p] - meanCb;
    const dcr = arrCr[p] - meanCr;
    varY += dy * dy;
    varCb += dcb * dcb;
    varCr += dcr * dcr;
  }

  return {
    meanY,
    meanCb,
    meanCr,
    stdY: Math.sqrt(varY / count) || 1,
    stdCb: Math.sqrt(varCb / count) || 1,
    stdCr: Math.sqrt(varCr / count) || 1,
  };
}

function applyZonalToPixel(
  r: number,
  g: number,
  b: number,
  highlights: number,
  shadows: number,
  temperature: number,
  saturation: number
): [number, number, number] {
  let nr = r;
  let ng = g;
  let nb = b;

  if (highlights !== 0 || shadows !== 0) {
    const [l, a, bb] = rgbToCieLab(nr, ng, nb);
    const lNorm = l / 100;
    const shW = Math.exp(-((lNorm - 0.15) ** 2) / 0.02);
    const hiW = Math.exp(-((lNorm - 0.85) ** 2) / 0.02);
    const deltaL =
      (shadows / 50) * 28 * shW + (highlights / 50) * 28 * hiW;
    if (Math.abs(deltaL) > 0.05) {
      [nr, ng, nb] = cieLabToRgb(clamp(l + deltaL, 0, 100), a, bb);
    }
  }

  if (temperature !== 0) {
    const tempShift = (temperature / 50) * 34;
    nr += tempShift;
    ng += tempShift * 0.16;
    nb -= tempShift;
  }

  if (saturation !== 0) {
    const satFactor =
      saturation >= 0
        ? 1 + (saturation / 50) * 0.85
        : 1 + (saturation / 50) * 0.95;
    const curLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
    nr = curLum + (nr - curLum) * satFactor;
    ng = curLum + (ng - curLum) * satFactor;
    nb = curLum + (nb - curLum) * satFactor;
  }

  return [clampByte(nr), clampByte(ng), clampByte(nb)];
}

/**
 * Sample true CIE L*a*b* mean values of a reference swatch image.
 */
export async function sampleReferenceLabStats(
  referenceUrl: string
): Promise<{ lMean: number; aMean: number; bMean: number }> {
  const ref = await getCachedReferenceAnalysis(referenceUrl);
  if (!ref.labStats) {
    ref.labStats = computeLabStats(ref.pixels);
  }
  return {
    lMean: ref.labStats.meanL,
    aMean: ref.labStats.meanA,
    bMean: ref.labStats.meanB,
  };
}

/**
 * Apply deterministic browser-local color transfer + subject protection + zonal grading.
 * Pass `maxDim = 960` and `outputMime = "image/jpeg", outputQuality = 0.90` for real-time
 * interactive preview, or `maxDim = 4096, outputMime = "image/png"` for full-res export.
 */
export async function applyColorTransfer(
  sourceUrl: string,
  referenceUrl: string,
  params: ColorTransferParams,
  maxDim?: number,
  outputMime?: EngineImageMime,
  outputQuality?: number
): Promise<{ dataUrl: string; width: number; height: number; elapsedMs: number }>;
export async function applyColorTransfer(
  sourceUrl: string,
  referenceUrl: string,
  params: ColorTransferParams,
  options?: ApplyColorTransferOptions
): Promise<{ dataUrl: string; width: number; height: number; elapsedMs: number }>;
export async function applyColorTransfer(
  sourceUrl: string,
  referenceUrl: string,
  params: ColorTransferParams,
  maxDimOrOptions: number | ApplyColorTransferOptions = 4096,
  outputMimeArg: EngineImageMime = "image/png",
  outputQualityArg = 1.0
): Promise<{ dataUrl: string; width: number; height: number; elapsedMs: number }> {
  const t0 = performance.now();

  const maxDim =
    typeof maxDimOrOptions === "number"
      ? maxDimOrOptions
      : (maxDimOrOptions?.maxDim ?? 4096);
  const outputMime: EngineImageMime =
    typeof maxDimOrOptions === "number"
      ? outputMimeArg
      : (maxDimOrOptions?.outputMime ?? "image/png");
  const outputQuality =
    typeof maxDimOrOptions === "number"
      ? outputQualityArg
      : (maxDimOrOptions?.outputQuality ?? 1.0);

  const [{ img: srcImg, analysis: srcAnalysis }, refAnalysis] =
    await Promise.all([
      getCachedSourceAnalysis(sourceUrl),
      getCachedReferenceAnalysis(referenceUrl),
    ]);

  const { width: w, height: h } = computeSafeCanvasSize(
    srcImg.naturalWidth || 800,
    srcImg.naturalHeight || 800,
    maxDim
  );

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 初始化失败");
  if (outputMime === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(srcImg, 0, 0, w, h);

  const srcImageData = ctx.getImageData(0, 0, w, h);
  const srcPixels = srcImageData.data;

  const alpha = clamp(params.intensity / 100, 0, 1);
  const protRatio = params.protectSubject
    ? clamp(params.protectionStrength / 100, 0, 1)
    : 0;

  const highlights = clamp(params.highlights, -50, 50);
  const shadows = clamp(params.shadows, -50, 50);
  const temperature = clamp(params.temperature, -50, 50);
  const saturation = clamp(params.saturation, -50, 50);
  const hasZonal =
    highlights !== 0 ||
    shadows !== 0 ||
    temperature !== 0 ||
    saturation !== 0;

  const labTmp = new Float64Array(3);
  const rgbTmp = new Uint8ClampedArray(3);

  if (alpha > 0) {
    if (params.algorithm === "reinhard") {
      if (!srcAnalysis.labStats) {
        srcAnalysis.labStats = computeLabStats(srcAnalysis.pixels);
      }
      if (!refAnalysis.labStats) {
        refAnalysis.labStats = computeLabStats(refAnalysis.pixels);
      }
      const srcStats = srcAnalysis.labStats;
      const refStats = refAnalysis.labStats;
      const scaleL = clamp(refStats.stdL / srcStats.stdL, 0.3, 3.0);
      const scaleA = clamp(refStats.stdA / srcStats.stdA, 0.25, 2.8);
      const scaleB = clamp(refStats.stdB / srcStats.stdB, 0.25, 2.8);

      for (let i = 0; i < srcPixels.length; i += 4) {
        const r = srcPixels[i];
        const g = srcPixels[i + 1];
        const b = srcPixels[i + 2];
        rgbToCieLabInto(r, g, b, labTmp);
        const l = labTmp[0];
        const a = labTmp[1];
        const bb = labTmp[2];

        const nl = clamp((l - srcStats.meanL) * scaleL + refStats.meanL, 0, 100);
        let na = clamp(
          (a - srcStats.meanA) * scaleA + refStats.meanA,
          -128,
          127
        );
        let nbb = clamp(
          (bb - srcStats.meanB) * scaleB + refStats.meanB,
          -128,
          127
        );

        if (protRatio > 0) {
          const darkNeutral = computeDarkNeutralWeight(l, a, bb);
          if (darkNeutral > 0) {
            const aSuppress =
              na > a
                ? Math.min(1, 1.35 * protRatio * darkNeutral)
                : 0.9 * protRatio * darkNeutral;
            na = a + (na - a) * (1 - aSuppress);
            nbb = bb + (nbb - bb) * (1 - 0.65 * protRatio * darkNeutral);
          }
        }

        cieLabToRgbInto(nl, na, nbb, rgbTmp);
        const tr = rgbTmp[0];
        const tg = rgbTmp[1];
        const tb = rgbTmp[2];

        const subjFactor =
          protRatio > 0 ? 1 - 0.85 * protRatio * computeSubjectWeight(r, g, b) : 1;
        const blend = alpha * subjFactor;
        srcPixels[i] = clampByte(r + (tr - r) * blend);
        srcPixels[i + 1] = clampByte(g + (tg - g) * blend);
        srcPixels[i + 2] = clampByte(b + (tb - b) * blend);
      }
    } else if (params.algorithm === "histogram") {
      if (!srcAnalysis.labCdf) {
        srcAnalysis.labCdf = buildLabCdf(srcAnalysis.pixels);
      }
      if (!refAnalysis.labCdf) {
        refAnalysis.labCdf = buildLabCdf(refAnalysis.pixels);
      }
      const srcCdf = srcAnalysis.labCdf;
      const refCdf = refAnalysis.labCdf;
      const lutL = buildInterpolatedCdfLut(srcCdf.cdfL, refCdf.cdfL);
      const lutA = buildInterpolatedCdfLut(srcCdf.cdfA, refCdf.cdfA);
      const lutB = buildInterpolatedCdfLut(srcCdf.cdfB, refCdf.cdfB);

      for (let i = 0; i < srcPixels.length; i += 4) {
        const r = srcPixels[i];
        const g = srcPixels[i + 1];
        const b = srcPixels[i + 2];
        rgbToCieLabInto(r, g, b, labTmp);
        const l = labTmp[0];
        const a = labTmp[1];
        const bb = labTmp[2];

        const nl = clamp(
          (sampleLutLinear(lutL, (l * 255) / 100) / 255) * 100,
          0,
          100
        );
        let na = clamp(sampleLutLinear(lutA, a + 128) - 128, -128, 127);
        let nbb = clamp(sampleLutLinear(lutB, bb + 128) - 128, -128, 127);

        if (protRatio > 0) {
          const darkNeutral = computeDarkNeutralWeight(l, a, bb);
          if (darkNeutral > 0) {
            const aSuppress =
              na > a
                ? Math.min(1, 1.35 * protRatio * darkNeutral)
                : 0.9 * protRatio * darkNeutral;
            na = a + (na - a) * (1 - aSuppress);
            nbb = bb + (nbb - bb) * (1 - 0.65 * protRatio * darkNeutral);
          }
        }

        cieLabToRgbInto(nl, na, nbb, rgbTmp);
        const tr = rgbTmp[0];
        const tg = rgbTmp[1];
        const tb = rgbTmp[2];

        const subjFactor =
          protRatio > 0 ? 1 - 0.85 * protRatio * computeSubjectWeight(r, g, b) : 1;
        const blend = alpha * subjFactor;
        srcPixels[i] = clampByte(r + (tr - r) * blend);
        srcPixels[i + 1] = clampByte(g + (tg - g) * blend);
        srcPixels[i + 2] = clampByte(b + (tb - b) * blend);
      }
    } else if (params.algorithm === "curve") {
      if (!srcAnalysis.labCdf) {
        srcAnalysis.labCdf = buildLabCdf(srcAnalysis.pixels);
      }
      if (!refAnalysis.labCdf) {
        refAnalysis.labCdf = buildLabCdf(refAnalysis.pixels);
      }
      const srcCdf = srcAnalysis.labCdf;
      const refCdf = refAnalysis.labCdf;
      const lutL = buildInterpolatedCdfLut(srcCdf.cdfL, refCdf.cdfL);

      for (let i = 0; i < srcPixels.length; i += 4) {
        const r = srcPixels[i];
        const g = srcPixels[i + 1];
        const b = srcPixels[i + 2];
        rgbToCieLabInto(r, g, b, labTmp);
        const l = labTmp[0];
        const a = labTmp[1];
        const bb = labTmp[2];

        const targetL = clamp(
          (sampleLutLinear(lutL, (l * 255) / 100) / 255) * 100,
          0,
          100
        );
        cieLabToRgbInto(targetL, a, bb, rgbTmp);
        const tr = rgbTmp[0];
        const tg = rgbTmp[1];
        const tb = rgbTmp[2];

        const subjFactor =
          protRatio > 0 ? 1 - 0.5 * protRatio * computeSubjectWeight(r, g, b) : 1;
        const blend = alpha * subjFactor;
        srcPixels[i] = clampByte(r + (tr - r) * blend);
        srcPixels[i + 1] = clampByte(g + (tg - g) * blend);
        srcPixels[i + 2] = clampByte(b + (tb - b) * blend);
      }
    } else {
      if (!srcAnalysis.ycbcrStats) {
        srcAnalysis.ycbcrStats = computeYCbCrStats(srcAnalysis.pixels);
      }
      if (!refAnalysis.ycbcrStats) {
        refAnalysis.ycbcrStats = computeYCbCrStats(refAnalysis.pixels);
      }
      const srcStats = srcAnalysis.ycbcrStats;
      const refStats = refAnalysis.ycbcrStats;
      const scaleY = clamp(refStats.stdY / srcStats.stdY, 0.35, 2.8);
      const scaleCb = clamp(refStats.stdCb / srcStats.stdCb, 0.3, 2.8);
      const scaleCr = clamp(refStats.stdCr / srcStats.stdCr, 0.3, 2.8);
      const shiftCb = (refStats.meanCb - srcStats.meanCb) * 0.35;
      const shiftCr = (refStats.meanCr - srcStats.meanCr) * 0.35;

      for (let i = 0; i < srcPixels.length; i += 4) {
        const r = srcPixels[i];
        const g = srcPixels[i + 1];
        const b = srcPixels[i + 2];

        const y = 0.299 * r + 0.587 * g + 0.114 * b;
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

        const ty = clamp((y - srcStats.meanY) * scaleY + refStats.meanY, 0, 255);
        const tcb = clamp(
          (cb - srcStats.meanCb) * scaleCb + refStats.meanCb + shiftCb,
          0,
          255
        );
        const tcr = clamp(
          (cr - srcStats.meanCr) * scaleCr + refStats.meanCr + shiftCr,
          0,
          255
        );

        const subjW = computeSubjectWeight(r, g, b);
        const chromaKeep =
          protRatio > 0 ? 1 - 0.92 * protRatio * subjW : 1 - 0.4 * subjW;
        const yBlend = alpha * (protRatio > 0 ? 1 - 0.25 * protRatio * subjW : 1);
        const cBlend = alpha * chromaKeep;

        let cbBlend = cBlend;
        let crBlend = cBlend;
        if (protRatio > 0 && y < 140) {
          rgbToCieLabInto(r, g, b, labTmp);
          const darkNeutral = computeDarkNeutralWeight(
            labTmp[0],
            labTmp[1],
            labTmp[2]
          );
          if (darkNeutral > 0) {
            const crSuppress =
              tcr > cr
                ? Math.min(1, 1.35 * protRatio * darkNeutral)
                : 0.9 * protRatio * darkNeutral;
            crBlend *= 1 - crSuppress;
            cbBlend *= 1 - 0.65 * protRatio * darkNeutral;
          }
        }

        const ny = y + (ty - y) * yBlend;
        const ncb = cb + (tcb - cb) * cbBlend - 128;
        const ncr = cr + (tcr - cr) * crBlend - 128;

        srcPixels[i] = clampByte(ny + 1.402 * ncr);
        srcPixels[i + 1] = clampByte(ny - 0.344136 * ncb - 0.714136 * ncr);
        srcPixels[i + 2] = clampByte(ny + 1.772 * ncb);
      }
    }
  }

  if (hasZonal) {
    for (let i = 0; i < srcPixels.length; i += 4) {
      const [zr, zg, zb] = applyZonalToPixel(
        srcPixels[i],
        srcPixels[i + 1],
        srcPixels[i + 2],
        highlights,
        shadows,
        temperature,
        saturation
      );
      srcPixels[i] = zr;
      srcPixels[i + 1] = zg;
      srcPixels[i + 2] = zb;
    }
  }

  if (alpha > 0 || hasZonal) {
    ctx.putImageData(srcImageData, 0, 0);
  }

  const dataUrl = canvasToSafeDataUrl(canvas, outputMime, outputQuality);
  return {
    dataUrl,
    width: w,
    height: h,
    elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
  };
}

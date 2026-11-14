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

export interface FaceAlignment {
  offsetX: number;  // px in coordSpace
  offsetY: number;  // px in coordSpace
  scale: number;    // 0.5..2.0
  rotation: number; // degrees -45..45
}

export interface FaceRestoreParams {
  alignment: FaceAlignment;
  feather: number;            // 0..100
  edgeProtection: number;     // 0..100
  enableAutoLab: boolean;
  autoLightMatch: number;     // 0..100
  autoColorMatch: number;     // 0..100
  detailPreservation: number; // 0..100
  brightness: number;         // -50..50
  contrast: number;           // -50..50
  saturation: number;         // -50..50
  warmth: number;             // -50..50
  onionOpacity?: number;      // 0..100 preview overlay
  showMaskOverlay?: boolean;  // preview mask tint
}

export const DEFAULT_FACE_RESTORE_PARAMS: FaceRestoreParams = {
  alignment: {
    offsetX: 0,
    offsetY: 0,
    scale: 1,
    rotation: 0,
  },
  feather: 65,
  edgeProtection: 65,
  enableAutoLab: true,
  autoLightMatch: 70,
  autoColorMatch: 75,
  detailPreservation: 85,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  onionOpacity: 0,
  showMaskOverlay: false,
};

export interface LabChannelStats {
  mean: number;
  std: number;
}

export interface LabRegionStats {
  count: number;
  L: LabChannelStats;
  a: LabChannelStats;
  b: LabChannelStats;
}

export interface LabDeltaSummary {
  dL: number;
  da: number;
  db: number;
}

export interface BrushStrokeOptions {
  from: { x: number; y: number };
  to: { x: number; y: number };
  brushSize: number;      // diameter in maskCanvas px
  flow?: number;          // 0..100, default 85
  hardness?: number;      // 0..1, inner core ratio, default 0.35
  erase?: boolean;        // default false
}

export interface CompositeFaceRestoreOptions {
  originalUrl: string;
  generatedUrl: string;
  maskCanvas: HTMLCanvasElement;
  params: FaceRestoreParams;
  /** Coordinate space of alignment.offsetX/offsetY (typically preview canvas size). Defaults to output size. */
  coordSpace?: { width: number; height: number };
  /** Max output side for fast preview (e.g. 900); omit or 4096 for full-res export. */
  maxDim?: number;
  /** Optional pre-loaded elements to avoid re-decoding during live dragging. */
  cachedOrigImg?: HTMLImageElement;
  cachedGenImg?: HTMLImageElement;
  cachedEdgeMap?: HTMLCanvasElement | null;
  /** Optional target canvas to render directly into. */
  targetCanvas?: HTMLCanvasElement;
  outputMime?: EngineImageMime;
  /** Skip toDataURL encoding during interactive 60fps preview. */
  skipDataUrl?: boolean;
}

export interface CompositeFaceRestoreResult {
  canvas: HTMLCanvasElement;
  dataUrl: string;
  width: number;
  height: number;
  labDelta: LabDeltaSummary | null;
}

function computeTrimmedStats(values: number[]): LabChannelStats {
  if (values.length === 0) return { mean: 0, std: 1 };
  const sorted = [...values].sort((a, b) => a - b);
  const start = Math.floor(sorted.length * 0.1);
  const end = Math.max(start + 1, Math.ceil(sorted.length * 0.9));
  let sum = 0;
  for (let i = start; i < end; i++) sum += sorted[i];
  const count = end - start;
  const mean = sum / count;
  let sq = 0;
  for (let i = start; i < end; i++) {
    const d = sorted[i] - mean;
    sq += d * d;
  }
  return { mean, std: Math.max(2, Math.sqrt(sq / count)) };
}

function sampleRegionLabStats(
  imgData: Uint8ClampedArray,
  maskData: Uint8ClampedArray
): LabRegionStats | null {
  const Ls: number[] = [];
  const as: number[] = [];
  const bs: number[] = [];
  const totalPixels = imgData.length / 4;
  const stride = totalPixels > 300_000 ? 3 : 1;

  for (let p = 0; p < totalPixels; p += stride) {
    const idx = p * 4;
    if (maskData[idx + 3] < 96 || imgData[idx + 3] < 180) continue;
    const [L, a, b] = rgbToCieLab(
      imgData[idx],
      imgData[idx + 1],
      imgData[idx + 2]
    );
    if (L < 14 || L > 96) continue;
    Ls.push(L);
    as.push(a);
    bs.push(b);
  }
  if (Ls.length < 24) return null;
  return {
    count: Ls.length,
    L: computeTrimmedStats(Ls),
    a: computeTrimmedStats(as),
    b: computeTrimmedStats(bs),
  };
}

/**
 * Generates an 8-bit Sobel edge-strength canvas from a base image canvas.
 * Used to preserve high-contrast facial/hair boundaries during mask feathering.
 */
export function buildEdgeMapCanvas(
  srcCanvas: HTMLCanvasElement
): HTMLCanvasElement {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const sCtx = srcCanvas.getContext("2d");
  const oCtx = out.getContext("2d");
  if (!sCtx || !oCtx || w < 3 || h < 3) return out;

  const src = sCtx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    lum[i] = 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
  }

  const edgeImg = oCtx.createImageData(w, h);
  const dst = edgeImg.data;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -lum[i - w - 1] +
        lum[i - w + 1] -
        2 * lum[i - 1] +
        2 * lum[i + 1] -
        lum[i + w - 1] +
        lum[i + w + 1];
      const gy =
        -lum[i - w - 1] -
        2 * lum[i - w] -
        lum[i - w + 1] +
        lum[i + w - 1] +
        2 * lum[i + w] +
        lum[i + w + 1];
      const mag = clampByte((Math.hypot(gx, gy) / 4) * 2.4);
      const p = i * 4;
      dst[p] = mag;
      dst[p + 1] = mag;
      dst[p + 2] = mag;
      dst[p + 3] = 255;
    }
  }
  oCtx.putImageData(edgeImg, 0, 0);
  return out;
}

/**
 * Applies Gaussian blur feathering to the raw brush mask while pulling
 * alpha back toward the raw mask along strong Sobel image edges.
 */
export function buildFeatheredEdgeMaskCanvas(
  rawMask: HTMLCanvasElement,
  edgeMap: HTMLCanvasElement | null,
  blurPx: number,
  edgeProtectionRatio: number
): HTMLCanvasElement {
  const w = rawMask.width;
  const h = rawMask.height;
  if (blurPx <= 0.5) return rawMask;

  const blurred = document.createElement("canvas");
  blurred.width = w;
  blurred.height = h;
  const bCtx = blurred.getContext("2d");
  if (!bCtx) return rawMask;

  bCtx.save();
  bCtx.filter = `blur(${blurPx.toFixed(1)}px)`;
  bCtx.drawImage(rawMask, 0, 0, w, h);
  bCtx.restore();

  if (!edgeMap || edgeProtectionRatio <= 0.01) {
    return blurred;
  }

  const rCtx = rawMask.getContext("2d");
  const eCtx = edgeMap.getContext("2d");
  if (!rCtx || !eCtx) return blurred;

  const rawData = rCtx.getImageData(0, 0, w, h).data;
  const edgeData = eCtx.getImageData(0, 0, w, h).data;
  const blurImg = bCtx.getImageData(0, 0, w, h);
  const out = blurImg.data;
  const total = w * h;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const edgeFactor = (edgeData[p] / 255) * edgeProtectionRatio;
    const aBlur = out[p + 3];
    const aRaw = rawData[p + 3];
    out[p + 3] = Math.round(aBlur * (1 - edgeFactor) + aRaw * edgeFactor);
  }
  bCtx.putImageData(blurImg, 0, 0);
  return blurred;
}

/**
 * Paint a smooth interpolated brush stroke onto a mask canvas.
 * Supports additive painting (`erase = false`) and erasing (`erase = true`).
 */
export function paintEdgeAwareBrushStroke(
  maskCanvas: HTMLCanvasElement,
  options: BrushStrokeOptions
): void {
  const ctx = maskCanvas.getContext("2d");
  if (!ctx) return;

  const radius = Math.max(1, options.brushSize / 2);
  const hardness = clamp(options.hardness ?? 0.35, 0, 0.95);
  const innerRadius = Math.max(0, radius * hardness);
  const flowAlpha = clamp((options.flow ?? 85) / 100, 0.08, 1);
  const erase = Boolean(options.erase);

  const stamp = (x: number, y: number) => {
    ctx.save();
    ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
    const grad = ctx.createRadialGradient(x, y, innerRadius, x, y, radius);
    grad.addColorStop(0, `rgba(255,255,255,${flowAlpha})`);
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const { from, to } = options;
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  if (dist < 0.01) {
    stamp(to.x, to.y);
    return;
  }

  const step = Math.max(1.5, options.brushSize * 0.18);
  const steps = Math.max(1, Math.ceil(dist / step));
  for (let i = 0; i <= steps; i++) {
    const ix = from.x + ((to.x - from.x) * i) / steps;
    const iy = from.y + ((to.y - from.y) * i) / steps;
    stamp(ix, iy);
  }
}

/**
 * CIE Lab frequency-separation skin/light harmonization:
 * transfers low-frequency luminance and chrominance statistics from the generated
 * image onto the aligned original face layer while preserving high-frequency pores & hair.
 */
export function applyFrequencySeparationHarmonization(options: {
  origLayer: HTMLCanvasElement;
  genBase: HTMLCanvasElement;
  mask: HTMLCanvasElement;
  autoLightMatch: number;     // 0..100
  autoColorMatch: number;     // 0..100
  detailPreservation: number; // 0..100
}): { canvas: HTMLCanvasElement; delta: LabDeltaSummary | null } {
  const {
    origLayer,
    genBase,
    mask,
    autoLightMatch,
    autoColorMatch,
    detailPreservation,
  } = options;
  const w = origLayer.width;
  const h = origLayer.height;
  if (autoLightMatch <= 0 && autoColorMatch <= 0) {
    return { canvas: origLayer, delta: null };
  }

  const blurR = Math.max(5, Math.round(Math.min(w, h) * 0.035));
  const origLowCanvas = document.createElement("canvas");
  origLowCanvas.width = w;
  origLowCanvas.height = h;
  const olCtx = origLowCanvas.getContext("2d");

  const genLowCanvas = document.createElement("canvas");
  genLowCanvas.width = w;
  genLowCanvas.height = h;
  const glCtx = genLowCanvas.getContext("2d");

  const oCtx = origLayer.getContext("2d");
  const mCtx = mask.getContext("2d");
  if (!olCtx || !glCtx || !oCtx || !mCtx) {
    return { canvas: origLayer, delta: null };
  }

  olCtx.filter = `blur(${blurR}px)`;
  olCtx.drawImage(origLayer, 0, 0, w, h);
  glCtx.filter = `blur(${blurR}px)`;
  glCtx.drawImage(genBase, 0, 0, w, h);

  const origLow = olCtx.getImageData(0, 0, w, h).data;
  const genLow = glCtx.getImageData(0, 0, w, h).data;
  const maskData = mCtx.getImageData(0, 0, w, h).data;

  const srcStats = sampleRegionLabStats(origLow, maskData);
  const tgtStats = sampleRegionLabStats(genLow, maskData);
  if (!srcStats || !tgtStats) {
    return { canvas: origLayer, delta: null };
  }

  const lightWeight = clamp(autoLightMatch, 0, 100) / 100;
  const colorWeight = clamp(autoColorMatch, 0, 100) / 100;
  const rawDL = tgtStats.L.mean - srcStats.L.mean;
  const rawDa = tgtStats.a.mean - srcStats.a.mean;
  const rawDb = tgtStats.b.mean - srcStats.b.mean;

  const dL = clamp(rawDL, -18, 18) * lightWeight;
  const da = clamp(rawDa, -14, 14) * colorWeight;
  const db = clamp(rawDb, -14, 14) * colorWeight;
  const rawRatioL = clamp(tgtStats.L.std / srcStats.L.std, 0.75, 1.3);
  const ratioL = 1 + (rawRatioL - 1) * lightWeight;
  const detailGain = 0.65 + (clamp(detailPreservation, 0, 100) / 100) * 0.55;

  const outCanvas = document.createElement("canvas");
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) return { canvas: origLayer, delta: null };

  const outImg = oCtx.getImageData(0, 0, w, h);
  const origPixels = outImg.data;
  const total = w * h;

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    if (maskData[p + 3] < 4 || origPixels[p + 3] < 10) continue;

    const hpR = origPixels[p] - origLow[p];
    const hpG = origPixels[p + 1] - origLow[p + 1];
    const hpB = origPixels[p + 2] - origLow[p + 2];

    const [L, a, b] = rgbToCieLab(origLow[p], origLow[p + 1], origLow[p + 2]);
    const adjL = clamp(
      srcStats.L.mean + (L - srcStats.L.mean) * ratioL + dL,
      0,
      100
    );
    const adjA = a + da;
    const adjB = b + db;

    const [lowR, lowG, lowB] = cieLabToRgb(adjL, adjA, adjB);
    origPixels[p] = clampByte(lowR + hpR * detailGain);
    origPixels[p + 1] = clampByte(lowG + hpG * detailGain);
    origPixels[p + 2] = clampByte(lowB + hpB * detailGain);
  }

  outCtx.putImageData(outImg, 0, 0);
  return {
    canvas: outCanvas,
    delta: { dL: rawDL, da: rawDa, db: rawDb },
  };
}

export function buildTransformedOriginalLayer(
  origImg: HTMLImageElement,
  w: number,
  h: number,
  params: FaceRestoreParams,
  txScaleX = 1,
  txScaleY = 1
): HTMLCanvasElement {
  const layerCanvas = document.createElement("canvas");
  layerCanvas.width = w;
  layerCanvas.height = h;
  const lCtx = layerCanvas.getContext("2d");
  if (!lCtx) return layerCanvas;

  const { alignment, brightness, contrast, saturation, warmth } = params;

  lCtx.save();
  const bVal = 100 + clamp(brightness, -80, 100);
  const cVal = 100 + clamp(contrast, -80, 100);
  const sVal = 100 + clamp(saturation, -100, 100);
  lCtx.filter = `brightness(${bVal}%) contrast(${cVal}%) saturate(${sVal}%)`;

  lCtx.translate(
    w / 2 + alignment.offsetX * txScaleX,
    h / 2 + alignment.offsetY * txScaleY
  );
  lCtx.rotate((alignment.rotation * Math.PI) / 180);
  lCtx.scale(alignment.scale, alignment.scale);

  const natW = Math.max(1, origImg.naturalWidth || w);
  const natH = Math.max(1, origImg.naturalHeight || h);
  const fitScale = Math.max(w / natW, h / natH);
  const dw = natW * fitScale;
  const dh = natH * fitScale;
  lCtx.drawImage(origImg, -dw / 2, -dh / 2, dw, dh);
  lCtx.restore();

  if (warmth !== 0) {
    lCtx.save();
    lCtx.globalCompositeOperation = "source-atop";
    lCtx.fillStyle =
      warmth > 0
        ? `rgba(255, 148, 56, ${Math.min(0.42, (warmth / 50) * 0.35)})`
        : `rgba(64, 156, 255, ${Math.min(0.42, (-warmth / 50) * 0.35)})`;
    lCtx.fillRect(0, 0, w, h);
    lCtx.restore();
  }
  return layerCanvas;
}

function maskHasStrokes(mask: HTMLCanvasElement): boolean {
  const ctx = mask.getContext("2d");
  if (!ctx || mask.width <= 0 || mask.height <= 0) return false;
  const data = ctx.getImageData(0, 0, mask.width, mask.height).data;
  const stride = data.length > 200_000 ? 16 : 4;
  for (let i = 3; i < data.length; i += stride) {
    if (data[i] > 2) return true;
  }
  return false;
}

/**
 * Composite the aligned, frequency-separated original face onto the AI generated image
 * using the brush mask and Sobel edge-aware feathering.
 */
export async function compositeFaceRestore(
  options: CompositeFaceRestoreOptions
): Promise<CompositeFaceRestoreResult> {
  const {
    originalUrl,
    generatedUrl,
    maskCanvas,
    params,
    coordSpace,
    maxDim = 4096,
    cachedOrigImg,
    cachedGenImg,
    cachedEdgeMap,
    targetCanvas,
    outputMime = "image/png",
    skipDataUrl = false,
  } = options;

  const [origImg, genImg] = await Promise.all([
    cachedOrigImg ? Promise.resolve(cachedOrigImg) : loadHtmlImage(originalUrl),
    cachedGenImg ? Promise.resolve(cachedGenImg) : loadHtmlImage(generatedUrl),
  ]);

  const { width: outW, height: outH } = computeSafeCanvasSize(
    genImg.naturalWidth || 800,
    genImg.naturalHeight || 800,
    maxDim
  );

  const txScaleX = coordSpace && coordSpace.width > 0 ? outW / coordSpace.width : 1;
  const txScaleY = coordSpace && coordSpace.height > 0 ? outH / coordSpace.height : 1;

  const out = targetCanvas ?? document.createElement("canvas");
  if (out.width !== outW || out.height !== outH) {
    out.width = outW;
    out.height = outH;
  }
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Canvas 初始化失败");

  if (outputMime === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
  } else {
    ctx.clearRect(0, 0, outW, outH);
  }
  ctx.drawImage(genImg, 0, 0, outW, outH);

  let labDelta: LabDeltaSummary | null = null;
  const hasMask = maskHasStrokes(maskCanvas);

  const origLayer = buildTransformedOriginalLayer(
    origImg,
    outW,
    outH,
    params,
    txScaleX,
    txScaleY
  );

  if (params.onionOpacity && params.onionOpacity > 0) {
    ctx.save();
    ctx.globalAlpha = clamp(params.onionOpacity / 100, 0, 1);
    ctx.drawImage(origLayer, 0, 0);
    ctx.restore();
  }

  if (hasMask) {
    const scaledMask =
      maskCanvas.width === outW && maskCanvas.height === outH
        ? maskCanvas
        : (() => {
            const c = document.createElement("canvas");
            c.width = outW;
            c.height = outH;
            c.getContext("2d")?.drawImage(maskCanvas, 0, 0, outW, outH);
            return c;
          })();

    const edgeMap = cachedEdgeMap ?? buildEdgeMapCanvas(out);
    const blurPx =
      (clamp(params.feather, 0, 100) / 100) *
      Math.max(4, Math.min(outW, outH) * 0.025);
    const featheredMask = buildFeatheredEdgeMaskCanvas(
      scaledMask,
      edgeMap,
      blurPx,
      clamp(params.edgeProtection, 0, 100) / 100
    );

    let activeOrig = origLayer;
    if (params.enableAutoLab) {
      const genBase = document.createElement("canvas");
      genBase.width = outW;
      genBase.height = outH;
      genBase.getContext("2d")?.drawImage(genImg, 0, 0, outW, outH);

      const harmonized = applyFrequencySeparationHarmonization({
        origLayer,
        genBase,
        mask: featheredMask,
        autoLightMatch: params.autoLightMatch,
        autoColorMatch: params.autoColorMatch,
        detailPreservation: params.detailPreservation,
      });
      activeOrig = harmonized.canvas;
      labDelta = harmonized.delta;
    }

    const maskedOrig = document.createElement("canvas");
    maskedOrig.width = outW;
    maskedOrig.height = outH;
    const mCtx = maskedOrig.getContext("2d");
    if (mCtx) {
      mCtx.drawImage(activeOrig, 0, 0, outW, outH);
      mCtx.globalCompositeOperation = "destination-in";
      mCtx.drawImage(featheredMask, 0, 0, outW, outH);
      ctx.drawImage(maskedOrig, 0, 0);
    }

    if (params.showMaskOverlay) {
      const tintCanvas = document.createElement("canvas");
      tintCanvas.width = outW;
      tintCanvas.height = outH;
      const tCtx = tintCanvas.getContext("2d");
      if (tCtx) {
        tCtx.drawImage(featheredMask, 0, 0, outW, outH);
        tCtx.globalCompositeOperation = "source-in";
        tCtx.fillStyle = "rgba(200, 147, 82, 0.28)";
        tCtx.fillRect(0, 0, outW, outH);
        ctx.drawImage(tintCanvas, 0, 0);
      }
    }
  }

  const dataUrl = skipDataUrl
    ? ""
    : canvasToSafeDataUrl(out, outputMime, 0.95);

  return {
    canvas: out,
    dataUrl,
    width: outW,
    height: outH,
    labDelta,
  };
}

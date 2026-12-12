import {
  type EngineImageMime,
  canvasToSafeDataUrl,
  clamp,
  computeSafeCanvasSize,
  loadHtmlImage,
} from "./_shared";

export interface DividerLine {
  pos: number;        // normalized [0..1]
  halfPx: number;     // detected half-width of gutter band in natural px
  confidence: number; // [0..1]
}

export interface OuterInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface GridDetectionResult {
  rows: number;
  cols: number;
  hDividers: DividerLine[];
  vDividers: DividerLine[];
  outerInsets: OuterInsets;
  confidence: number;
  suggestedTrimPx: number;
  hasOuterBorder: boolean;
  imageWidth: number;
  imageHeight: number;
}

export interface GridSlice {
  id: string;
  row: number;
  col: number;
  width: number;
  height: number;
  dataUrl: string;
}

export interface NormRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export const CANDIDATE_GRID_LAYOUTS: readonly (readonly [number, number])[] = [
  [2, 2],
  [2, 3],
  [3, 2],
  [3, 3],
  [3, 4],
  [4, 3],
  [4, 4],
  [5, 5],
];

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.round((sorted.length - 1) * clamp(p, 0, 1))] ?? 0;
}

function normalizePercentile(arr: number[]): number[] {
  const lo = percentile(arr, 0.12);
  const span = percentile(arr, 0.94) - lo;
  if (span < 1e-4) return arr.map(() => 0);
  return arr.map((v) => clamp((v - lo) / span, 0, 1));
}

function smoothTriangular(arr: number[], radius = 2): number[] {
  if (radius <= 0) return [...arr];
  const out = new Array<number>(arr.length).fill(0);
  for (let i = 0; i < arr.length; i++) {
    let acc = 0;
    let wSum = 0;
    for (let d = -radius; d <= radius; d++) {
      const idx = i + d;
      if (idx < 0 || idx >= arr.length) continue;
      const w = radius + 1 - Math.abs(d);
      acc += arr[idx] * w;
      wSum += w;
    }
    out[i] = wSum > 0 ? acc / wSum : arr[i];
  }
  return out;
}

interface AxisProfile {
  mean: number[];
  uniformity: number[];
  separator: number[];
  score: number[];
}

function computeAxisProfile(
  lum: Float32Array,
  w: number,
  h: number,
  axis: "row" | "col"
): AxisProfile {
  const len = axis === "row" ? h : w;
  const cross = axis === "row" ? w : h;
  const step = Math.max(1, Math.floor(cross / 900));

  const mean = new Array<number>(len).fill(0);
  const uniformity = new Array<number>(len).fill(0);
  const gradient = new Array<number>(len).fill(0);
  const coverage = new Array<number>(len).fill(0);

  for (let i = 0; i < len; i++) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(len - 1, i + 1);
    let sum = 0;
    let sumSq = 0;
    let gradSum = 0;
    let edgeHits = 0;
    let cnt = 0;

    for (let a = 0; a < cross; a += step) {
      const val = axis === "row" ? lum[i * w + a] : lum[a * w + i];
      const vPrev = axis === "row" ? lum[prev * w + a] : lum[a * w + prev];
      const vNext = axis === "row" ? lum[next * w + a] : lum[a * w + next];
      const dv = Math.abs(vNext - vPrev);
      sum += val;
      sumSq += val * val;
      gradSum += dv;
      if (dv >= 22) edgeHits++;
      cnt++;
    }

    const m = cnt > 0 ? sum / cnt : 0;
    const variance = cnt > 0 ? Math.max(0, sumSq / cnt - m * m) : 0;
    mean[i] = m;
    uniformity[i] = clamp(1 - Math.sqrt(variance) / 74, 0, 1);
    gradient[i] = cnt > 0 ? gradSum / cnt : 0;
    coverage[i] = cnt > 0 ? edgeHits / cnt : 0;
  }

  const rWin = Math.max(1, Math.min(3, Math.floor(len / 120)));
  const contrast = mean.map((m, idx) => {
    const mPrev = mean[Math.max(0, idx - rWin)];
    const mNext = mean[Math.min(len - 1, idx + rWin)];
    return (
      (Math.abs(m - mPrev) + Math.abs(m - mNext) + Math.abs(mPrev - mNext)) / 3
    );
  });

  const separator = mean.map((m, idx) => {
    const dist = clamp(Math.abs(m - 127.5) / 110, 0, 1);
    return uniformity[idx] * (0.35 + 0.65 * dist);
  });

  const ng = normalizePercentile(smoothTriangular(gradient, 1));
  const nc = normalizePercentile(smoothTriangular(coverage, 1));
  const nct = normalizePercentile(smoothTriangular(contrast, 2));
  const ns = normalizePercentile(smoothTriangular(separator, 2));

  const score = smoothTriangular(
    mean.map((_, idx) =>
      clamp(
        0.34 * ng[idx] + 0.31 * nc[idx] + 0.15 * nct[idx] + 0.2 * ns[idx],
        0,
        1
      )
    ),
    1
  );

  return { mean, uniformity, separator, score };
}

function detectDividersForCount(
  profile: AxisProfile,
  count: number,
  sensitivity = 0.56
): { position: number; start: number; end: number; confidence: number }[] {
  const len = profile.score.length;
  if (count <= 1 || len <= 2) return [];

  const cell = len / count;
  const searchWin = Math.max(
    4,
    Math.round(cell * (0.18 + (1 - clamp(sensitivity, 0.05, 0.99)) * 0.1))
  );
  const bandHalfLimit = Math.max(2, Math.round(0.12 * cell));
  const divs: {
    position: number;
    start: number;
    end: number;
    confidence: number;
  }[] = [];

  for (let r = 1; r < count; r++) {
    const target = r * cell;
    const prevPos = divs.length > 0 ? divs[divs.length - 1].position : 0;
    const from = Math.max(
      Math.round(prevPos + 0.32 * cell),
      Math.round(target - searchWin),
      1
    );
    const to = Math.min(Math.round(target + searchWin), len - 2);
    const median = percentile(profile.score.slice(from, to + 1), 0.5);

    let bestIdx = Math.round(clamp(target, from, to));
    let bestScore =
      (profile.score[bestIdx] ?? 0) -
      (0.06 * Math.abs(bestIdx - target)) / Math.max(1, searchWin);

    for (let idx = from; idx <= to; idx++) {
      const s =
        profile.score[idx] -
        (0.06 * Math.abs(idx - target)) / Math.max(1, searchWin);
      if (s > bestScore) {
        bestScore = s;
        bestIdx = idx;
      }
    }

    let gIdx = bestIdx;
    let gSep =
      0.75 * profile.separator[bestIdx] + 0.25 * profile.uniformity[bestIdx];
    const bandLo = Math.max(from, bestIdx - bandHalfLimit);
    const bandHi = Math.min(to, bestIdx + bandHalfLimit);

    for (let idx = bandLo; idx <= bandHi; idx++) {
      const sv = 0.75 * profile.separator[idx] + 0.25 * profile.uniformity[idx];
      if (sv > gSep) {
        gSep = sv;
        gIdx = idx;
      }
    }

    let start = bestIdx;
    let end = bestIdx;
    const gMean = profile.mean[gIdx];
    if (gSep >= 0.62 && profile.uniformity[gIdx] >= 0.52) {
      start = gIdx;
      end = gIdx;
      while (
        start > bandLo &&
        gIdx - start < bandHalfLimit &&
        profile.uniformity[start - 1] >= 0.48 &&
        Math.abs(profile.mean[start - 1] - gMean) <= 20
      ) {
        start--;
      }
      while (
        end < bandHi &&
        end - gIdx < bandHalfLimit &&
        profile.uniformity[end + 1] >= 0.48 &&
        Math.abs(profile.mean[end + 1] - gMean) <= 20
      ) {
        end++;
      }
      bestIdx = Math.round((start + end) / 2);
    }

    const pLo = Math.max(from, start - 2);
    const pHi = Math.min(to, end + 2);
    let peak = profile.score[pLo] ?? 0;
    for (let idx = pLo + 1; idx <= pHi; idx++) {
      peak = Math.max(peak, profile.score[idx] ?? 0);
    }
    const prom = clamp((peak - median) / Math.max(0.15, 1 - median), 0, 1);
    const confidence = clamp(0.46 * clamp(peak, 0, 1) + 0.54 * prom, 0, 1);

    divs.push({ position: bestIdx, start, end, confidence });
  }

  return divs;
}

function detectOuterMargin(
  profile: AxisProfile,
  scale: number
): { leadingPx: number; trailingPx: number } {
  const len = profile.mean.length;
  const maxScan = Math.floor(len * 0.18);
  const isBorderLine = (idx: number, refMean: number) => {
    const u = profile.uniformity[idx];
    const m = profile.mean[idx];
    const isSolidEdge = u >= 0.72 && (m >= 225 || m <= 30 || u >= 0.9);
    return isSolidEdge && Math.abs(m - refMean) <= 22;
  };

  let lead = 0;
  if (len > 16 && profile.uniformity[0] >= 0.72) {
    const ref0 = profile.mean[0];
    while (lead < maxScan && isBorderLine(lead, ref0)) {
      lead++;
    }
  }

  let trail = 0;
  if (len > 16 && profile.uniformity[len - 1] >= 0.72) {
    const ref1 = profile.mean[len - 1];
    while (trail < maxScan && isBorderLine(len - 1 - trail, ref1)) {
      trail++;
    }
  }

  return {
    leadingPx: lead >= 2 ? Math.round(lead / scale) : 0,
    trailingPx: trail >= 2 ? Math.round(trail / scale) : 0,
  };
}

function analyzeImageProfiles(img: HTMLImageElement, maxDim = 900) {
  const natW = img.naturalWidth || 1;
  const natH = img.naturalHeight || 1;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const w = Math.max(16, Math.round(natW * scale));
  const h = Math.max(16, Math.round(natH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);

  const { data } = ctx.getImageData(0, 0, w, h);
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    lum[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  }

  return {
    natW,
    natH,
    scale,
    w,
    h,
    rowProfile: computeAxisProfile(lum, w, h, "row"),
    colProfile: computeAxisProfile(lum, w, h, "col"),
  };
}

function buildDividersFromAnalysis(
  rowDivs: { position: number; start: number; end: number; confidence: number }[],
  colDivs: { position: number; start: number; end: number; confidence: number }[],
  w: number,
  h: number,
  natW: number,
  natH: number,
  scale: number,
  outerInsets: OuterInsets
): GridDetectionResult {
  const hDividers: DividerLine[] = rowDivs.map((d) => ({
    pos: clamp(d.position / h, 0.02, 0.98),
    halfPx: d.end > d.start ? (d.end - d.start + 1) / (2 * scale) : 0,
    confidence: d.confidence,
  }));
  const vDividers: DividerLine[] = colDivs.map((d) => ({
    pos: clamp(d.position / w, 0.02, 0.98),
    halfPx: d.end > d.start ? (d.end - d.start + 1) / (2 * scale) : 0,
    confidence: d.confidence,
  }));

  const all = [...rowDivs, ...colDivs];
  const confidence =
    all.length > 0
      ? all.reduce((acc, d) => acc + d.confidence, 0) / all.length
      : 1;
  const hasBands = [...hDividers, ...vDividers].some((d) => d.halfPx >= 1.5);
  const hasOuterBorder =
    outerInsets.top >= 4 ||
    outerInsets.bottom >= 4 ||
    outerInsets.left >= 4 ||
    outerInsets.right >= 4;

  return {
    rows: hDividers.length + 1,
    cols: vDividers.length + 1,
    hDividers,
    vDividers,
    outerInsets,
    confidence,
    suggestedTrimPx: hasBands ? 1 : 0,
    hasOuterBorder,
    imageWidth: natW,
    imageHeight: natH,
  };
}

function detectGridForLayout(
  img: HTMLImageElement,
  rows: number,
  cols: number,
  sensitivity = 0.56
): GridDetectionResult {
  const natW = img.naturalWidth || 1;
  const natH = img.naturalHeight || 1;
  const analysis = analyzeImageProfiles(img, 900);
  if (!analysis) {
    return {
      rows,
      cols,
      hDividers: Array.from({ length: Math.max(0, rows - 1) }, (_, i) => ({
        pos: (i + 1) / rows,
        halfPx: 0,
        confidence: 0,
      })),
      vDividers: Array.from({ length: Math.max(0, cols - 1) }, (_, i) => ({
        pos: (i + 1) / cols,
        halfPx: 0,
        confidence: 0,
      })),
      outerInsets: { top: 0, bottom: 0, left: 0, right: 0 },
      confidence: 0,
      suggestedTrimPx: 0,
      hasOuterBorder: false,
      imageWidth: natW,
      imageHeight: natH,
    };
  }

  const { scale, w, h, rowProfile, colProfile } = analysis;
  const rowMargin = detectOuterMargin(rowProfile, scale);
  const colMargin = detectOuterMargin(colProfile, scale);
  const outerInsets: OuterInsets = {
    top: rowMargin.leadingPx,
    bottom: rowMargin.trailingPx,
    left: colMargin.leadingPx,
    right: colMargin.trailingPx,
  };

  const rowDivs = detectDividersForCount(rowProfile, rows, sensitivity);
  const colDivs = detectDividersForCount(colProfile, cols, sensitivity);

  return buildDividersFromAnalysis(
    rowDivs,
    colDivs,
    w,
    h,
    natW,
    natH,
    scale,
    outerInsets
  );
}

/**
 * Insert a new divider line at the midpoint of the largest remaining gap.
 */
export function insertDividerInLargestGap(
  existing: DividerLine[]
): DividerLine[] {
  const sorted = [...existing].sort((a, b) => a.pos - b.pos);
  const bounds = [0, ...sorted.map((d) => d.pos), 1];
  let maxGap = 0;
  let insertAt = 0.5;
  for (let i = 0; i < bounds.length - 1; i++) {
    const gap = bounds[i + 1] - bounds[i];
    if (gap > maxGap) {
      maxGap = gap;
      insertAt = (bounds[i] + bounds[i + 1]) / 2;
    }
  }
  if (maxGap < 0.04) return existing;
  return [
    ...sorted,
    { pos: clamp(insertAt, 0.03, 0.97), halfPx: 0, confidence: 1 },
  ].sort((a, b) => a.pos - b.pos);
}

/**
 * Auto-detect optimal grid layout (2x2..5x5) or refine a forced layout using
 * multi-scan gradient + edge coverage + local contrast + separator uniformity.
 */
export async function detectImageGrid(
  imageUrl: string,
  forcedLayout?: [number, number],
  sensitivity = 0.56
): Promise<GridDetectionResult> {
  const img = await loadHtmlImage(imageUrl);
  if (forcedLayout) {
    return detectGridForLayout(img, forcedLayout[0], forcedLayout[1], sensitivity);
  }

  const analysis = analyzeImageProfiles(img, 720);
  if (!analysis) {
    return detectGridForLayout(img, 3, 3, sensitivity);
  }

  const { rowProfile, colProfile } = analysis;
  let bestScore = -1;
  let bestRows = 3;
  let bestCols = 3;

  for (const [rows, cols] of CANDIDATE_GRID_LAYOUTS) {
    const rDivs = detectDividersForCount(rowProfile, rows, sensitivity);
    const cDivs = detectDividersForCount(colProfile, cols, sensitivity);
    const all = [...rDivs, ...cDivs];
    if (all.length === 0) continue;
    const meanConf = all.reduce((acc, d) => acc + d.confidence, 0) / all.length;
    const minConf = Math.min(...all.map((d) => d.confidence));
    const score =
      0.72 * meanConf + 0.28 * minConf - 0.018 * Math.max(0, rows + cols - 6);
    if (score > bestScore) {
      bestScore = score;
      bestRows = rows;
      bestCols = cols;
    }
  }

  if (bestScore < 0.28) {
    return detectGridForLayout(img, 3, 3, sensitivity);
  }

  return detectGridForLayout(img, bestRows, bestCols, sensitivity);
}

/**
 * Slice a grid image along detected/edited dividers into individual cell images.
 */
export async function sliceImageByGrid(
  imageUrl: string,
  detection: GridDetectionResult,
  trimPx = detection.suggestedTrimPx,
  trimOuterBorder = detection.hasOuterBorder,
  outputMime: EngineImageMime = "image/png"
): Promise<GridSlice[]> {
  const img = await loadHtmlImage(imageUrl);
  const W = Math.max(1, img.naturalWidth || 800);
  const H = Math.max(1, img.naturalHeight || 800);

  const sortedH = [...detection.hDividers].sort((a, b) => a.pos - b.pos);
  const sortedV = [...detection.vDividers].sort((a, b) => a.pos - b.pos);
  const { outerInsets } = detection;

  type EdgeBoundary = {
    start?: number;
    beforeEnd?: number;
    afterStart?: number;
    end?: number;
  };

  const yEdges: EdgeBoundary[] = [
    { start: trimOuterBorder ? clamp(outerInsets.top + trimPx, 0, Math.max(0, H - 1)) : 0 },
    ...sortedH.map((d) => {
      const center = Math.round(d.pos * H);
      const half = Math.round(d.halfPx + trimPx);
      return {
        beforeEnd: clamp(center - half, 0, H),
        afterStart: clamp(center + half, 0, H),
      };
    }),
    { end: trimOuterBorder ? clamp(H - outerInsets.bottom - trimPx, 1, H) : H },
  ];

  const xEdges: EdgeBoundary[] = [
    { start: trimOuterBorder ? clamp(outerInsets.left + trimPx, 0, Math.max(0, W - 1)) : 0 },
    ...sortedV.map((d) => {
      const center = Math.round(d.pos * W);
      const half = Math.round(d.halfPx + trimPx);
      return {
        beforeEnd: clamp(center - half, 0, W),
        afterStart: clamp(center + half, 0, W),
      };
    }),
    { end: trimOuterBorder ? clamp(W - outerInsets.right - trimPx, 1, W) : W },
  ];

  const rowRanges: { y1: number; y2: number }[] = [];
  for (let r = 0; r <= sortedH.length; r++) {
    const y1 = r === 0 ? (yEdges[0].start ?? 0) : (yEdges[r].afterStart ?? 0);
    const y2 =
      r === sortedH.length
        ? (yEdges[yEdges.length - 1].end ?? H)
        : (yEdges[r + 1].beforeEnd ?? H);
    rowRanges.push({ y1, y2 });
  }

  const colRanges: { x1: number; x2: number }[] = [];
  for (let c = 0; c <= sortedV.length; c++) {
    const x1 = c === 0 ? (xEdges[0].start ?? 0) : (xEdges[c].afterStart ?? 0);
    const x2 =
      c === sortedV.length
        ? (xEdges[xEdges.length - 1].end ?? W)
        : (xEdges[c + 1].beforeEnd ?? W);
    colRanges.push({ x1, x2 });
  }

  const generated: GridSlice[] = [];
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 初始化失败");

  const stamp = Date.now();
  for (let r = 0; r < rowRanges.length; r++) {
    for (let c = 0; c < colRanges.length; c++) {
      const sx = Math.max(0, Math.min(W - 1, Math.round(colRanges[c].x1)));
      const sy = Math.max(0, Math.min(H - 1, Math.round(rowRanges[r].y1)));
      const ex = Math.max(sx + 1, Math.min(W, Math.round(colRanges[c].x2)));
      const ey = Math.max(sy + 1, Math.min(H, Math.round(rowRanges[r].y2)));

      const sw = Math.max(1, Math.min(W - sx, ex - sx));
      const sh = Math.max(1, Math.min(H - sy, ey - sy));
      const { width: outW, height: outH } = computeSafeCanvasSize(sw, sh);

      canvas.width = outW;
      canvas.height = outH;
      if (outputMime === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, outW, outH);
      } else {
        ctx.clearRect(0, 0, outW, outH);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

      generated.push({
        id: `slice_${r}_${c}_${stamp}`,
        row: r + 1,
        col: c + 1,
        width: outW,
        height: outH,
        dataUrl: canvasToSafeDataUrl(canvas, outputMime, 1.0),
      });
    }
  }

  return generated;
}

/**
 * Crop a single image by normalized [0..1] rectangle with <= 4096 / 16MP safety limits
 * and empty "data:," guard.
 */
export async function cropImageByRect(
  imageUrl: string,
  normRect: NormRect,
  outputMime: EngineImageMime = "image/png",
  maxDim = 4096
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadHtmlImage(imageUrl);
  const natW = Math.max(1, img.naturalWidth || 800);
  const natH = Math.max(1, img.naturalHeight || 800);

  const sx = clamp(Math.round(normRect.x * natW), 0, Math.max(0, natW - 1));
  const sy = clamp(Math.round(normRect.y * natH), 0, Math.max(0, natH - 1));
  const sw = clamp(Math.round(normRect.w * natW), 1, Math.max(1, natW - sx));
  const sh = clamp(Math.round(normRect.h * natH), 1, Math.max(1, natH - sy));

  const { width: outW, height: outH } = computeSafeCanvasSize(sw, sh, maxDim);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 初始化失败");

  if (outputMime === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

  return {
    dataUrl: canvasToSafeDataUrl(canvas, outputMime, 1.0),
    width: outW,
    height: outH,
  };
}

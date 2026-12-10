/**
 * Compare-view registration (display only, never touches either file).
 *
 * AI outputs rarely land pixel-for-pixel on their input: the model may re-frame by a
 * few percent, and the output canvas uses the nearest preset aspect instead of the
 * input's exact one. This engine estimates a uniform scale + translation that maps a
 * comparison base onto the output frame by maximizing the normalized cross-correlation
 * of gradient magnitude over a coarse-to-fine pyramid, which tolerates relighting and
 * regrading between the two images.
 */

import { loadHtmlImage } from "./_shared";

export interface CompareAlignment {
  /** Base center offset from the output frame center, in output pixels. */
  dx: number;
  dy: number;
  /** Multiplier on top of the contain-fit scale of the base inside the output frame. */
  scale: number;
}

export interface ImageDims {
  width: number;
  height: number;
}

export interface CompareAlignmentResult extends CompareAlignment {
  confident: boolean;
  /** Gradient NCC at the best placement (−1..1). */
  score: number;
  /** Gradient NCC at the plain contain-fit placement. */
  baselineScore: number;
}

export const IDENTITY_COMPARE_ALIGNMENT: CompareAlignment = {
  dx: 0,
  dy: 0,
  scale: 1,
};

export const COMPARE_ALIGN_SCALE_LIMITS = { min: 0.5, max: 2.5 } as const;

/** Minimum gradient NCC for an automatic result to be applied without asking. */
const CONFIDENT_SCORE = 0.3;
const LEVEL_LONG_EDGES = [64, 160, 400];
const MIN_OVERLAP_FRAC = 0.5;

export function isIdentityAlignment(a: CompareAlignment): boolean {
  return (
    Math.abs(a.dx) < 0.05 &&
    Math.abs(a.dy) < 0.05 &&
    Math.abs(a.scale - 1) < 1e-4
  );
}

function containFitScale(out: ImageDims, base: ImageDims): number {
  return Math.min(out.width / base.width, out.height / base.height);
}

/** Base layer box inside the output frame, as CSS percentages of the frame. */
export function computeBaseLayerBox(
  out: ImageDims,
  base: ImageDims,
  a: CompareAlignment
): { left: number; top: number; width: number; height: number } {
  const k = containFitScale(out, base) * a.scale;
  const bw = base.width * k;
  const bh = base.height * k;
  return {
    left: ((out.width / 2 + a.dx - bw / 2) / out.width) * 100,
    top: ((out.height / 2 + a.dy - bh / 2) / out.height) * 100,
    width: (bw / out.width) * 100,
    height: (bh / out.height) * 100,
  };
}

interface Plane {
  w: number;
  h: number;
  d: Float32Array;
}

interface Integral {
  stride: number;
  s: Float64Array;
  q: Float64Array;
}

interface Resampled {
  plane: Plane;
  integral: Integral;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface LevelData {
  out: Plane;
  outIntegral: Integral;
  base: Plane;
  /** Output px → level px. */
  px: number;
  py: number;
  /** Rendered base width ÷ ideal contain-fit width at this level (rounding drift). */
  baseRatio: number;
}

function sobelMagnitude(src: Plane): Plane {
  const { w, h, d } = src;
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const r0 = (y - 1) * w;
    const r1 = y * w;
    const r2 = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const gx =
        d[r0 + x + 1] +
        2 * d[r1 + x + 1] +
        d[r2 + x + 1] -
        d[r0 + x - 1] -
        2 * d[r1 + x - 1] -
        d[r2 + x - 1];
      const gy =
        d[r2 + x - 1] +
        2 * d[r2 + x] +
        d[r2 + x + 1] -
        d[r0 + x - 1] -
        2 * d[r0 + x] -
        d[r0 + x + 1];
      out[r1 + x] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return { w, h, d: out };
}

function buildIntegral(p: Plane): Integral {
  const stride = p.w + 1;
  const s = new Float64Array(stride * (p.h + 1));
  const q = new Float64Array(stride * (p.h + 1));
  for (let y = 0; y < p.h; y++) {
    let rs = 0;
    let rq = 0;
    for (let x = 0; x < p.w; x++) {
      const v = p.d[y * p.w + x];
      rs += v;
      rq += v * v;
      const idx = (y + 1) * stride + x + 1;
      s[idx] = s[idx - stride] + rs;
      q[idx] = q[idx - stride] + rq;
    }
  }
  return { stride, s, q };
}

/** Inclusive rectangle sums of value and squared value. */
function rectSums(
  I: Integral,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): [number, number] {
  const a = y0 * I.stride + x0;
  const b = y0 * I.stride + x1 + 1;
  const c = (y1 + 1) * I.stride + x0;
  const d = (y1 + 1) * I.stride + x1 + 1;
  return [I.s[d] - I.s[b] - I.s[c] + I.s[a], I.q[d] - I.q[b] - I.q[c] + I.q[a]];
}

/**
 * Resamples the base gradient for relative scale `s` and level-px translation
 * (cx, cy) into a frame-sized plane padded by `m` on every side, so integer shifts
 * within ±m can be scored by window offsets.
 */
function resampleBase(
  g: Plane,
  fw: number,
  fh: number,
  m: number,
  s: number,
  cx: number,
  cy: number
): Resampled | null {
  const rw = fw + 2 * m;
  const rh = fh + 2 * m;
  const inv = 1 / s;
  const u0 = (-m + 0.5 - fw / 2 - cx) * inv + g.w / 2 - 0.5;
  const v0 = (-m + 0.5 - fh / 2 - cy) * inv + g.h / 2 - 0.5;
  // Keep bilinear taps inside the gradient interior [1, size-2].
  const x0 = Math.max(0, Math.ceil((1 - u0) * s));
  const x1 = Math.min(rw - 1, Math.floor((g.w - 3 - u0) * s));
  const y0 = Math.max(0, Math.ceil((1 - v0) * s));
  const y1 = Math.min(rh - 1, Math.floor((g.h - 3 - v0) * s));
  if (x0 > x1 || y0 > y1) return null;

  const cols = x1 - x0 + 1;
  const ui = new Int32Array(cols);
  const uf = new Float32Array(cols);
  for (let k = 0; k < cols; k++) {
    const u = Math.min(g.w - 3, Math.max(1, u0 + (x0 + k) * inv));
    ui[k] = Math.floor(u);
    uf[k] = u - ui[k];
  }
  const d = new Float32Array(rw * rh);
  for (let y = y0; y <= y1; y++) {
    const v = Math.min(g.h - 3, Math.max(1, v0 + y * inv));
    const vi = Math.floor(v);
    const vf = v - vi;
    const rowA = vi * g.w;
    const rowB = rowA + g.w;
    const outRow = y * rw;
    for (let k = 0; k < cols; k++) {
      const i = ui[k];
      const f = uf[k];
      const top = g.d[rowA + i] + (g.d[rowA + i + 1] - g.d[rowA + i]) * f;
      const bot = g.d[rowB + i] + (g.d[rowB + i + 1] - g.d[rowB + i]) * f;
      d[outRow + x0 + k] = top + (bot - top) * vf;
    }
  }
  const plane = { w: rw, h: rh, d };
  return { plane, integral: buildIntegral(plane), x0, x1, y0, y1 };
}

/** Scores every integer shift within ±m; returns a (2m+1)² grid (NaN = invalid). */
function scoreShifts(level: LevelData, r: Resampled, m: number): Float64Array {
  const { out, outIntegral } = level;
  const fw = out.w;
  const fh = out.h;
  const side = 2 * m + 1;
  const scores = new Float64Array(side * side).fill(Number.NaN);
  const baseArea = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
  const minN = Math.max(
    0.25 * fw * fh,
    MIN_OVERLAP_FRAC * Math.min(fw * fh, baseArea)
  );
  const od = out.d;
  const rd = r.plane.d;
  const rw = r.plane.w;
  for (let j = -m; j <= m; j++) {
    const ylo = Math.max(1, r.y0 - m + j);
    const yhi = Math.min(fh - 2, r.y1 - m + j);
    if (ylo > yhi) continue;
    for (let i = -m; i <= m; i++) {
      const xlo = Math.max(1, r.x0 - m + i);
      const xhi = Math.min(fw - 2, r.x1 - m + i);
      if (xlo > xhi) continue;
      const n = (xhi - xlo + 1) * (yhi - ylo + 1);
      if (n < minN) continue;
      const [sa, qa] = rectSums(outIntegral, xlo, ylo, xhi, yhi);
      const [sb, qb] = rectSums(
        r.integral,
        xlo + m - i,
        ylo + m - j,
        xhi + m - i,
        yhi + m - j
      );
      let sab = 0;
      for (let y = ylo; y <= yhi; y++) {
        const oRow = y * fw;
        const rRow = (y + m - j) * rw + m - i;
        for (let x = xlo; x <= xhi; x++) {
          sab += od[oRow + x] * rd[rRow + x];
        }
      }
      const varA = qa - (sa * sa) / n;
      const varB = qb - (sb * sb) / n;
      const den = Math.sqrt(Math.max(0, varA) * Math.max(0, varB));
      if (den < 1e-9) continue;
      scores[(j + m) * side + (i + m)] = (sab - (sa * sb) / n) / den;
    }
  }
  return scores;
}

interface Candidate {
  /** True relative scale (contain-fit = 1). */
  scale: number;
  /** Translation in output px. */
  dx: number;
  dy: number;
  score: number;
}

interface ScaleEval extends Candidate {
  grid: Float64Array;
  bi: number;
  bj: number;
  m: number;
  /** Level-px center used for the grid (before integer shift). */
  cx: number;
  cy: number;
}

function evaluateScale(
  level: LevelData,
  trueScale: number,
  dx: number,
  dy: number,
  m: number
): ScaleEval | null {
  const s = trueScale / level.baseRatio;
  const cx = dx * level.px;
  const cy = dy * level.py;
  const r = resampleBase(level.base, level.out.w, level.out.h, m, s, cx, cy);
  if (!r) return null;
  const grid = scoreShifts(level, r, m);
  const side = 2 * m + 1;
  let best = -Infinity;
  let bi = 0;
  let bj = 0;
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const v = grid[j * side + i];
      if (v > best) {
        best = v;
        bi = i - m;
        bj = j - m;
      }
    }
  }
  if (!Number.isFinite(best)) return null;
  return {
    scale: trueScale,
    dx: (cx + bi) / level.px,
    dy: (cy + bj) / level.py,
    score: best,
    grid,
    bi,
    bj,
    m,
    cx,
    cy,
  };
}

function parabolicOffset(left: number, mid: number, right: number): number {
  if (!Number.isFinite(left) || !Number.isFinite(right)) return 0;
  const den = left - 2 * mid + right;
  if (Math.abs(den) < 1e-12) return 0;
  return Math.max(-0.5, Math.min(0.5, (left - right) / (2 * den)));
}

function geometricRange(from: number, to: number, ratio: number): number[] {
  const values: number[] = [1];
  for (let v = 1 / ratio; v >= from; v /= ratio) values.unshift(v);
  for (let v = ratio; v <= to; v *= ratio) values.push(v);
  return values;
}

const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException("对齐已取消", "AbortError");
  }
}

const REFINE_STEPS: Array<{ step: number; span: number; m: number }> = [
  { step: 0.006, span: 3, m: 3 },
  { step: 0.0025, span: 2, m: 2 },
];

async function searchAlignment(
  levels: LevelData[],
  coverRatio: number,
  signal?: AbortSignal
): Promise<CompareAlignmentResult | null> {
  const checkpoint = async () => {
    await yieldToMain();
    throwIfAborted(signal);
  };
  const coarse = levels[0];
  const sMin = 0.8;
  const sMax = Math.min(
    COMPARE_ALIGN_SCALE_LIMITS.max,
    Math.max(1.25, coverRatio * 1.08)
  );
  const m0 = Math.ceil(0.15 * Math.max(coarse.out.w, coarse.out.h));
  const coarseEvals: ScaleEval[] = [];
  for (const scale of geometricRange(sMin, sMax, 1.02)) {
    const ev = evaluateScale(coarse, scale, 0, 0, m0);
    if (ev) coarseEvals.push(ev);
    await checkpoint();
  }
  if (coarseEvals.length === 0) return null;

  // Refine the three strongest local peaks across scale; prune to one after level 1.
  let candidates: Candidate[] = coarseEvals
    .filter((ev, idx) => {
      const prev = coarseEvals[idx - 1]?.score ?? -Infinity;
      const next = coarseEvals[idx + 1]?.score ?? -Infinity;
      return ev.score >= prev && ev.score >= next;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  let best: Candidate = candidates[0];

  for (let li = 1; li < levels.length; li++) {
    const level = levels[li];
    const { step, span, m } = REFINE_STEPS[Math.min(li, REFINE_STEPS.length) - 1];
    let levelBest: ScaleEval | null = null;
    let levelEvals: Array<ScaleEval | null> = [];
    for (const cand of candidates) {
      const evals: Array<ScaleEval | null> = [];
      for (let k = -span; k <= span; k++) {
        evals.push(
          evaluateScale(level, cand.scale * (1 + k * step), cand.dx, cand.dy, m)
        );
        await checkpoint();
      }
      for (const ev of evals) {
        if (ev && (!levelBest || ev.score > levelBest.score)) {
          levelBest = ev;
          levelEvals = evals;
        }
      }
    }
    if (!levelBest) break;

    if (li === levels.length - 1) {
      // Sub-pixel translation and sub-step scale from parabolic peak fits.
      const peak = levelBest;
      const side = 2 * peak.m + 1;
      const at = (i: number, j: number) => {
        const ii = i + peak.m;
        const jj = j + peak.m;
        if (ii < 0 || jj < 0 || ii >= side || jj >= side) return Number.NaN;
        return peak.grid[jj * side + ii];
      };
      const ox = parabolicOffset(at(peak.bi - 1, peak.bj), peak.score, at(peak.bi + 1, peak.bj));
      const oy = parabolicOffset(at(peak.bi, peak.bj - 1), peak.score, at(peak.bi, peak.bj + 1));
      const idx = levelEvals.indexOf(peak);
      const os = parabolicOffset(
        levelEvals[idx - 1]?.score ?? Number.NaN,
        peak.score,
        levelEvals[idx + 1]?.score ?? Number.NaN
      );
      levelBest = {
        ...peak,
        dx: (peak.cx + peak.bi + ox) / level.px,
        dy: (peak.cy + peak.bj + oy) / level.py,
        scale: peak.scale * (1 + os * step),
      };
    }
    candidates = [levelBest];
    best = levelBest;
  }

  const fine = levels[levels.length - 1];
  const baseline = evaluateScale(fine, 1, 0, 0, 0)?.score ?? Number.NaN;
  if (
    Number.isFinite(baseline) &&
    (baseline >= best.score ||
      (best.score - baseline < 0.004 &&
        Math.abs(best.dx) < 1 &&
        Math.abs(best.dy) < 1 &&
        Math.abs(best.scale - 1) < 0.002))
  ) {
    return {
      dx: 0,
      dy: 0,
      scale: 1,
      score: baseline,
      baselineScore: baseline,
      confident: baseline >= CONFIDENT_SCORE,
    };
  }
  const atScaleLimit = best.scale <= sMin * 1.005 || best.scale >= sMax * 0.995;
  return {
    dx: best.dx,
    dy: best.dy,
    scale: best.scale,
    score: best.score,
    baselineScore: baseline,
    confident: best.score >= CONFIDENT_SCORE && !atScaleLimit,
  };
}

function rasterizeGray(img: HTMLImageElement, w: number, h: number): Plane {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("浏览器无法创建对齐画布");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  canvas.width = 0;
  canvas.height = 0;
  const d = new Float32Array(w * h);
  for (let i = 0, p = 0; i < d.length; i++, p += 4) {
    d[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  return { w, h, d };
}

/**
 * Estimates how the comparison base should be scaled/shifted (relative to a centered
 * contain-fit) so its content lines up with the output. Returns null when either image
 * cannot be read.
 */
export async function estimateCompareAlignment(
  outputUrl: string,
  baseUrl: string,
  options: { signal?: AbortSignal } = {}
): Promise<CompareAlignmentResult | null> {
  try {
    const [outImg, baseImg] = await Promise.all([
      loadHtmlImage(outputUrl),
      loadHtmlImage(baseUrl),
    ]);
    throwIfAborted(options.signal);
    const out: ImageDims = { width: outImg.naturalWidth, height: outImg.naturalHeight };
    const base: ImageDims = { width: baseImg.naturalWidth, height: baseImg.naturalHeight };
    if (!out.width || !out.height || !base.width || !base.height) return null;

    const contain = containFitScale(out, base);
    const cover = Math.max(out.width / base.width, out.height / base.height);
    const outLong = Math.max(out.width, out.height);
    const levels: LevelData[] = [];
    for (const edge of LEVEL_LONG_EDGES) {
      const p = Math.min(1, edge / outLong);
      const fw = Math.max(16, Math.round(out.width * p));
      const fh = Math.max(16, Math.round(out.height * p));
      const px = fw / out.width;
      const idealBw = base.width * contain * px;
      const bw = Math.max(16, Math.round(idealBw));
      const bh = Math.max(16, Math.round(base.height * contain * px));
      const outPlane = sobelMagnitude(rasterizeGray(outImg, fw, fh));
      levels.push({
        out: outPlane,
        outIntegral: buildIntegral(outPlane),
        base: sobelMagnitude(rasterizeGray(baseImg, bw, bh)),
        px,
        py: fh / out.height,
        baseRatio: bw / idealBw,
      });
      await yieldToMain();
      throwIfAborted(options.signal);
    }
    return await searchAlignment(levels, cover / contain, options.signal);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    return null;
  }
}

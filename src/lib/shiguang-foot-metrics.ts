import { releaseCanvas } from "@/lib/image-memory";

export interface FootContactCluster {
  /** Normalized horizontal center within the cutout image (0..1, unmirrored). */
  readonly centerXNorm: number;
  /** Normalized half-width of the grounded sole contact span (0..0.5). */
  readonly halfWidthNorm: number;
  /** Normalized bottom Y coordinate of this foot's sole within the cutout image (0..1). */
  readonly bottomYNorm: number;
  /** Vertical rise above the lowest grounded sole in normalized cutout height (0..1). */
  readonly riseNorm: number;
}

export interface CutoutFootMetrics {
  /** Lowest solid opaque sole boundary within the cutout image (0..1). */
  readonly soleBottomNorm: number;
  /** Grounded foot contact clusters ordered from lowest (primary) to slightly lifted. */
  readonly clusters: readonly FootContactCluster[];
}

const DEFAULT_FOOT_METRICS: CutoutFootMetrics = {
  soleBottomNorm: 1,
  clusters: [{ centerXNorm: 0.5, halfWidthNorm: 0.22, bottomYNorm: 1, riseNorm: 0 }],
};

const metricsCache = new WeakMap<HTMLImageElement, CutoutFootMetrics>();

function analyzeCutoutAlpha(img: HTMLImageElement): CutoutFootMetrics {
  const natW = Math.max(1, img.naturalWidth || img.width);
  const natH = Math.max(1, img.naturalHeight || img.height);
  if (typeof document === "undefined") return DEFAULT_FOOT_METRICS;

  const scale = Math.min(1, 240 / Math.max(natW, natH));
  const aw = Math.max(8, Math.round(natW * scale));
  const ah = Math.max(8, Math.round(natH * scale));

  const work = document.createElement("canvas");
  work.width = aw;
  work.height = ah;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    releaseCanvas(work);
    return DEFAULT_FOOT_METRICS;
  }

  try {
    ctx.clearRect(0, 0, aw, ah);
    ctx.drawImage(img, 0, 0, aw, ah);
    let data: Uint8ClampedArray;
    try {
      data = ctx.getImageData(0, 0, aw, ah).data;
    } catch {
      return DEFAULT_FOOT_METRICS;
    }

    const findSoleRow = (alphaThreshold: number, minRowPixels: number): number => {
      for (let y = ah - 1; y >= 0; y -= 1) {
        let count = 0;
        const rowOffset = y * aw * 4;
        for (let x = 0; x < aw; x += 1) {
          if (data[rowOffset + x * 4 + 3] >= alphaThreshold) {
            count += 1;
            if (count >= minRowPixels) return y;
          }
        }
      }
      return -1;
    };

    const minSolidPixels = Math.max(2, Math.round(aw * 0.02));
    let alphaThreshold = 110;
    let soleRow = findSoleRow(alphaThreshold, minSolidPixels);
    if (soleRow < 0) {
      alphaThreshold = 24;
      soleRow = findSoleRow(alphaThreshold, 1);
    }
    if (soleRow < 0) return DEFAULT_FOOT_METRICS;

    const soleBottomNorm = Math.min(1, Math.max(0.1, (soleRow + 1) / ah));
    const bandTop = Math.max(0, soleRow - Math.max(6, Math.round(ah * 0.14)));

    const colBottom = new Int16Array(aw);
    colBottom.fill(-1);
    for (let x = 0; x < aw; x += 1) {
      for (let y = soleRow; y >= bandTop; y -= 1) {
        if (data[(y * aw + x) * 4 + 3] >= alphaThreshold) {
          colBottom[x] = y;
          break;
        }
      }
    }

    // Group adjacent active columns into foot segments, splitting on vertical sole jumps
    // so an overlapping front/back shoe pair each gets its own grounded shadow.
    const maxGapBridge = Math.max(1, Math.round(aw * 0.02));
    const soleJumpTolPx = Math.max(4, Math.round(ah * 0.02));
    const segments: { start: number; end: number }[] = [];
    let segStart = -1;
    let gap = 0;
    let prevActiveY = -1;
    for (let x = 0; x < aw; x += 1) {
      const by = colBottom[x];
      if (by >= 0) {
        if (segStart < 0) {
          segStart = x;
        } else if (prevActiveY >= 0 && Math.abs(by - prevActiveY) > soleJumpTolPx) {
          segments.push({ start: segStart, end: x - 1 - gap });
          segStart = x;
        }
        gap = 0;
        prevActiveY = by;
      } else if (segStart >= 0) {
        gap += 1;
        if (gap > maxGapBridge) {
          segments.push({ start: segStart, end: x - gap });
          segStart = -1;
          gap = 0;
          prevActiveY = -1;
        }
      }
    }
    if (segStart >= 0) {
      segments.push({ start: segStart, end: aw - 1 - gap });
    }

    const maxRisePx = Math.max(4, Math.round(ah * 0.085));
    const soleBandTolPx = Math.max(3, Math.round(ah * 0.03));
    const clusters: FootContactCluster[] = [];

    const minClusterWidthPx = Math.max(2, Math.round(aw * 0.03));
    for (const seg of segments) {
      if (seg.end - seg.start + 1 < minClusterWidthPx) continue;
      let segMaxY = -1;
      for (let x = seg.start; x <= seg.end; x += 1) {
        if (colBottom[x] > segMaxY) segMaxY = colBottom[x];
      }
      if (segMaxY < 0 || soleRow - segMaxY > maxRisePx) continue;

      let soleMinX = aw;
      let soleMaxX = -1;
      let weightedX = 0;
      let weightSum = 0;
      for (let x = seg.start; x <= seg.end; x += 1) {
        const by = colBottom[x];
        if (by >= segMaxY - soleBandTolPx) {
          if (x < soleMinX) soleMinX = x;
          if (x > soleMaxX) soleMaxX = x;
          const w = by - (segMaxY - soleBandTolPx) + 1;
          weightedX += (x + 0.5) * w;
          weightSum += w;
        }
      }
      if (soleMaxX < soleMinX || weightSum <= 0) continue;

      const geomCenter = (soleMinX + soleMaxX + 1) / 2;
      const centerPx = geomCenter * 0.65 + (weightedX / weightSum) * 0.35;
      const halfSpanPx = Math.max(aw * 0.06, (soleMaxX - soleMinX + 1) / 2);

      clusters.push({
        centerXNorm: Math.min(0.95, Math.max(0.05, centerPx / aw)),
        halfWidthNorm: Math.min(0.48, Math.max(0.06, halfSpanPx / aw)),
        bottomYNorm: Math.min(1, Math.max(0.1, (segMaxY + 1) / ah)),
        riseNorm: Math.max(0, (soleRow - segMaxY) / ah),
      });
    }

    if (clusters.length === 0) {
      return {
        soleBottomNorm,
        clusters: [{ centerXNorm: 0.5, halfWidthNorm: 0.22, bottomYNorm: soleBottomNorm, riseNorm: 0 }],
      };
    }

    clusters.sort((a, b) => a.riseNorm - b.riseNorm);
    return { soleBottomNorm, clusters: clusters.slice(0, 4) };
  } finally {
    releaseCanvas(work);
  }
}

export function getCutoutFootMetrics(img: HTMLImageElement | null): CutoutFootMetrics {
  if (!img) return DEFAULT_FOOT_METRICS;
  const cached = metricsCache.get(img);
  if (cached) return cached;
  const metrics = analyzeCutoutAlpha(img);
  metricsCache.set(img, metrics);
  return metrics;
}

function drawSoftEllipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  stops: readonly (readonly [number, string])[],
): void {
  if (rx <= 0.5 || ry <= 0.5) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const [offset, color] of stops) {
    grad.addColorStop(offset, color);
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawBlurredWallSilhouette(
  ctx: CanvasRenderingContext2D,
  sprite: HTMLCanvasElement,
  figX: number,
  figY: number,
  figW: number,
  figH: number,
  offsetX: number,
  offsetY: number,
  alpha: number,
  canvasHeight: number,
): void {
  const pad = Math.max(8, Math.round(canvasHeight * 0.022));
  const sw = figW + pad * 2;
  const sh = figH + pad * 2;
  const silhouette = document.createElement("canvas");
  silhouette.width = sw;
  silhouette.height = sh;
  const mid = document.createElement("canvas");
  const tiny = document.createElement("canvas");
  try {
    const shCtx = silhouette.getContext("2d");
    if (!shCtx) return;
    shCtx.drawImage(sprite, pad, pad, figW, figH);
    shCtx.globalCompositeOperation = "source-in";
    shCtx.fillStyle = "#120A06";
    shCtx.fillRect(0, 0, sw, sh);

    // Progressive downscale/upscale blur avoids relying on ctx.filter (inconsistent across browsers)
    const downFactor = Math.max(4, Math.min(18, Math.round(canvasHeight / 140)));
    const tw = Math.max(6, Math.round(sw / downFactor));
    const th = Math.max(6, Math.round(sh / downFactor));
    const mw = Math.max(12, Math.round(sw / Math.max(2, downFactor * 0.45)));
    const mh = Math.max(12, Math.round(sh / Math.max(2, downFactor * 0.45)));

    tiny.width = tw;
    tiny.height = th;
    mid.width = mw;
    mid.height = mh;
    const tCtx = tiny.getContext("2d");
    const mCtx = mid.getContext("2d");
    if (!tCtx || !mCtx) return;
    tCtx.imageSmoothingEnabled = true;
    tCtx.imageSmoothingQuality = "high";
    mCtx.imageSmoothingEnabled = true;
    mCtx.imageSmoothingQuality = "high";

    mCtx.drawImage(silhouette, 0, 0, mw, mh);
    tCtx.drawImage(mid, 0, 0, tw, th);
    mCtx.clearRect(0, 0, mw, mh);
    mCtx.drawImage(tiny, 0, 0, mw, mh);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(mid, figX - pad + offsetX, figY - pad + offsetY, sw, sh);
    ctx.restore();
  } finally {
    releaseCanvas(silhouette);
    releaseCanvas(mid);
    releaseCanvas(tiny);
  }
}

export function drawGroundedFloorShadows(
  ctx: CanvasRenderingContext2D,
  params: {
    readonly footMetrics: CutoutFootMetrics;
    readonly figX: number;
    readonly figY: number;
    readonly figW: number;
    readonly figH: number;
    readonly canvasHeight: number;
    readonly castSign: number;
    readonly mirror: boolean;
    readonly contactStrength: number;
    readonly castStrength: number;
  },
): void {
  const {
    footMetrics,
    figX,
    figY,
    figW,
    figH,
    canvasHeight: h,
    castSign,
    mirror,
    contactStrength,
    castStrength,
  } = params;

  // Directional floor cast shadow anchored to each actual foot sole
  if (castStrength > 0) {
    const castRatio = castStrength / 100;
    for (const cluster of footMetrics.clusters) {
      const cxNorm = mirror ? 1 - cluster.centerXNorm : cluster.centerXNorm;
      const soleX = figX + cxNorm * figW;
      const soleY = figY + cluster.bottomYNorm * figH;
      const riseFade = Math.max(0.5, 1 - cluster.riseNorm * 4.5);
      const a = castRatio * riseFade;
      const rx = Math.max(8, cluster.halfWidthNorm * figW * 1.55 + figW * 0.07);
      const ry = Math.max(3, Math.min(h * 0.02, figH * 0.019 + h * 0.0025));
      const shiftX = castSign * (figW * 0.12 + cluster.halfWidthNorm * figW * 0.18);
      const shiftY = Math.max(1.2, ry * 0.24);
      drawSoftEllipse(ctx, soleX + shiftX, soleY + shiftY, rx, ry, [
        [0, `rgba(14, 9, 5, ${(0.42 * a).toFixed(3)})`],
        [0.45, `rgba(14, 9, 5, ${(0.21 * a).toFixed(3)})`],
        [0.78, `rgba(14, 9, 5, ${(0.06 * a).toFixed(3)})`],
        [1, "rgba(14, 9, 5, 0)"],
      ]);
    }
    if (footMetrics.clusters.length >= 2) {
      const pts = footMetrics.clusters.map((c) => ({
        x: figX + (mirror ? 1 - c.centerXNorm : c.centerXNorm) * figW,
        y: figY + c.bottomYNorm * figH,
      }));
      const avgX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const maxY = Math.max(...pts.map((p) => p.y));
      const span = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));
      const bridgeRx = Math.max(10, span * 0.62 + figW * 0.1);
      const bridgeRy = Math.max(3, Math.min(h * 0.016, figH * 0.014 + h * 0.002));
      drawSoftEllipse(ctx, avgX + castSign * figW * 0.08, maxY - bridgeRy * 0.08, bridgeRx, bridgeRy, [
        [0, `rgba(14, 9, 5, ${(0.18 * castRatio).toFixed(3)})`],
        [0.6, `rgba(14, 9, 5, ${(0.07 * castRatio).toFixed(3)})`],
        [1, "rgba(14, 9, 5, 0)"],
      ]);
    }
  }

  // Grounded shoe-sole AO contact shadow hugging each actual sole (pure radial gradients)
  if (contactStrength > 0) {
    const contactRatio = contactStrength / 100;
    for (const cluster of footMetrics.clusters) {
      const cxNorm = mirror ? 1 - cluster.centerXNorm : cluster.centerXNorm;
      const soleX = figX + cxNorm * figW;
      const soleY = figY + cluster.bottomYNorm * figH;
      const riseFade = Math.max(0.45, 1 - cluster.riseNorm * 5.5);
      const a = contactRatio * riseFade;
      const rx = Math.max(6, cluster.halfWidthNorm * figW * 1.1);
      const ry = Math.max(2, Math.min(h * 0.01, figH * 0.011 + h * 0.002));

      drawSoftEllipse(ctx, soleX, soleY + ry * 0.08, rx * 1.24, ry, [
        [0, `rgba(10, 6, 4, ${(0.38 * a).toFixed(3)})`],
        [0.52, `rgba(10, 6, 4, ${(0.16 * a).toFixed(3)})`],
        [1, "rgba(10, 6, 4, 0)"],
      ]);
      drawSoftEllipse(ctx, soleX, soleY - ry * 0.04, rx * 0.94, Math.max(1.2, ry * 0.4), [
        [0, `rgba(8, 5, 3, ${(0.76 * a).toFixed(3)})`],
        [0.48, `rgba(8, 5, 3, ${(0.42 * a).toFixed(3)})`],
        [1, "rgba(8, 5, 3, 0)"],
      ]);
    }
  }
}

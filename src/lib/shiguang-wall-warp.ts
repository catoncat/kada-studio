import {
  createDefaultLeftMount,
  getShiguangCopyByNo,
  getShiguangStyleById,
  SHIGUANG_COPY_ANCHOR_X,
  SHIGUANG_COPY_ANCHOR_Y,
  SHIGUANG_COPY_MASTER_WIDTH,
  SHIGUANG_DEFAULT_SIG_SCALE_PCT,
  type ShiguangLeftMountSettings,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import { releaseCanvas } from "@/lib/image-memory";

/** 墙上墨稿图层：原版墨迹图，或按改过文字重绘后的画布。 */
export type ShiguangLayerImage = HTMLImageElement | HTMLCanvasElement;

/** 图层像素尺寸（画布没有 naturalWidth，统一在这里取）。 */
export function layerPixelSize(img: ShiguangLayerImage): { readonly w: number; readonly h: number } {
  return img instanceof HTMLCanvasElement
    ? { w: Math.max(1, img.width), h: Math.max(1, img.height) }
    : { w: Math.max(1, img.naturalWidth || img.width), h: Math.max(1, img.naturalHeight || img.height) };
}

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface UnwarpedMountRect {
  readonly kind: "copy" | "signature";
  readonly lx: number;
  readonly ly: number;
  readonly dw: number;
  readonly dh: number;
}

export interface WallMountTransformParams {
  readonly canvasW: number;
  readonly canvasH: number;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly angleDeg: number;
  readonly curvePct: number;
  readonly perspectivePct: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function buildWallMountTransformParams(
  width: number,
  height: number,
  order: ShiguangOrderState,
): WallMountTransformParams {
  const shiftNorm = order.mount.shiftPct / 100;
  const verticalShiftNorm = (order.mount.verticalShiftPct ?? 0) / 100;
  return {
    canvasW: width,
    canvasH: height,
    anchorX: (0.245 + shiftNorm) * width,
    anchorY: (0.42 + verticalShiftNorm) * height,
    angleDeg: order.mount.angleDeg,
    curvePct: order.mount.curvePct ?? 0,
    perspectivePct: order.mount.perspectivePct ?? 0,
  };
}

export function getDefaultLeftMountForOrder(order: ShiguangOrderState): ShiguangLeftMountSettings {
  if (order.wall.kind === "custom") {
    const base = createDefaultLeftMount(0);
    return order.wall.detectedMount
      ? { ...base, ...order.wall.detectedMount, inkChoice: order.mount.inkChoice }
      : { ...base, inkChoice: order.mount.inkChoice };
  }
  const style = getShiguangStyleById(order.wall.styleId);
  return {
    ...createDefaultLeftMount(style),
    inkChoice: order.mount.inkChoice,
  };
}

export function isLeftMountAtPreset(order: ShiguangOrderState): boolean {
  const preset = getDefaultLeftMountForOrder(order);
  const m = order.mount;
  return (
    (m.copyPlacement ?? "left-wall") === "left-wall" &&
    Math.abs(m.angleDeg - preset.angleDeg) < 0.08 &&
    Math.abs(m.shiftPct - preset.shiftPct) < 0.15 &&
    Math.abs((m.verticalShiftPct ?? 0) - (preset.verticalShiftPct ?? 0)) < 0.15 &&
    Math.abs((m.curvePct ?? 0) - (preset.curvePct ?? 0)) < 0.15 &&
    Math.abs((m.perspectivePct ?? 0) - (preset.perspectivePct ?? 0)) < 0.15 &&
    Math.abs(m.scalePct - 100) < 0.5 &&
    Math.abs(m.sigOffsetXPct ?? 0) < 0.15 &&
    Math.abs(m.sigOffsetYPct ?? 0) < 0.15 &&
    Math.abs(
      (m.sigScalePct ?? SHIGUANG_DEFAULT_SIG_SCALE_PCT) -
        (preset.sigScalePct ?? SHIGUANG_DEFAULT_SIG_SCALE_PCT),
    ) < 0.5
  );
}

export function computeUnwarpedCopyRect(
  width: number,
  height: number,
  order: ShiguangOrderState,
  copyMaskImg: ShiguangLayerImage | null,
): UnwarpedMountRect | null {
  if (order.copy.kind === "none" || !copyMaskImg) return null;
  const style = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );
  const ax = 0.245 * width;
  const ay = 0.42 * height;
  const zoom = order.mount.scalePct / 100;
  const isArch19 = order.wall.kind === "builtin" && style.id === "19";
  const placement = order.mount.copyPlacement ?? "left-wall";

  if (placement === "vertical") {
    const { w: cw, h: ch } = layerPixelSize(copyMaskImg);
    const sc = Math.min((0.18 * width) / cw, (0.48 * height) / ch) * zoom;
    const dw = cw * sc;
    const dh = ch * sc;
    let x = (isArch19 ? 0.265 : 0.265) * width - dw / 2;
    if (isArch19) x = Math.max(0.145 * width, x);
    const y = 0.41 * height - dh / 2;
    return { kind: "copy", lx: x - ax, ly: y - ay, dw, dh };
  }

  if (placement === "bottom-left") {
    let dw: number;
    let dh: number;
    if (order.copy.kind === "stock") {
      const meta = getShiguangCopyByNo(order.copy.copyNo);
      const sc = zoom * 0.78 * (width / SHIGUANG_COPY_MASTER_WIDTH);
      dw = meta.cropW * sc;
      dh = meta.cropH * sc;
    } else {
      const { w: cw, h: ch } = layerPixelSize(copyMaskImg);
      const sc = Math.min((0.14 * width) / cw, (0.31 * height) / ch) * zoom;
      dw = cw * sc;
      dh = ch * sc;
    }
    const x = (isArch19 ? 0.145 : 0.058) * width;
    const y = 0.745 * height - dh;
    return { kind: "copy", lx: x - ax, ly: y - ay, dw, dh };
  }

  if (order.copy.kind === "stock") {
    const meta = getShiguangCopyByNo(order.copy.copyNo);
    const baseSc = width / SHIGUANG_COPY_MASTER_WIDTH;
    const sc = zoom * baseSc;
    const dw = meta.cropW * sc;
    const dh = meta.cropH * sc;
    let x = ax + (meta.cropLeft - SHIGUANG_COPY_ANCHOR_X) * sc;
    if (isArch19) x = Math.max(0.136 * width, x);
    // Keep the 100% visual center fixed as scalePct grows (identical at 100%)
    const baseCenterY = meta.cropTop + meta.cropH / 2 - SHIGUANG_COPY_ANCHOR_Y;
    const y = ay + baseCenterY * baseSc - dh / 2;
    return { kind: "copy", lx: x - ax, ly: y - ay, dw, dh };
  }

  const { w: cw, h: ch } = layerPixelSize(copyMaskImg);
  const sc = Math.min((0.174 * width) / cw, (0.416 * height) / ch) * zoom;
  const dw = cw * sc;
  const dh = ch * sc;
  return { kind: "copy", lx: -dw / 2, ly: -dh / 2, dw, dh };
}

export function computeUnwarpedSignatureRect(
  width: number,
  height: number,
  order: ShiguangOrderState,
  signatureImg: HTMLImageElement | null,
): UnwarpedMountRect | null {
  const hasActiveSig =
    order.signature.kind === "uploaded"
      ? Boolean(order.signature.imageDataUrl && signatureImg)
      : order.signature.kind === "font"
        ? Boolean(order.signature.text.trim() && signatureImg)
        : false;
  if (!hasActiveSig || !signatureImg) return null;

  const style = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );
  const ax = 0.245 * width;
  const ay = 0.42 * height;
  const sigOffsetXNorm = (order.mount.sigOffsetXPct ?? 0) / 100;
  const sigOffsetYNorm = (order.mount.sigOffsetYPct ?? 0) / 100;
  const sigScale = (order.mount.sigScalePct ?? SHIGUANG_DEFAULT_SIG_SCALE_PCT) / 100;
  const isArch19 = order.wall.kind === "builtin" && style.id === "19";
  const placement = order.mount.copyPlacement ?? "left-wall";

  const sw = Math.max(1, signatureImg.naturalWidth || signatureImg.width);
  const sh = Math.max(1, signatureImg.naturalHeight || signatureImg.height);
  const placementScale = placement === "bottom-left" ? 0.84 : 1;
  const sc = Math.min((0.103 * width) / sw, (0.066 * height) / sh) * sigScale * placementScale;
  const dw = sw * sc;
  const dh = sh * sc;
  if (placement === "bottom-left") {
    const x = (isArch19 ? 0.145 : 0.062) * width + sigOffsetXNorm * width;
    const y = 0.79 * height - dh / 2 + sigOffsetYNorm * height;
    return { kind: "signature", lx: x - ax, ly: y - ay, dw, dh };
  }
  const rightEnd = (isArch19 ? 0.318 : 0.362) * width;
  const x = rightEnd - dw + sigOffsetXNorm * width;
  const y = 0.732 * height - dh / 2 + sigOffsetYNorm * height;
  return { kind: "signature", lx: x - ax, ly: y - ay, dw, dh };
}

/**
 * 将左墙挂载局部坐标 (u, v) 映射到画布像素坐标：
 * 1) 柱面弧度包裹 (curvePct)：竖向字干维持铅垂，横向两侧微缩，基线呈自然圆弧
 * 2) 两点透视远近收敛 (perspectivePct)：围绕影棚相机视平线 (0.60H) 自然上俯下仰收敛，消除旧版刚性旋转造成的竖笔歪斜
 * 3) 微调旋转 (angleDeg)：供自由构图或特殊斜拍空墙微倾校正
 */
export function transformWallMountPoint(
  u: number,
  v: number,
  p: WallMountTransformParams,
): Point2D {
  const refHalfW = Math.max(1, 0.105 * p.canvasW);
  const s = u / refHalfW;
  const cNorm = clamp(p.curvePct, -18, 18) / 100;
  const pNorm = clamp(p.perspectivePct, -18, 18) / 100;

  const thetaMax = Math.min(0.62, Math.abs(cNorm) * 3.1);
  let uCyl = u;
  if (thetaMax > 0.008) {
    const sClamped = clamp(s, -1.4, 1.4);
    uCyl =
      refHalfW * (Math.sin(sClamped * thetaMax) / Math.sin(thetaMax)) +
      (s - sClamped) * refHalfW * Math.cos(thetaMax);
  }

  const arcAmp = cNorm * (0.165 * p.canvasW);
  const dyArc = arcAmp * (s * s - 0.36);

  const eyeLocalY = 0.6 * p.canvasH - p.anchorY;
  const perspK = pNorm * 0.62;
  const scaleY = clamp(1 - perspK * s, 0.68, 1.32);
  const uPersp = uCyl - perspK * 0.14 * refHalfW * (s * s - 0.5);
  const vPersp = eyeLocalY + (v + dyArc - eyeLocalY) * scaleY;

  const rad = (p.angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: p.anchorX + uPersp * cos - vPersp * sin,
    y: p.anchorY + uPersp * sin + vPersp * cos,
  };
}

export function computeWarpedRectBounds(
  rect: UnwarpedMountRect,
  p: WallMountTransformParams,
): {
  readonly kind: "copy" | "signature";
  readonly leftNorm: number;
  readonly rightNorm: number;
  readonly topNorm: number;
  readonly bottomNorm: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = rect.lx + t * rect.dw;
    for (const v of [rect.ly, rect.ly + rect.dh]) {
      const pt = transformWallMountPoint(u, v, p);
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  return {
    kind: rect.kind,
    leftNorm: minX / Math.max(1, p.canvasW),
    rightNorm: maxX / Math.max(1, p.canvasW),
    topNorm: minY / Math.max(1, p.canvasH),
    bottomNorm: maxY / Math.max(1, p.canvasH),
    minX,
    maxX,
    minY,
    maxY,
  };
}

export function drawWarpedWallLayer(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLCanvasElement,
  rect: UnwarpedMountRect,
  p: WallMountTransformParams,
  options: {
    readonly alpha: number;
    readonly shadowBlur: number;
    readonly shadowOffsetY: number;
  },
): void {
  const isIdentityWarp =
    Math.abs(p.curvePct) < 0.05 && Math.abs(p.perspectivePct) < 0.05;

  if (isIdentityWarp) {
    const rad = (p.angleDeg * Math.PI) / 180;
    ctx.save();
    ctx.translate(p.anchorX, p.anchorY);
    ctx.rotate(rad);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.shadowColor = "rgba(24, 14, 6, 0.20)";
    ctx.shadowBlur = options.shadowBlur;
    ctx.shadowOffsetY = options.shadowOffsetY;
    ctx.globalAlpha = options.alpha;
    ctx.drawImage(source, rect.lx, rect.ly, rect.dw, rect.dh);
    ctx.restore();
    return;
  }

  const b = computeWarpedRectBounds(rect, p);
  const margin = 8;
  const offX = Math.max(0, Math.floor(b.minX - margin));
  const offY = Math.max(0, Math.floor(b.minY - margin));
  const offW = Math.max(1, Math.min(p.canvasW - offX, Math.ceil(b.maxX - offX + margin)));
  const offH = Math.max(1, Math.min(p.canvasH - offY, Math.ceil(b.maxY - offY + margin)));

  const scratch = document.createElement("canvas");
  scratch.width = offW;
  scratch.height = offH;
  const sctx = scratch.getContext("2d");
  if (!sctx) {
    releaseCanvas(scratch);
    return;
  }
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = "high";

  const srcW = Math.max(
    1,
    "naturalWidth" in source && source.naturalWidth ? source.naturalWidth : source.width,
  );
  const srcH = Math.max(
    1,
    "naturalHeight" in source && source.naturalHeight ? source.naturalHeight : source.height,
  );
  const strips = 64;

  for (let i = 0; i < strips; i++) {
    const t0 = i / strips;
    const t1 = (i + 1) / strips;
    const u0 = rect.lx + t0 * rect.dw;
    const u1 = rect.lx + t1 * rect.dw;

    const tl = transformWallMountPoint(u0, rect.ly, p);
    const tr = transformWallMountPoint(u1, rect.ly, p);
    const bl = transformWallMountPoint(u0, rect.ly + rect.dh, p);

    const hx = tr.x - tl.x;
    const hy = tr.y - tl.y;
    const vx = bl.x - tl.x;
    const vy = bl.y - tl.y;
    const stripDestW = Math.max(0.5, Math.hypot(hx, hy));
    const overlapFrac = i < strips - 1 ? Math.min(0.35, 0.55 / stripDestW) : 0;

    const sx = t0 * srcW;
    const sw = Math.min(srcW - sx, (t1 - t0) * (1 + overlapFrac) * srcW);
    if (sw <= 0) continue;

    sctx.setTransform(
      hx * (1 + overlapFrac),
      hy * (1 + overlapFrac),
      vx,
      vy,
      tl.x - offX,
      tl.y - offY,
    );
    sctx.drawImage(source, sx, 0, sw, srcH, 0, 0, 1, 1);
  }

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.shadowColor = "rgba(24, 14, 6, 0.20)";
  ctx.shadowBlur = options.shadowBlur;
  ctx.shadowOffsetY = options.shadowOffsetY;
  ctx.globalAlpha = options.alpha;
  ctx.drawImage(scratch, offX, offY, offW, offH);
  ctx.restore();
  releaseCanvas(scratch);
}

/**
 * 针对用户上传的自定义空墙（2:1），扫描左墙与地面交界处的纵向明度梯度，
 * 稳健拟合折角斜率与弧墙曲率，自动给出开箱贴合参数（无缝纯色背景则保持平直 0）。
 */
export function estimateCustomWallMountPreset(
  img: HTMLImageElement,
): Pick<ShiguangLeftMountSettings, "angleDeg" | "curvePct" | "perspectivePct"> {
  const sw = 320;
  const sh = 160;
  const c = document.createElement("canvas");
  c.width = sw;
  c.height = sh;
  const q = c.getContext("2d", { willReadFrequently: true });
  if (!q) {
    releaseCanvas(c);
    return { angleDeg: 0, curvePct: 0, perspectivePct: 0 };
  }
  q.drawImage(img, 0, 0, sw, sh);
  const data = q.getImageData(0, 0, sw, sh).data;
  releaseCanvas(c);

  const lumaAt = (x: number, y: number) => {
    const idx = (y * sw + x) * 4;
    return 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
  };

  const samples: { readonly u: number; readonly v: number }[] = [];
  const yMin = Math.round(sh * 0.78);
  const yMax = Math.round(sh * 0.965);

  for (let i = 0; i < 16; i++) {
    const u = 0.1 + (i / 15) * 0.32;
    const x = Math.round(u * (sw - 1));
    let bestY = yMin;
    let bestGrad = 0;
    for (let y = yMin; y <= yMax; y++) {
      const g = Math.abs(lumaAt(x, Math.min(sh - 1, y + 2)) - lumaAt(x, Math.max(0, y - 2)));
      if (g > bestGrad) {
        bestGrad = g;
        bestY = y;
      }
    }
    if (bestGrad >= 7.5) {
      samples.push({ u, v: bestY / sh });
    }
  }

  if (samples.length < 9) {
    return { angleDeg: 0, curvePct: 0, perspectivePct: 0 };
  }

  const slopes: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      const du = samples[j].u - samples[i].u;
      if (Math.abs(du) >= 0.06) {
        slopes.push((samples[j].v - samples[i].v) / du);
      }
    }
  }
  slopes.sort((a, b) => a - b);
  const medSlope = slopes[Math.floor(slopes.length / 2)] ?? 0;

  const intercepts = samples.map((pt) => pt.v - medSlope * pt.u).sort((a, b) => a - b);
  const medIntercept = intercepts[Math.floor(intercepts.length / 2)] ?? 0.92;

  const inliers = samples.filter(
    (pt) => Math.abs(pt.v - (medIntercept + medSlope * pt.u)) <= 0.022,
  );
  if (inliers.length < Math.ceil(samples.length * 0.58)) {
    return { angleDeg: 0, curvePct: 0, perspectivePct: 0 };
  }

  const floorAngleDeg = (Math.atan(0.5 * medSlope) * 180) / Math.PI;
  const perspectivePct = clamp(Number((-floorAngleDeg * 0.95).toFixed(1)), -8, 8);

  const uMid = 0.26;
  const midRes = inliers
    .filter((pt) => Math.abs(pt.u - uMid) <= 0.07)
    .map((pt) => pt.v - (medIntercept + medSlope * pt.u));
  const endRes = inliers
    .filter((pt) => Math.abs(pt.u - uMid) >= 0.1)
    .map((pt) => pt.v - (medIntercept + medSlope * pt.u));

  let curvePct = 0;
  if (midRes.length >= 2 && endRes.length >= 2) {
    const avgMid = midRes.reduce((a, b) => a + b, 0) / midRes.length;
    const avgEnd = endRes.reduce((a, b) => a + b, 0) / endRes.length;
    const sagNorm = avgEnd - avgMid;
    if (Math.abs(sagNorm) >= 0.003) {
      curvePct = clamp(Number((sagNorm * 360).toFixed(1)), -5, 5);
    }
  }

  return {
    angleDeg: 0,
    curvePct,
    perspectivePct: Math.abs(perspectivePct) < 0.6 ? 0 : perspectivePct,
  };
}

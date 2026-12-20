import {
  getShiguangCopyByNo,
  getShiguangFrameById,
  SHIGUANG_COPY_ANCHOR_X,
  SHIGUANG_COPY_ANCHOR_Y,
  SHIGUANG_COPY_MASTER_WIDTH,
  type ShiguangCutoutPreviewBg,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import { releaseCanvas } from "@/lib/image-memory";
import {
  computeSceneGeometry,
  hexToRgbTuple,
  mapMainPhotoPointToCanvas,
  rgbLuma,
  type MountedLayerBounds,
  type RenderSceneResult,
  type ResolvedShiguangAssets,
  type SceneGeometry,
} from "@/lib/shiguang-geometry";

export {
  computeCrossPageMountedBounds,
  computeGazeVectorSummary,
  computeSceneGeometry,
  mapCanvasPointToMainPhoto,
  mapHorizonY,
  mapMainPhotoPointToCanvas,
  runShiguangPreflight,
  type MountedLayerBounds,
  type PreflightCheckItem,
  type RenderSceneResult,
  type ResolvedShiguangAssets,
  type SceneGeometry,
} from "@/lib/shiguang-geometry";

function drawWallBackground(
  ctx: CanvasRenderingContext2D,
  g: SceneGeometry,
  wallImg: HTMLImageElement | null,
): void {
  const { width: w, height: h, fromHorizon, toHorizon } = g;
  ctx.fillStyle = "#ECE2D4";
  ctx.fillRect(0, 0, w, h);
  if (!wallImg) return;

  const iw = wallImg.naturalWidth || wallImg.width;
  const ih = wallImg.naturalHeight || wallImg.height;
  if (!iw || !ih) return;

  const sw = Math.min(ih * 2, iw);
  const sh = sw / 2;
  const srcX = (iw - sw) / 2 + (g.isCrossPage ? 0 : 0.55 * sw);
  const srcW = g.isCrossPage ? sw : 0.4 * sw;
  const srcY = ih - sh;
  const cutY = Math.round(h * toHorizon);

  ctx.drawImage(wallImg, srcX, srcY, srcW, sh * fromHorizon, 0, 0, w, cutY);
  ctx.drawImage(wallImg, srcX, srcY + sh * fromHorizon, srcW, sh * (1 - fromHorizon), 0, cutY, w, h - cutY);
}

function drawGalleryFrameAndPhoto(ctx: CanvasRenderingContext2D, g: SceneGeometry, order: ShiguangOrderState, mainPhotoImg: HTMLImageElement | null): void {
  const preset = getShiguangFrameById(order.framePresetId);
  const { fx, fy, fw, fh, side, innerX, innerY, innerW, innerH, photoX, photoY, photoW, photoH, photoSrcX, photoSrcY, photoSrcW, photoSrcH, height: h } = g;

  // Frame drop shadow on wall
  ctx.save();
  ctx.shadowColor = "rgba(12, 7, 4, 0.56)";
  ctx.shadowBlur = h * 0.018;
  ctx.shadowOffsetX = -h * 0.008;
  ctx.shadowOffsetY = h * 0.012;
  ctx.fillStyle = preset.frontHex;
  ctx.fillRect(fx, fy, fw, fh);
  ctx.restore();

  // Left & bottom 3D bevels
  ctx.save();
  ctx.fillStyle = preset.sideHex;
  ctx.beginPath();
  ctx.moveTo(fx - side, fy + side);
  ctx.lineTo(fx, fy);
  ctx.lineTo(fx, fy + fh);
  ctx.lineTo(fx - side, fy + fh + side);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#12100F";
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.moveTo(fx - side, fy + fh + side);
  ctx.lineTo(fx, fy + fh);
  ctx.lineTo(fx + fw, fy + fh);
  ctx.lineTo(fx + fw - side, fy + fh + side);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Front bezel & inner mat
  ctx.fillStyle = preset.frontHex;
  ctx.fillRect(fx, fy, fw, fh);
  ctx.fillStyle = mainPhotoImg ? preset.matHex : "#EDE4D7";
  ctx.fillRect(innerX, innerY, innerW, innerH);

  if (mainPhotoImg) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(innerX, innerY, innerW, innerH);
    ctx.clip();
    const sx = photoSrcW > 0 ? photoSrcX : 0;
    const sy = photoSrcH > 0 ? photoSrcY : 0;
    const sw = photoSrcW > 0 ? photoSrcW : mainPhotoImg.naturalWidth || mainPhotoImg.width;
    const sh = photoSrcH > 0 ? photoSrcH : mainPhotoImg.naturalHeight || mainPhotoImg.height;
    if (order.faceDirection === "left") {
      ctx.translate(photoX + photoW, photoY);
      ctx.scale(-1, 1);
      ctx.drawImage(mainPhotoImg, sx, sy, sw, sh, 0, 0, photoW, photoH);
    } else {
      ctx.drawImage(mainPhotoImg, sx, sy, sw, sh, photoX, photoY, photoW, photoH);
    }
    ctx.restore();
  } else {
    ctx.save();
    ctx.fillStyle = "#8B7B6E";
    ctx.font = `400 ${Math.max(13, Math.round(h * 0.024))}px "Songti SC", "STSong", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("放入原片", innerX + innerW / 2, innerY + innerH / 2);
    ctx.restore();
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.lineWidth = Math.max(0.75, h / 2200);
  ctx.strokeRect(fx + 0.5, fy + 0.5, fw - 1, fh - 1);
}

function drawOutsideFigureAndShadows(
  ctx: CanvasRenderingContext2D,
  g: SceneGeometry,
  order: ShiguangOrderState,
  cutoutImg: HTMLImageElement | null,
  skipShadows = false,
): void {
  if (order.figureSource === "none" || !cutoutImg || g.figW <= 0 || g.figH <= 0) return;

  const { figX, figY, figW, figH, footY, height: h, style } = g;
  const { contactStrength, castStrength, wallStrength, ambientTintStrength } = order.shadows;

  // Prepare figure sprite (optionally mirrored + subtle wall ambient wrap)
  const sprite = document.createElement("canvas");
  sprite.width = figW;
  sprite.height = figH;
  const sctx = sprite.getContext("2d");
  if (!sctx) {
    releaseCanvas(sprite);
    return;
  }

  try {
    sctx.save();
    if (order.placement.mirror) {
      sctx.translate(figW, 0);
      sctx.scale(-1, 1);
    }
    sctx.drawImage(cutoutImg, 0, 0, figW, figH);
    sctx.restore();

    if (ambientTintStrength > 0) {
      const [wr, wg, wb] = style.wallToneRgb;
      sctx.save();
      sctx.globalCompositeOperation = "source-atop";
      sctx.fillStyle = `rgba(${wr}, ${wg}, ${wb}, ${(ambientTintStrength / 100) * 0.55})`;
      sctx.fillRect(0, 0, figW, figH);
      sctx.restore();
    }

    const castSign = style.lightSide === "right" ? -1 : 1;

    // 1. Wall soft ambient shadow
    if (!skipShadows && wallStrength > 0) {
      ctx.save();
      ctx.globalAlpha = (wallStrength / 100) * 0.42;
      ctx.filter = `blur(${Math.max(2, h * 0.014)}px)`;
      const shadowSilhouette = document.createElement("canvas");
      shadowSilhouette.width = figW;
      shadowSilhouette.height = figH;
      const shCtx = shadowSilhouette.getContext("2d");
      if (shCtx) {
        shCtx.drawImage(sprite, 0, 0);
        shCtx.globalCompositeOperation = "source-in";
        shCtx.fillStyle = "#120A06";
        shCtx.fillRect(0, 0, figW, figH);
        ctx.drawImage(shadowSilhouette, figX + castSign * h * 0.008, figY + h * 0.005);
      }
      releaseCanvas(shadowSilhouette);
      ctx.restore();
    }
    // 2. Directional floor cast shadow
    if (!skipShadows && castStrength > 0) {
      ctx.save();
      ctx.filter = `blur(${Math.max(2, h * 0.011)}px)`;
      ctx.fillStyle = `rgba(16, 10, 6, ${(castStrength / 100) * 0.42})`;
      ctx.beginPath();
      ctx.ellipse(figX + figW * (0.5 + castSign * 0.18), footY + h * 0.005, figW * 0.52, Math.max(3, h * 0.014), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // 3. Grounded shoe-sole AO contact shadow
    if (!skipShadows && contactStrength > 0) {
      ctx.save();
      ctx.filter = `blur(${Math.max(1.2, h * 0.0045)}px)`;
      ctx.fillStyle = `rgba(10, 6, 4, ${(contactStrength / 100) * 0.72})`;
      ctx.beginPath();
      ctx.ellipse(figX + figW * 0.5, footY + h * 0.001, figW * 0.34, Math.max(2, h * 0.0065), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.drawImage(sprite, figX, figY);
  } finally {
    releaseCanvas(sprite);
  }
}

function resolveAutoInkHex(ctx: CanvasRenderingContext2D, w: number, h: number, shiftNorm: number): string {
  const sx = Math.max(0, Math.min(w - 4, Math.round((0.17 + shiftNorm) * w)));
  const sy = Math.round(h * 0.22);
  const sw = Math.max(4, Math.min(w - sx, Math.round(w * 0.14)));
  const sh = Math.max(4, Math.min(h - sy, Math.round(h * 0.42)));
  const { data } = ctx.getImageData(sx, sy, sw, sh);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 16) {
    sum += (54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2]) / 256;
    count += 1;
  }
  return (count > 0 ? sum / count : 160) > 131 ? "#201812" : "#FFF2DD";
}

const tintedLayerCache = new WeakMap<
  HTMLImageElement,
  { readonly key: string; readonly canvas: HTMLCanvasElement }
>();

function getNativeTintedLayer(
  srcImg: HTMLImageElement,
  inkHex: string,
  tint: boolean,
): HTMLImageElement | HTMLCanvasElement {
  if (!tint) return srcImg;
  const cacheKey = `${inkHex}|${srcImg.naturalWidth}x${srcImg.naturalHeight}`;
  const hit = tintedLayerCache.get(srcImg);
  if (hit && hit.key === cacheKey) return hit.canvas;

  const natW = Math.max(1, srcImg.naturalWidth || srcImg.width);
  const natH = Math.max(1, srcImg.naturalHeight || srcImg.height);
  const c = document.createElement("canvas");
  c.width = natW;
  c.height = natH;
  const q = c.getContext("2d", { willReadFrequently: true });
  if (!q) return c;
  q.imageSmoothingEnabled = true;
  q.imageSmoothingQuality = "high";
  q.drawImage(srcImg, 0, 0, natW, natH);

  if (rgbLuma(hexToRgbTuple(inkHex)) > 155) {
    const id = q.getImageData(0, 0, natW, natH);
    const d = id.data;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] >= 4) d[i] = Math.min(255, Math.round(255 * (1 - Math.pow(1 - d[i] / 255, 2.5))));
    }
    q.putImageData(id, 0, 0);
  } else {
    q.globalAlpha = 0.88;
    q.drawImage(srcImg, 0, 0, natW, natH);
    q.globalAlpha = 1;
  }

  q.globalCompositeOperation = "source-in";
  q.fillStyle = inkHex;
  q.fillRect(0, 0, natW, natH);
  tintedLayerCache.set(srcImg, { key: cacheKey, canvas: c });
  return c;
}

function drawLeftWallMount(
  ctx: CanvasRenderingContext2D,
  g: SceneGeometry,
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): MountedLayerBounds[] {
  const { width: w, height: h, style } = g;
  const shiftNorm = order.mount.shiftPct / 100;
  const verticalShiftNorm = (order.mount.verticalShiftPct ?? 0) / 100;
  const sigOffsetXNorm = (order.mount.sigOffsetXPct ?? 0) / 100;
  const sigOffsetYNorm = (order.mount.sigOffsetYPct ?? 0) / 100;
  const sigScale = (order.mount.sigScalePct ?? 100) / 100;
  const rad = (order.mount.angleDeg * Math.PI) / 180;
  const zoom = order.mount.scalePct / 100;

  const inkHex =
    order.mount.inkChoice === "preset"
      ? style.ink
      : order.mount.inkChoice === "auto"
        ? resolveAutoInkHex(ctx, w, h, shiftNorm)
        : order.mount.inkChoice;

  const ax = 0.245 * w;
  const ay = 0.42 * h;
  const isArch19 = order.wall.kind === "builtin" && style.id === "19";
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const bounds: MountedLayerBounds[] = [];

  ctx.save();
  ctx.translate(ax + shiftNorm * w, ay + verticalShiftNorm * h);
  ctx.rotate(rad);

  const paintLayer = (kind: "copy" | "signature", img: HTMLImageElement, x: number, y: number, dw: number, dh: number, tint: boolean) => {
    const lx = x - ax;
    const ly = y - ay;
    const corners = [[lx, ly], [lx + dw, ly], [lx, ly + dh], [lx + dw, ly + dh]];
    const xs = corners.map(([u, v]) => ax + shiftNorm * w + u * cos - v * sin);
    const ys = corners.map(([u, v]) => ay + verticalShiftNorm * h + u * sin + v * cos);
    bounds.push({ kind, leftNorm: Math.min(...xs) / w, rightNorm: Math.max(...xs) / w, topNorm: Math.min(...ys) / h, bottomNorm: Math.max(...ys) / h });

    const tintedSource = getNativeTintedLayer(img, inkHex, tint);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.shadowColor = "rgba(24, 14, 6, 0.20)";
    ctx.shadowBlur = h * 0.0009;
    ctx.shadowOffsetY = h * 0.0006;
    ctx.globalAlpha = kind === "signature" && !tint ? 1 : 0.96;
    ctx.drawImage(tintedSource, lx, ly, dw, dh);
    ctx.restore();
  };

  if (order.copy.kind === "stock" && assets.copyMaskImg) {
    const meta = getShiguangCopyByNo(order.copy.copyNo);
    const sc = (zoom * w) / SHIGUANG_COPY_MASTER_WIDTH;
    const dw = meta.cropW * sc;
    const dh = meta.cropH * sc;
    let x = ax + (meta.cropLeft - SHIGUANG_COPY_ANCHOR_X) * sc;
    if (isArch19) x = Math.max(0.152 * w, x);
    const y = ay + (meta.cropTop - SHIGUANG_COPY_ANCHOR_Y) * sc;
    paintLayer("copy", assets.copyMaskImg, x, y, dw, dh, true);
  } else if (order.copy.kind === "custom" && assets.copyMaskImg) {
    const cw = Math.max(1, assets.copyMaskImg.naturalWidth || assets.copyMaskImg.width);
    const ch = Math.max(1, assets.copyMaskImg.naturalHeight || assets.copyMaskImg.height);
    const sc = Math.min((0.174 * w) / cw, (0.416 * h) / ch) * zoom;
    const dw = cw * sc;
    const dh = ch * sc;
    paintLayer("copy", assets.copyMaskImg, ax - dw / 2, ay - dh / 2, dw, dh, true);
  }

  if (order.signature.kind !== "none" && assets.signatureImg) {
    const sw = Math.max(1, assets.signatureImg.naturalWidth || assets.signatureImg.width);
    const sh = Math.max(1, assets.signatureImg.naturalHeight || assets.signatureImg.height);
    const sc = Math.min((0.103 * w) / sw, (0.066 * h) / sh) * sigScale;
    const dw = sw * sc;
    const dh = sh * sc;
    const rightEnd = (isArch19 ? 0.348 : 0.362) * w;
    paintLayer("signature", assets.signatureImg, rightEnd - dw + sigOffsetXNorm * w, 0.732 * h - dh / 2 + sigOffsetYNorm * h, dw, dh, order.signature.followCopyInk);
  }

  ctx.restore();
  return bounds;
}

export function renderShiguangSceneToCanvas(
  canvas: HTMLCanvasElement,
  kind: "vertical" | "crosspage",
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
  options?: {
    showSeamGuide?: boolean;
    showGazeGuide?: boolean;
    previewBg?: ShiguangCutoutPreviewBg;
  },
): RenderSceneResult {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext("2d", { colorSpace: "srgb" });
  const geometry = computeSceneGeometry(w, h, order, assets);
  if (!ctx) return { geometry, mountedLayers: [] };

  const previewBg = options?.previewBg ?? "wall";
  const isEdgeInspectBg = previewBg === "black" || previewBg === "white";

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, w, h);

  if (isEdgeInspectBg) {
    ctx.fillStyle = previewBg === "black" ? "#141418" : "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
  } else {
    drawWallBackground(ctx, geometry, assets.wallImg);
  }

  const mountedLayers =
    kind === "crosspage" && !isEdgeInspectBg ? drawLeftWallMount(ctx, geometry, order, assets) : [];
  drawOutsideFigureAndShadows(ctx, geometry, order, assets.cutoutImg, isEdgeInspectBg);
  drawGalleryFrameAndPhoto(ctx, geometry, order, assets.mainPhotoImg);

  // Non-export viewport auxiliary guides
  if (kind === "crosspage" && options?.showSeamGuide) {
    const seamX = w / 2;
    const safeOffset = (108 / 7200) * w;
    ctx.save();
    ctx.fillStyle = "rgba(210, 56, 42, 0.22)";
    ctx.fillRect(seamX - safeOffset, 0, safeOffset * 2, h);
    ctx.strokeStyle = "#D2382A";
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(seamX - safeOffset, 0);
    ctx.lineTo(seamX - safeOffset, h);
    ctx.moveTo(seamX + safeOffset, 0);
    ctx.lineTo(seamX + safeOffset, h);
    ctx.stroke();

    const fontPx = Math.max(11, Math.round(h * 0.022));
    const label = "中缝 ±108px 禁入区";
    ctx.font = `600 ${fontPx}px sans-serif`;
    const pillW = ctx.measureText(label).width + fontPx * 1.4;
    const pillH = Math.round(fontPx * 1.75);
    const pillY = Math.round(h * 0.022);
    ctx.setLineDash([]);
    ctx.fillStyle = "#D2382A";
    ctx.beginPath();
    ctx.roundRect(seamX - pillW / 2, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, seamX, pillY + pillH / 2);
    ctx.restore();
  }

  if (options?.showGazeGuide && order.eyesIn) {
    const ptIn = mapMainPhotoPointToCanvas(order, assets, geometry, order.eyesIn);
    const inX = ptIn.x;
    const inY = ptIn.y;
    const r = Math.max(5, h * 0.011);

    ctx.save();
    if (order.eyesOut && geometry.figW > 0 && geometry.figH > 0) {
      const uOut = order.placement.mirror ? 1 - order.eyesOut.u : order.eyesOut.u;
      const outX = geometry.figX + uOut * geometry.figW;
      const outY = geometry.figY + order.eyesOut.v * geometry.figH;
      ctx.strokeStyle = "rgba(255, 234, 173, 0.92)";
      ctx.lineWidth = Math.max(2, h * 0.003);
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(outX, outY);
      ctx.lineTo(inX, inY);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = "#BBFFF9";
      ctx.strokeStyle = "#261F1B";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(outX, outY, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.setLineDash([]);
    ctx.fillStyle = "#FFE19C";
    ctx.strokeStyle = "#261F1B";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(inX, inY, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  return { geometry, mountedLayers };
}

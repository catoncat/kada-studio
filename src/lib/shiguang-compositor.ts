import {
  getShiguangFrameById,
  type ShiguangCutoutPreviewBg,
  type ShiguangFaceDirection,
  type ShiguangFrameShape,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import {
  computeCopyGizmoGeometry,
  drawCopyGizmoOverlay,
  type CopyGizmoRenderState,
} from "@/lib/shiguang-copy-gizmo";
import {
  buildWallMountTransformParams,
  computeUnwarpedCopyRect,
  computeUnwarpedSignatureRect,
  computeWarpedRectBounds,
  drawWarpedWallLayer,
  layerPixelSize,
  type ShiguangLayerImage,
} from "@/lib/shiguang-wall-warp";
import { releaseCanvas } from "@/lib/image-memory";
import {
  drawBlurredWallSilhouette,
  drawGroundedFloorShadows,
  getCutoutFootMetrics,
} from "@/lib/shiguang-foot-metrics";
import {
  applyWallToneToCanvas,
  resolveEffectiveFrameColors,
  resolveEffectiveWallToneRgb,
} from "@/lib/shiguang-tone";
import {
  computeSceneGeometry,
  hexToRgbTuple,
  mapMainPhotoPointToCanvas,
  rgbLuma,
  type FrameSlotGeometry,
  type MountedLayerBounds,
  type RenderSceneResult,
  type ResolvedShiguangAssets,
  type SceneGeometry,
  type ShiguangAssetLoadStatus,
} from "@/lib/shiguang-geometry";

export {
  computeCrossPageMountedBounds,
  computeGazeVectorSummary,
  computeSceneGeometry,
  mapCanvasPointToMainPhoto,
  mapHorizonY,
  mapMainPhotoPointToCanvas,
  runShiguangPreflight,
  type FrameSlotGeometry,
  type MountedLayerBounds,
  type PreflightCheckItem,
  type RenderSceneResult,
  type ResolvedShiguangAssets,
  type SceneGeometry,
} from "@/lib/shiguang-geometry";

function drawWallBackground(
  ctx: CanvasRenderingContext2D,
  g: SceneGeometry,
  order: ShiguangOrderState,
  wallImg: HTMLImageElement | null,
): void {
  const { width: w, height: h, fromHorizon, toHorizon, style } = g;
  ctx.fillStyle = "#ECE2D4";
  ctx.fillRect(0, 0, w, h);
  if (wallImg) {
    const iw = wallImg.naturalWidth || wallImg.width;
    const ih = wallImg.naturalHeight || wallImg.height;
    if (iw && ih) {
      const sw = Math.min(ih * 2, iw);
      const sh = sw / 2;
      const srcX = (iw - sw) / 2 + (g.isCrossPage ? 0 : 0.55 * sw);
      const srcW = g.isCrossPage ? sw : 0.4 * sw;
      const srcY = ih - sh;
      const cutY = Math.round(h * toHorizon);

      ctx.drawImage(wallImg, srcX, srcY, srcW, sh * fromHorizon, 0, 0, w, cutY);
      ctx.drawImage(wallImg, srcX, srcY + sh * fromHorizon, srcW, sh * (1 - fromHorizon), 0, cutY, w, h - cutY);
    }
  }
  applyWallToneToCanvas(ctx, w, h, style.wallToneRgb, order.wallTone);
}

function traceFrameShapePath(
  ctx: CanvasRenderingContext2D,
  shape: ShiguangFrameShape,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.beginPath();
  if (shape === "circle") {
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }
  if (shape === "arch") {
    const r = Math.min(w / 2, h * 0.48);
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + r);
    ctx.arc(x + w / 2, y + r, r, Math.PI, 0, false);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    return;
  }
  ctx.rect(x, y, w, h);
}

function drawSingleGalleryFrame(
  ctx: CanvasRenderingContext2D,
  slot: FrameSlotGeometry,
  canvasH: number,
  frameColors: { readonly frontHex: string; readonly sideHex: string; readonly matHex: string },
  photoImg: HTMLImageElement | null | undefined,
  faceDirection: ShiguangFaceDirection,
  placeholderLabel: string,
  photoStatus?: ShiguangAssetLoadStatus,
): void {
  const {
    shape,
    fx,
    fy,
    fw,
    fh,
    side,
    innerX,
    innerY,
    innerW,
    innerH,
    photoX,
    photoY,
    photoW,
    photoH,
    photoSrcX,
    photoSrcY,
    photoSrcW,
    photoSrcH,
  } = slot;

  // Frame drop shadow on wall
  ctx.save();
  ctx.shadowColor = "rgba(12, 7, 4, 0.56)";
  ctx.shadowBlur = canvasH * 0.018;
  ctx.shadowOffsetX = -canvasH * 0.008;
  ctx.shadowOffsetY = canvasH * 0.012;
  ctx.fillStyle = frameColors.frontHex;
  traceFrameShapePath(ctx, shape, fx, fy, fw, fh);
  ctx.fill();
  ctx.restore();

  // Left & bottom 3D bevels
  ctx.save();
  if (shape === "rect") {
    ctx.fillStyle = frameColors.sideHex;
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
  } else {
    ctx.fillStyle = frameColors.sideHex;
    traceFrameShapePath(ctx, shape, fx - side * 0.85, fy + side * 0.85, fw, fh);
    ctx.fill();
  }
  ctx.restore();

  // Front bezel & inner mat
  ctx.save();
  ctx.fillStyle = frameColors.frontHex;
  traceFrameShapePath(ctx, shape, fx, fy, fw, fh);
  ctx.fill();
  ctx.fillStyle = photoImg ? frameColors.matHex : "#EDE4D7";
  traceFrameShapePath(ctx, shape, innerX, innerY, innerW, innerH);
  ctx.fill();
  ctx.restore();

  if (photoImg) {
    ctx.save();
    traceFrameShapePath(ctx, shape, innerX, innerY, innerW, innerH);
    ctx.clip();
    const sx = photoSrcW > 0 ? photoSrcX : 0;
    const sy = photoSrcH > 0 ? photoSrcY : 0;
    const sw = photoSrcW > 0 ? photoSrcW : photoImg.naturalWidth || photoImg.width;
    const sh = photoSrcH > 0 ? photoSrcH : photoImg.naturalHeight || photoImg.height;
    if (faceDirection === "left") {
      ctx.translate(photoX + photoW, photoY);
      ctx.scale(-1, 1);
      ctx.drawImage(photoImg, sx, sy, sw, sh, 0, 0, photoW, photoH);
    } else {
      ctx.drawImage(photoImg, sx, sy, sw, sh, photoX, photoY, photoW, photoH);
    }
    ctx.restore();
  } else {
    const isError = photoStatus === "error";
    const isLoading = photoStatus === "loading";
    const label = isError
      ? "照片无法显示，请更换"
      : isLoading
        ? "正在读取照片..."
        : placeholderLabel;
    ctx.save();
    ctx.fillStyle = isError ? "#9C4338" : "#8B7B6E";
    ctx.font = `400 ${Math.max(13, Math.round(canvasH * (isError ? 0.018 : 0.022)))}px "Songti SC", "STSong", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, innerX + innerW / 2, innerY + innerH / 2);
    ctx.restore();
  }

  ctx.save();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.lineWidth = Math.max(0.75, canvasH / 2200);
  traceFrameShapePath(ctx, shape, fx + 0.5, fy + 0.5, fw - 1, fh - 1);
  ctx.stroke();
  ctx.restore();
}

function drawGalleryFrameAndPhoto(
  ctx: CanvasRenderingContext2D,
  g: SceneGeometry,
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): void {
  const preset = getShiguangFrameById(order.framePresetId);
  const frameColors = resolveEffectiveFrameColors(preset, order.frameTone);
  const isDual = g.frames.length > 1;
  for (const slot of g.frames) {
    if (slot.slot === "primary") {
      drawSingleGalleryFrame(
        ctx,
        slot,
        g.height,
        frameColors,
        assets.mainPhotoImg,
        order.faceDirection,
        isDual ? "左框照片" : "放入原片",
        assets.mainPhotoStatus,
      );
    } else {
      drawSingleGalleryFrame(
        ctx,
        slot,
        g.height,
        frameColors,
        assets.secondaryPhotoImg,
        order.secondaryFaceDirection ?? "right",
        "右框照片",
        assets.secondaryPhotoStatus,
      );
    }
  }
}

function drawOutsideFigureAndShadows(
  ctx: CanvasRenderingContext2D,
  g: SceneGeometry,
  order: ShiguangOrderState,
  cutoutImg: HTMLImageElement | null,
  skipShadows = false,
): void {
  if (order.figureSource === "none" || !cutoutImg || g.figW <= 0 || g.figH <= 0) return;

  const { figX, figY, figW, figH, height: h, style } = g;
  const { contactStrength, castStrength, wallStrength, ambientTintStrength } = order.shadows;
  const footMetrics = getCutoutFootMetrics(cutoutImg);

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
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = "high";
    sctx.save();
    if (order.placement.mirror) {
      sctx.translate(figW, 0);
      sctx.scale(-1, 1);
    }
    sctx.drawImage(cutoutImg, 0, 0, figW, figH);
    sctx.restore();

    if (ambientTintStrength > 0) {
      const [wr, wg, wb] = resolveEffectiveWallToneRgb(style.wallToneRgb, order.wallTone);
      sctx.save();
      sctx.globalCompositeOperation = "source-atop";
      sctx.fillStyle = `rgba(${wr}, ${wg}, ${wb}, ${(ambientTintStrength / 100) * 0.55})`;
      sctx.fillRect(0, 0, figW, figH);
      sctx.restore();
    }

    const castSign = style.lightSide === "right" ? -1 : 1;

    if (!skipShadows && wallStrength > 0) {
      drawBlurredWallSilhouette(
        ctx,
        sprite,
        figX,
        figY,
        figW,
        figH,
        castSign * h * 0.008,
        h * 0.005,
        (wallStrength / 100) * 0.38,
        h,
      );
    }

    if (!skipShadows && (castStrength > 0 || contactStrength > 0)) {
      drawGroundedFloorShadows(ctx, {
        footMetrics,
        figX,
        figY,
        figW,
        figH,
        canvasHeight: h,
        castSign,
        mirror: order.placement.mirror,
        contactStrength,
        castStrength,
      });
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
  ShiguangLayerImage,
  { readonly key: string; readonly canvas: HTMLCanvasElement }
>();

function getNativeTintedLayer(
  srcImg: ShiguangLayerImage,
  inkHex: string,
  tint: boolean,
): ShiguangLayerImage {
  if (!tint) return srcImg;
  const { w: natW, h: natH } = layerPixelSize(srcImg);
  const cacheKey = `${inkHex}|${natW}x${natH}`;
  const hit = tintedLayerCache.get(srcImg);
  if (hit && hit.key === cacheKey) return hit.canvas;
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
  const inkHex =
    order.mount.inkChoice === "preset"
      ? style.ink
      : order.mount.inkChoice === "auto"
        ? resolveAutoInkHex(ctx, w, h, shiftNorm)
        : order.mount.inkChoice;

  const p = buildWallMountTransformParams(w, h, order);
  const bounds: MountedLayerBounds[] = [];
  const shadowBlur = h * 0.0009;
  const shadowOffsetY = h * 0.0006;

  const copyRect = computeUnwarpedCopyRect(w, h, order, assets.copyMaskImg);
  if (copyRect && assets.copyMaskImg) {
    const b = computeWarpedRectBounds(copyRect, p);
    bounds.push({
      kind: "copy",
      leftNorm: b.leftNorm,
      rightNorm: b.rightNorm,
      topNorm: b.topNorm,
      bottomNorm: b.bottomNorm,
    });
    const tintedCopy = getNativeTintedLayer(assets.copyMaskImg, inkHex, true);
    drawWarpedWallLayer(ctx, tintedCopy, copyRect, p, {
      alpha: 0.96,
      shadowBlur,
      shadowOffsetY,
    });
  }

  const sigRect = computeUnwarpedSignatureRect(w, h, order, assets.signatureImg);
  if (sigRect && assets.signatureImg) {
    const b = computeWarpedRectBounds(sigRect, p);
    bounds.push({
      kind: "signature",
      leftNorm: b.leftNorm,
      rightNorm: b.rightNorm,
      topNorm: b.topNorm,
      bottomNorm: b.bottomNorm,
    });
    const sigFollowCopy = order.signature.kind === "none" ? true : order.signature.followCopyInk;
    const sigCustomInk = order.signature.kind === "none" ? undefined : order.signature.inkHex;
    const sigTintHex = sigFollowCopy ? inkHex : sigCustomInk;
    const tintSig = Boolean(sigTintHex);
    const tintedSig = getNativeTintedLayer(assets.signatureImg, sigTintHex || inkHex, tintSig);
    drawWarpedWallLayer(ctx, tintedSig, sigRect, p, {
      alpha: tintSig ? 0.96 : 1,
      shadowBlur,
      shadowOffsetY,
    });
  }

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
    copyGizmo?: CopyGizmoRenderState;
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
    drawWallBackground(ctx, geometry, order, assets.wallImg);
  }

  const mountedLayers =
    kind === "crosspage" && !isEdgeInspectBg ? drawLeftWallMount(ctx, geometry, order, assets) : [];
  drawGalleryFrameAndPhoto(ctx, geometry, order, assets);
  drawOutsideFigureAndShadows(ctx, geometry, order, assets.cutoutImg, isEdgeInspectBg);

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

  if (kind === "crosspage" && !isEdgeInspectBg && options?.copyGizmo?.visible) {
    const gizmo = computeCopyGizmoGeometry(w, h, order, assets.copyMaskImg);
    if (gizmo) {
      drawCopyGizmoOverlay(ctx, gizmo, order, options.copyGizmo);
    }
  }

  return { geometry, mountedLayers };
}

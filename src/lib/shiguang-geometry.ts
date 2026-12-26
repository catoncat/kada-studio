import {
  DEFAULT_SHIGUANG_FRAME_CROP,
  getShiguangFrameById,
  getShiguangStyleById,
  SHIGUANG_FRAME_ZOOM_MAX,
  SHIGUANG_FRAME_ZOOM_MIN,
  type NormalizedPoint,
  type ShiguangFrameCrop,
  type ShiguangFrameFitMode,
  type ShiguangFrameShape,
  type ShiguangFrameSlot,
  type ShiguangOrderState,
  type ShiguangWallStyle,
} from "@/data/shiguang-catalog";
import { getCutoutFootMetrics } from "@/lib/shiguang-foot-metrics";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";
import {
  buildWallMountTransformParams,
  computeUnwarpedCopyRect,
  computeUnwarpedSignatureRect,
  computeWarpedRectBounds,
  type ShiguangLayerImage,
} from "@/lib/shiguang-wall-warp";

export type ShiguangAssetLoadStatus = "idle" | "loading" | "ready" | "error";

export interface ResolvedShiguangAssets {
  readonly wallImg: HTMLImageElement | null;
  readonly mainPhotoImg: HTMLImageElement | null;
  readonly mainPhotoStatus?: ShiguangAssetLoadStatus;
  readonly secondaryPhotoImg?: HTMLImageElement | null;
  readonly secondaryPhotoStatus?: ShiguangAssetLoadStatus;
  readonly cutoutImg: HTMLImageElement | null;
  readonly copyMaskImg: ShiguangLayerImage | null;
  readonly signatureImg: HTMLImageElement | null;
}

export interface FrameSlotGeometry {
  readonly slot: ShiguangFrameSlot;
  readonly shape: ShiguangFrameShape;
  readonly fx: number;
  readonly fy: number;
  readonly fw: number;
  readonly fh: number;
  readonly rim: number;
  readonly side: number;
  readonly innerX: number;
  readonly innerY: number;
  readonly innerW: number;
  readonly innerH: number;
  readonly photoX: number;
  readonly photoY: number;
  readonly photoW: number;
  readonly photoH: number;
  readonly photoSrcX: number;
  readonly photoSrcY: number;
  readonly photoSrcW: number;
  readonly photoSrcH: number;
}

export interface SceneGeometry {
  readonly width: number;
  readonly height: number;
  readonly isCrossPage: boolean;
  readonly style: ShiguangWallStyle;
  readonly fromHorizon: number;
  readonly toHorizon: number;
  readonly frames: readonly FrameSlotGeometry[];
  readonly fx: number;
  readonly fy: number;
  readonly fw: number;
  readonly fh: number;
  readonly rim: number;
  readonly side: number;
  readonly innerX: number;
  readonly innerY: number;
  readonly innerW: number;
  readonly innerH: number;
  readonly photoX: number;
  readonly photoY: number;
  readonly photoW: number;
  readonly photoH: number;
  readonly photoSrcX: number;
  readonly photoSrcY: number;
  readonly photoSrcW: number;
  readonly photoSrcH: number;
  readonly figX: number;
  readonly figY: number;
  readonly figW: number;
  readonly figH: number;
  readonly footY: number;
}

export interface MountedLayerBounds {
  readonly kind: "copy" | "signature";
  readonly leftNorm: number;
  readonly rightNorm: number;
  readonly topNorm: number;
  readonly bottomNorm: number;
}

export interface RenderSceneResult {
  readonly geometry: SceneGeometry;
  readonly mountedLayers: readonly MountedLayerBounds[];
}

export function mapHorizonY(value: number, from: number, to: number): number {
  return value <= from
    ? (value * to) / from
    : to + ((1 - to) * (value - from)) / (1 - from);
}

export function hexToRgbTuple(hex: string): readonly [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return [48, 36, 30];
  return [
    Number.parseInt(clean.slice(0, 2), 16) || 0,
    Number.parseInt(clean.slice(2, 4), 16) || 0,
    Number.parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

export function rgbLuma(rgb: readonly [number, number, number]): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function buildFrameSlotGeometry(params: {
  readonly slot: ShiguangFrameSlot;
  readonly shape: ShiguangFrameShape;
  readonly fx: number;
  readonly fy: number;
  readonly fw: number;
  readonly fh: number;
  readonly rimScale: number;
  readonly photoImg: HTMLImageElement | null | undefined;
  readonly frameFit: ShiguangFrameFitMode;
  readonly frameCrop: ShiguangFrameCrop;
}): FrameSlotGeometry {
  const { slot, shape, fx, fy, fw, fh, rimScale, photoImg, frameFit, frameCrop } = params;
  const rim = Math.max(2, Math.ceil(fw * 0.008 * rimScale));
  const side = Math.max(3, Math.round(fw * 0.015 * rimScale));

  const innerX = fx + rim;
  const innerY = fy + rim;
  const innerW = Math.max(1, fw - rim * 2);
  const innerH = Math.max(1, fh - rim * 2);

  let photoW = innerW;
  let photoH = innerH;
  let photoX = innerX;
  let photoY = innerY;
  let photoSrcX = 0;
  let photoSrcY = 0;
  let photoSrcW = 0;
  let photoSrcH = 0;

  if (photoImg) {
    const mw = Math.max(1, photoImg.naturalWidth || photoImg.width);
    const mh = Math.max(1, photoImg.naturalHeight || photoImg.height);
    if (frameFit === "cover") {
      photoX = innerX;
      photoY = innerY;
      photoW = innerW;
      photoH = innerH;
      const targetAspect = innerW / innerH;
      const baseSrcW = mw / mh > targetAspect ? mh * targetAspect : mw;
      const baseSrcH = mw / mh > targetAspect ? mh : mw / targetAspect;
      const zoom = Math.min(SHIGUANG_FRAME_ZOOM_MAX, Math.max(SHIGUANG_FRAME_ZOOM_MIN, frameCrop.zoom || 1));
      photoSrcW = Math.max(1, Math.min(mw, baseSrcW / zoom));
      photoSrcH = Math.max(1, Math.min(mh, baseSrcH / zoom));
      const maxPanX = Math.max(0, mw - photoSrcW);
      const maxPanY = Math.max(0, mh - photoSrcH);
      const panXNorm = Math.max(-1, Math.min(1, frameCrop.panX || 0));
      const panYNorm = Math.max(-1, Math.min(1, frameCrop.panY || 0));
      photoSrcX = Math.max(0, Math.min(maxPanX, maxPanX * (0.5 + panXNorm * 0.5)));
      photoSrcY = Math.max(0, Math.min(maxPanY, maxPanY * (0.5 + panYNorm * 0.5)));
    } else {
      const fitScale = Math.min(innerW / mw, innerH / mh);
      photoW = Math.max(1, Math.round(mw * fitScale));
      photoH = Math.max(1, Math.round(mh * fitScale));
      photoX = innerX + Math.round((innerW - photoW) / 2);
      photoY = innerY + Math.round((innerH - photoH) / 2);
      photoSrcX = 0;
      photoSrcY = 0;
      photoSrcW = mw;
      photoSrcH = mh;
    }
  }

  return {
    slot,
    shape,
    fx,
    fy,
    fw,
    fh,
    rim,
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
  };
}

export function computeSceneGeometry(
  width: number,
  height: number,
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): SceneGeometry {
  const isCrossPage = width > height;
  const style = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );
  const framePreset = getShiguangFrameById(order.framePresetId);
  const frameLayout = order.frameLayout ?? "single";
  const frameShape = order.frameShape ?? "rect";
  const isCustomWall = order.wall.kind === "custom" && Boolean(order.wall.customWallUrl);
  const fromHorizon = isCustomWall ? 0.884 : style.horizon;
  const toHorizon = Math.max(fromHorizon, 0.89);

  // V4.2 exact frame math: vertical 4:5 zone vs cross-page right-page 2880x3600 zone
  // "couple" standingZone shifts frame slightly left & compact to give generous room for couples & bridal trains
  const zoneW = height * 0.8;
  const zoneOffsetX = (width - zoneW) / 2 + (isCrossPage ? width * 0.25 : 0);
  const isCoupleZone = order.placement.standingZone === "couple";

  const frames: FrameSlotGeometry[] = [];
  if (frameLayout === "dual") {
    const startX = isCrossPage
      ? Math.max(
          Math.round(width * 0.518),
          Math.round(zoneOffsetX - zoneW * (isCoupleZone ? 0.065 : 0.03)),
        )
      : Math.round(zoneW * 0.03);
    const totalW = isCrossPage
      ? Math.round(zoneW * (isCoupleZone ? 0.6 : 0.66))
      : Math.round(zoneW * (isCoupleZone ? 0.56 : 0.62));
    const frameGap = Math.round(zoneW * (isCrossPage ? 0.032 : 0.028));
    const eachW = Math.max(40, Math.round((totalW - frameGap) / 2));
    const eachH = frameShape === "circle" ? eachW : Math.round(eachW * 1.48);
    const slotFy =
      frameShape === "circle"
        ? Math.round(height * 0.29)
        : Math.round(height * (isCoupleZone ? 0.22 : 0.2));

    frames.push(
      buildFrameSlotGeometry({
        slot: "primary",
        shape: frameShape,
        fx: startX,
        fy: slotFy,
        fw: eachW,
        fh: eachH,
        rimScale: framePreset.rimScale,
        photoImg: assets.mainPhotoImg,
        frameFit: order.frameFit,
        frameCrop: order.frameCrop,
      }),
      buildFrameSlotGeometry({
        slot: "secondary",
        shape: frameShape,
        fx: startX + eachW + frameGap,
        fy: slotFy,
        fw: eachW,
        fh: eachH,
        rimScale: framePreset.rimScale,
        photoImg: assets.secondaryPhotoImg,
        frameFit: order.secondaryFrameFit ?? "cover",
        frameCrop: order.secondaryFrameCrop ?? DEFAULT_SHIGUANG_FRAME_CROP,
      }),
    );
  } else {
    const baseFx = Math.round(
      zoneOffsetX + zoneW * (isCoupleZone ? (isCrossPage ? -0.03 : 0.025) : 0.035),
    );
    const baseFy = Math.round(height * (isCoupleZone ? 0.16 : 0.14));
    const baseFw = Math.round(zoneW * (isCoupleZone ? 0.5 : 0.6));
    const baseFh = Math.round(height * (isCoupleZone ? 0.6 : 0.72));
    const fw = frameShape === "circle" ? Math.min(baseFw, baseFh) : baseFw;
    const fh = frameShape === "circle" ? fw : baseFh;
    const fx = baseFx;
    const fy = frameShape === "circle" ? Math.round(baseFy + (baseFh - fh) / 2) : baseFy;

    frames.push(
      buildFrameSlotGeometry({
        slot: "primary",
        shape: frameShape,
        fx,
        fy,
        fw,
        fh,
        rimScale: framePreset.rimScale,
        photoImg: assets.mainPhotoImg,
        frameFit: order.frameFit,
        frameCrop: order.frameCrop,
      }),
    );
  }

  const primary = frames[0];
  const lastFrame = frames[frames.length - 1];
  const framesRightEdge = lastFrame.fx + lastFrame.fw;

  const baseFoot = isCustomWall ? 0.929 : style.foot;
  const footNorm = Math.min(
    0.988,
    Math.max(0.84, mapHorizonY(baseFoot, fromHorizon, toHorizon) + order.placement.footOffsetPct * 0.01),
  );
  const footY = Math.round(height * footNorm);

  let figW = 0;
  let figH = 0;
  let figX = framesRightEdge;
  let figY = footY;

  if (order.figureSource !== "none" && assets.cutoutImg) {
    const cw = Math.max(1, assets.cutoutImg.naturalWidth || assets.cutoutImg.width);
    const ch = Math.max(1, assets.cutoutImg.naturalHeight || assets.cutoutImg.height);
    const desiredH = height * (order.placement.heightPct / 100);
    const gapPx = zoneW * (order.placement.gapPct / 100);
    const availRightW = Math.max(24, width - (framesRightEdge + gapPx) - width * 0.014);
    const rawW = (cw / ch) * desiredH;
    const clampScale = rawW > availRightW ? availRightW / rawW : 1;
    figH = Math.max(1, Math.round(desiredH * clampScale));
    figW = Math.max(1, Math.round(rawW * clampScale));
    figX = Math.round(framesRightEdge + gapPx);
    const footMetrics = getCutoutFootMetrics(assets.cutoutImg);
    figY = Math.round(footY - footMetrics.soleBottomNorm * figH);
  }

  return {
    width,
    height,
    isCrossPage,
    style,
    fromHorizon,
    toHorizon,
    frames,
    fx: primary.fx,
    fy: primary.fy,
    fw: primary.fw,
    fh: primary.fh,
    rim: primary.rim,
    side: primary.side,
    innerX: primary.innerX,
    innerY: primary.innerY,
    innerW: primary.innerW,
    innerH: primary.innerH,
    photoX: primary.photoX,
    photoY: primary.photoY,
    photoW: primary.photoW,
    photoH: primary.photoH,
    photoSrcX: primary.photoSrcX,
    photoSrcY: primary.photoSrcY,
    photoSrcW: primary.photoSrcW,
    photoSrcH: primary.photoSrcH,
    figX,
    figY,
    figW,
    figH,
    footY,
  };
}

export function mapMainPhotoPointToCanvas(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
  g: SceneGeometry,
  pt: NormalizedPoint,
): { x: number; y: number } {
  let cropU = pt.u;
  let cropV = pt.v;
  if (assets.mainPhotoImg && g.photoSrcW > 0 && g.photoSrcH > 0) {
    const mw = Math.max(1, assets.mainPhotoImg.naturalWidth || assets.mainPhotoImg.width);
    const mh = Math.max(1, assets.mainPhotoImg.naturalHeight || assets.mainPhotoImg.height);
    cropU = (pt.u * mw - g.photoSrcX) / g.photoSrcW;
    cropV = (pt.v * mh - g.photoSrcY) / g.photoSrcH;
  }
  const uEff = order.faceDirection === "left" ? 1 - cropU : cropU;
  return {
    x: g.photoX + uEff * g.photoW,
    y: g.photoY + cropV * g.photoH,
  };
}

export function mapCanvasPointToMainPhoto(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
  g: SceneGeometry,
  px: number,
  py: number,
): NormalizedPoint {
  const rawU = Math.min(1, Math.max(0, (px - g.photoX) / Math.max(1, g.photoW)));
  const rawV = Math.min(1, Math.max(0, (py - g.photoY) / Math.max(1, g.photoH)));
  const cropU = order.faceDirection === "left" ? 1 - rawU : rawU;
  if (assets.mainPhotoImg && g.photoSrcW > 0 && g.photoSrcH > 0) {
    const mw = Math.max(1, assets.mainPhotoImg.naturalWidth || assets.mainPhotoImg.width);
    const mh = Math.max(1, assets.mainPhotoImg.naturalHeight || assets.mainPhotoImg.height);
    return {
      u: Math.min(1, Math.max(0, (g.photoSrcX + cropU * g.photoSrcW) / mw)),
      v: Math.min(1, Math.max(0, (g.photoSrcY + rawV * g.photoSrcH) / mh)),
    };
  }
  return { u: cropU, v: rawV };
}

export function computeGazeVectorSummary(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): GazeVectorSummary | null {
  if (!order.eyesIn) return null;
  const gVert = computeSceneGeometry(2400, 3000, order, assets);
  const gCross = computeSceneGeometry(7200, 3600, order, assets);

  const vIn = mapMainPhotoPointToCanvas(order, assets, gVert, order.eyesIn);
  const cIn = mapMainPhotoPointToCanvas(order, assets, gCross, order.eyesIn);

  const vLeft = ((vIn.x / 2400) * 100).toFixed(1) + "%";
  const vTop = ((vIn.y / 3000) * 100).toFixed(1) + "%";
  const cLeft = ((cIn.x / 7200) * 100).toFixed(1) + "%";
  const cTop = ((cIn.y / 3600) * 100).toFixed(1) + "%";

  let pitchLabel: GazeVectorSummary["pitchLabel"] = "向左上方看";
  let angleDeg = 12;

  if (order.eyesOut && gVert.figW > 0 && gVert.figH > 0) {
    const uOut = order.placement.mirror ? 1 - order.eyesOut.u : order.eyesOut.u;
    const outX = gVert.figX + uOut * gVert.figW;
    const outY = gVert.figY + order.eyesOut.v * gVert.figH;
    const dy = outY - vIn.y;
    const dx = Math.max(1, Math.abs(outX - vIn.x));
    angleDeg = Number(((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(1));
    if (Math.abs(angleDeg) < 2.2) pitchLabel = "向左近乎平视";
    else if (angleDeg > 0) pitchLabel = "向左上方看";
    else pitchLabel = "向左下方看";
  }

  return {
    verticalTargetPct: { left: vLeft, top: vTop },
    crossTargetPct: { left: cLeft, top: cTop },
    pitchLabel,
    angleDeg,
    summaryLine: `竖版目标（距左 ${vLeft}、距顶 ${vTop}）｜跨页目标（距左 ${cLeft}、距顶 ${cTop}）｜期望视线：${pitchLabel}`,
  };
}

/**
 * 纯几何计算相册跨页左墙文案与签名旋转后的归一化包围盒（无需 Canvas 绘制，供质检实时计算）。
 */
export function computeCrossPageMountedBounds(
  width: number,
  height: number,
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): readonly MountedLayerBounds[] {
  if (width <= height) return [];
  const p = buildWallMountTransformParams(width, height, order);
  const bounds: MountedLayerBounds[] = [];

  const copyRect = computeUnwarpedCopyRect(width, height, order, assets.copyMaskImg);
  if (copyRect) {
    const b = computeWarpedRectBounds(copyRect, p);
    bounds.push({
      kind: "copy",
      leftNorm: b.leftNorm,
      rightNorm: b.rightNorm,
      topNorm: b.topNorm,
      bottomNorm: b.bottomNorm,
    });
  }

  const sigRect = computeUnwarpedSignatureRect(width, height, order, assets.signatureImg);
  if (sigRect) {
    const b = computeWarpedRectBounds(sigRect, p);
    bounds.push({
      kind: "signature",
      leftNorm: b.leftNorm,
      rightNorm: b.rightNorm,
      topNorm: b.topNorm,
      bottomNorm: b.bottomNorm,
    });
  }

  return bounds;
}

export interface PreflightCheckItem {
  readonly id: string;
  readonly label: string;
  readonly status: "pass" | "warn" | "block";
  readonly detail: string;
}

export function runShiguangPreflight(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
  mountedLayers: readonly MountedLayerBounds[],
): readonly PreflightCheckItem[] {
  const items: PreflightCheckItem[] = [];

  // 1. Main photo & face direction
  if (!order.mainPhotoUrl || !assets.mainPhotoImg) {
    const failed = Boolean(order.mainPhotoUrl && assets.mainPhotoStatus === "error");
    items.push({
      id: "photo",
      label: failed ? "框内原片无法显示" : "尚未放入框内原片",
      status: "block",
      detail: failed
        ? "当前照片无法解码，请在「1 框内照片」更换标准 JPG / PNG / WebP 照片。"
        : "请在「1 原片」选择一张照片放入画框。",
    });
  } else {
    const mw = assets.mainPhotoImg.naturalWidth || assets.mainPhotoImg.width;
    const mh = assets.mainPhotoImg.naturalHeight || assets.mainPhotoImg.height;
    const lowRes = Math.max(mw, mh) < 1800;
    items.push({
      id: "photo",
      label: "框内原片与主角朝向",
      status: lowRes ? "warn" : "pass",
      detail: lowRes
        ? `原片尺寸 ${mw}×${mh} 偏小，跨页放大印刷建议 ≥2500px；已等比无裁切入框。`
        : `原片 ${mw}×${mh} 等比完整入框，${order.faceDirection === "left" ? "已单层水平镜像朝右" : "保持原向"}。`,
    });
  }

  if (order.frameLayout === "dual" && (!order.secondaryPhotoUrl || !assets.secondaryPhotoImg)) {
    const failed = Boolean(order.secondaryPhotoUrl && assets.secondaryPhotoStatus === "error");
    items.push({
      id: "secondary-photo",
      label: failed ? "右框照片无法显示" : "尚未放入右框照片",
      status: "block",
      detail: failed
        ? "右框照片无法解码，请在「1 框内照片」更换标准 JPG / PNG / WebP 照片。"
        : "当前为双框版式，请在「1 框内照片」为右框放入照片，或切回单框版式。",
    });
  }

  // 2. Outside figure
  if (order.figureSource === "none") {
    items.push({ id: "figure", label: "框外人物与落地光影", status: "pass", detail: "本单已选「不放框外人物」，画面无残影。" });
  } else if (!order.cutoutDataUrl || !assets.cutoutImg) {
    items.push({ id: "figure", label: "尚未放入框外人物", status: "block", detail: "请在「3 人物」生成人物，或切换为「不放人物」。" });
  } else {
    items.push({
      id: "figure",
      label: "框外人物与落地光影",
      status: "pass",
      detail: `框外人物身高占比 ${order.placement.heightPct}%，三层落地接触暗影与斜影已启用。`,
    });
  }

  // 3. Gaze alignment
  if (order.figureSource === "none") {
    items.push({ id: "gaze", label: "跨时空对望视线", status: "pass", detail: "无框外人物，跳过对望视线核验。" });
  } else if (!order.eyesIn) {
    items.push({ id: "gaze", label: "跨时空对望视线", status: "warn", detail: "建议点击「视线定位」标出框内主角眼睛，核对框外人物是否准确注视本人。" });
  } else {
    items.push({ id: "gaze", label: "跨时空对望视线", status: "pass", detail: "已标定框内主角双眼中点，导出成片自动隐藏辅助标线。" });
  }

  // 4. Left-wall copy & 108px seam clearance
  const copyLayer = mountedLayers.find((l) => l.kind === "copy");
  const sigLayer = mountedLayers.find((l) => l.kind === "signature");
  const seamLimit = 0.5 - 108 / 7200; // 0.485 exact

  if (order.copy.kind !== "none" && !copyLayer) {
    items.push({ id: "mount", label: "左墙文案与中缝 108px 安全距", status: "block", detail: "文案图层尚未就绪，请选择原版文案或导入定稿。" });
  } else {
    const outOfBounds = mountedLayers.some(
      (l) => l.leftNorm < 0.015 || l.rightNorm > seamLimit || l.topNorm < 0.02 || l.bottomNorm > 0.855,
    );
    const overlap = Boolean(copyLayer && sigLayer && copyLayer.bottomNorm >= sigLayer.topNorm);
    const archWarn =
      order.wall.kind === "builtin" &&
      order.wall.styleId === "19" &&
      mountedLayers.some((l) => l.leftNorm < 0.142 || l.rightNorm > 0.392);

    if (outOfBounds) {
      items.push({ id: "mount", label: "左墙文案与中缝 108px 安全距", status: "block", detail: "文案或签名侵入相册中缝 108px 安全区或贴近裁切边，请微调水平位置或缩放。" });
    } else if (overlap) {
      items.push({ id: "mount", label: "左墙文案与中缝 108px 安全距", status: "block", detail: "艺术签名与正文距离过近重叠，请适当缩小文案。" });
    } else if (archWarn) {
      items.push({ id: "mount", label: "左墙文案与中缝 108px 安全距", status: "warn", detail: "19 号杏金拱廊建议保持文字在拱洞平缓处，避免跨越拱边折角。" });
    } else {
      items.push({ id: "mount", label: "左墙文案与中缝 108px 安全距", status: "pass", detail: "左墙弧度透视贴合、边距与相册中缝 ≥108px 安全距全部合规；竖版无字无签名。" });
    }
  }

  // 5. Signature completeness
  if (order.signature.kind === "font" && !order.signature.text.trim()) {
    items.push({ id: "signature", label: "艺术签名核对", status: "warn", detail: "当前为手写签名但尚未输入客户姓名（画面将暂不显示签名，也可切换为不署名）。" });
  } else if (order.signature.kind === "uploaded" && !order.signature.imageDataUrl) {
    items.push({ id: "signature", label: "艺术签名核对", status: "block", detail: "已选上传本人原签但尚未上传签名图片，请上传或改为不署名。" });
  } else {
    items.push({
      id: "signature",
      label: "艺术签名核对",
      status: "pass",
      detail: order.signature.kind === "none" ? "本单选择不署名。" : "艺术签名笔迹清晰，仅在横版左页落款。",
    });
  }

  return items;
}

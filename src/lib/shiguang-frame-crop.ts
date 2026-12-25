import {
  getShiguangFrameById,
  SHIGUANG_FRAME_ZOOM_MAX,
  SHIGUANG_FRAME_ZOOM_MIN,
  type NormalizedPoint,
  type NormalizedRect,
  type ShiguangFaceDirection,
  type ShiguangFrameCrop,
  type ShiguangFrameLayout,
  type ShiguangFrameShape,
} from "@/data/shiguang-catalog";

export function getShiguangFrameInnerAspect(
  framePresetId: string,
  frameLayout: ShiguangFrameLayout = "single",
  frameShape: ShiguangFrameShape = "rect",
): number {
  if (frameShape === "circle") return 1;
  const framePreset = getShiguangFrameById(framePresetId);
  const h = 3000;
  const zoneW = h * 0.8;
  const fw = frameLayout === "dual" ? Math.round(zoneW * 0.296) : Math.round(zoneW * 0.6);
  const fh = frameLayout === "dual" ? Math.round(fw * 1.48) : Math.round(h * 0.72);
  const rim = Math.max(2, Math.ceil(fw * 0.008 * framePreset.rimScale));
  return Math.max(1, fw - rim * 2) / Math.max(1, fh - rim * 2);
}

export function getFrameCropPanCapacity(
  mainPhotoW: number,
  mainPhotoH: number,
  frameAspect: number,
  zoom: number,
): {
  readonly photoSrcW: number;
  readonly photoSrcH: number;
  readonly maxPanX: number;
  readonly maxPanY: number;
} {
  const mw = Math.max(1, mainPhotoW);
  const mh = Math.max(1, mainPhotoH);
  const targetAspect = Math.max(0.1, frameAspect);
  const baseSrcW = mw / mh > targetAspect ? mh * targetAspect : mw;
  const baseSrcH = mw / mh > targetAspect ? mh : mw / targetAspect;
  const clampedZoom = Math.min(SHIGUANG_FRAME_ZOOM_MAX, Math.max(SHIGUANG_FRAME_ZOOM_MIN, zoom || 1));
  const photoSrcW = Math.max(1, Math.min(mw, baseSrcW / clampedZoom));
  const photoSrcH = Math.max(1, Math.min(mh, baseSrcH / clampedZoom));
  return {
    photoSrcW,
    photoSrcH,
    maxPanX: Math.max(0, mw - photoSrcW),
    maxPanY: Math.max(0, mh - photoSrcH),
  };
}

export function computeFrameCropDrag(params: {
  readonly startCrop: ShiguangFrameCrop;
  readonly dxCanvasPx: number;
  readonly dyCanvasPx: number;
  readonly innerW: number;
  readonly innerH: number;
  readonly photoSrcW: number;
  readonly photoSrcH: number;
  readonly mainPhotoW: number;
  readonly mainPhotoH: number;
  readonly faceDirection: ShiguangFaceDirection;
}): ShiguangFrameCrop {
  const {
    startCrop,
    dxCanvasPx,
    dyCanvasPx,
    innerW,
    innerH,
    photoSrcW,
    photoSrcH,
    mainPhotoW,
    mainPhotoH,
    faceDirection,
  } = params;
  const xSign = faceDirection === "left" ? 1 : -1;
  const deltaSrcX = xSign * dxCanvasPx * (photoSrcW / Math.max(1, innerW));
  const deltaSrcY = -dyCanvasPx * (photoSrcH / Math.max(1, innerH));
  const maxPanX = Math.max(0, mainPhotoW - photoSrcW);
  const maxPanY = Math.max(0, mainPhotoH - photoSrcH);
  const clampNorm = (v: number) => Math.max(-1, Math.min(1, v));
  const nextPanX =
    maxPanX > 0.5
      ? Number(clampNorm(startCrop.panX + (2 * deltaSrcX) / maxPanX).toFixed(3))
      : startCrop.panX;
  const nextPanY =
    maxPanY > 0.5
      ? Number(clampNorm(startCrop.panY + (2 * deltaSrcY) / maxPanY).toFixed(3))
      : startCrop.panY;
  return {
    ...startCrop,
    panX: nextPanX,
    panY: nextPanY,
  };
}

export function computeSubjectCenteredFrameCrop(params: {
  readonly mainPhotoW: number;
  readonly mainPhotoH: number;
  readonly frameAspect: number;
  readonly subjectBox?: NormalizedRect | null;
  readonly eyesIn?: NormalizedPoint | null;
  readonly currentZoom?: number;
}): ShiguangFrameCrop | null {
  const { mainPhotoW, mainPhotoH, frameAspect, subjectBox, eyesIn, currentZoom = 1 } = params;
  const mw = Math.max(1, mainPhotoW);
  const mh = Math.max(1, mainPhotoH);
  const targetAspect = Math.max(0.1, frameAspect);
  const baseSrcW = mw / mh > targetAspect ? mh * targetAspect : mw;
  const baseSrcH = mw / mh > targetAspect ? mh : mw / targetAspect;
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

  if (subjectBox && subjectBox.right > subjectBox.left && subjectBox.bottom > subjectBox.top) {
    const boxW = (subjectBox.right - subjectBox.left) * mw;
    const boxH = (subjectBox.bottom - subjectBox.top) * mh;
    const cx = ((subjectBox.left + subjectBox.right) / 2) * mw;
    const cy = ((subjectBox.top + subjectBox.bottom) / 2) * mh;
    const zoomForH = (baseSrcH * 0.78) / Math.max(1, boxH);
    const zoomForW = (baseSrcW * 0.82) / Math.max(1, boxW);
    const rawZoom = clamp(Math.min(zoomForH, zoomForW), SHIGUANG_FRAME_ZOOM_MIN, SHIGUANG_FRAME_ZOOM_MAX);
    const zoom = Number((Math.round(rawZoom * 20) / 20).toFixed(2));
    const { photoSrcW, photoSrcH, maxPanX, maxPanY } = getFrameCropPanCapacity(mw, mh, targetAspect, zoom);

    const desiredSrcX = clamp(cx - photoSrcW * 0.5, 0, maxPanX);
    let desiredSrcY = cy - photoSrcH * 0.52;
    const topHeadroomSrcY = subjectBox.top * mh - photoSrcH * 0.08;
    if (desiredSrcY > topHeadroomSrcY) {
      desiredSrcY = topHeadroomSrcY;
    }
    desiredSrcY = clamp(desiredSrcY, 0, maxPanY);

    return {
      zoom,
      panX: maxPanX > 0.5 ? Number(clamp((desiredSrcX / maxPanX) * 2 - 1, -1, 1).toFixed(3)) : 0,
      panY: maxPanY > 0.5 ? Number(clamp((desiredSrcY / maxPanY) * 2 - 1, -1, 1).toFixed(3)) : -0.15,
    };
  }

  if (eyesIn) {
    const rawZoom = clamp(Math.max(1.45, currentZoom || 1), SHIGUANG_FRAME_ZOOM_MIN, SHIGUANG_FRAME_ZOOM_MAX);
    const zoom = Number((Math.round(rawZoom * 20) / 20).toFixed(2));
    const { photoSrcW, photoSrcH, maxPanX, maxPanY } = getFrameCropPanCapacity(mw, mh, targetAspect, zoom);
    const desiredSrcX = clamp(eyesIn.u * mw - photoSrcW * 0.5, 0, maxPanX);
    const desiredSrcY = clamp(eyesIn.v * mh - photoSrcH * 0.3, 0, maxPanY);
    return {
      zoom,
      panX: maxPanX > 0.5 ? Number(clamp((desiredSrcX / maxPanX) * 2 - 1, -1, 1).toFixed(3)) : 0,
      panY: maxPanY > 0.5 ? Number(clamp((desiredSrcY / maxPanY) * 2 - 1, -1, 1).toFixed(3)) : -0.15,
    };
  }

  return null;
}

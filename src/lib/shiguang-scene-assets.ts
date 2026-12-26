import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import { releaseCanvas } from "@/lib/image-memory";
import {
  renderShiguangSceneToCanvas,
  type ResolvedShiguangAssets,
} from "@/lib/shiguang-compositor";
import { resolveShiguangCopyMask } from "@/lib/shiguang-copy-text";
import type { ShiguangAssetLoadStatus } from "@/lib/shiguang-geometry";
import { captureShiguangPreviewThumb } from "@/lib/shiguang-idb";
import { loadHtmlImage } from "@/lib/shiguang-matting";

const DEFAULT_OFFSCREEN_WIDTH = 1600;
const DEFAULT_OFFSCREEN_HEIGHT = 800;
const FULL_RES_OFFSCREEN_WIDTH = 3200;
const FULL_RES_OFFSCREEN_HEIGHT = 1600;

interface SafeLoadResult {
  readonly img: HTMLImageElement | null;
  readonly status: ShiguangAssetLoadStatus;
}

async function safeLoadHtmlImage(srcUrl: string): Promise<SafeLoadResult> {
  if (!srcUrl) return { img: null, status: "idle" };
  try {
    const img = await loadHtmlImage(srcUrl);
    return { img, status: "ready" };
  } catch {
    return { img: null, status: "error" };
  }
}

export function resolveShiguangWallSrcUrl(order: ShiguangOrderState): string {
  if (order.wall.kind === "custom" && order.wall.customWallUrl) {
    return order.wall.customWallUrl;
  }
  const styleId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
  return getShiguangStyleById(styleId).wallUrl;
}

export function resolveShiguangCopySrcUrl(order: ShiguangOrderState): string {
  if (order.copy.kind === "stock") {
    return getShiguangCopyByNo(order.copy.copyNo).maskUrl;
  }
  if (order.copy.kind === "custom") {
    return order.copy.maskDataUrl;
  }
  return "";
}

export function resolveShiguangSignatureSrcUrl(order: ShiguangOrderState): string {
  if (order.signature.kind === "font") {
    return order.signature.renderedDataUrl;
  }
  if (order.signature.kind === "uploaded") {
    return order.signature.imageDataUrl;
  }
  return "";
}

/**
 * 离屏加载完整场景素材，口径与前台 useShiguangResolvedAssets 完全一致：
 * 包含自定义墙、副框照片、改字/竖排文案与艺术签名；单张素材失败容错为 null，不阻塞整张缩略图。
 */
export async function loadShiguangSceneAssets(
  order: ShiguangOrderState,
  cutoutUrlOverride?: string,
): Promise<ResolvedShiguangAssets> {
  const wallSrcUrl = resolveShiguangWallSrcUrl(order);
  const cutoutSrcUrl =
    order.figureSource === "none" ? "" : (cutoutUrlOverride ?? order.cutoutDataUrl);
  const copySrcUrl = resolveShiguangCopySrcUrl(order);
  const sigSrcUrl = resolveShiguangSignatureSrcUrl(order);

  const [wall, mainPhoto, secondaryPhoto, cutout, copyBase, signature] = await Promise.all([
    safeLoadHtmlImage(wallSrcUrl),
    safeLoadHtmlImage(order.mainPhotoUrl),
    safeLoadHtmlImage(order.secondaryPhotoUrl || ""),
    safeLoadHtmlImage(cutoutSrcUrl),
    safeLoadHtmlImage(copySrcUrl),
    safeLoadHtmlImage(sigSrcUrl),
  ]);

  const copyMaskImg =
    order.copy.kind === "stock"
      ? resolveShiguangCopyMask(
          copyBase.img,
          order.copy.copyNo,
          order.copy.text,
          order.mount.copyPlacement,
        )
      : copyBase.img;

  return {
    wallImg: wall.img,
    mainPhotoImg: mainPhoto.img,
    mainPhotoStatus: mainPhoto.status,
    secondaryPhotoImg: secondaryPhoto.img,
    secondaryPhotoStatus: secondaryPhoto.status,
    cutoutImg: cutout.img,
    copyMaskImg,
    signatureImg: signature.img,
  };
}

/**
 * 离屏渲染完整跨页并抓取轻量 JPEG 缩略图，默认 1600×800，fullRes=true 时 3200×1600。
 */
export async function renderShiguangOffscreenThumb(
  order: ShiguangOrderState,
  cutoutUrlOverride?: string,
  options?: { readonly fullRes?: boolean },
): Promise<string> {
  if (typeof document === "undefined") return "";
  const assets = await loadShiguangSceneAssets(order, cutoutUrlOverride);
  const canvas = document.createElement("canvas");
  canvas.width = options?.fullRes ? FULL_RES_OFFSCREEN_WIDTH : DEFAULT_OFFSCREEN_WIDTH;
  canvas.height = options?.fullRes ? FULL_RES_OFFSCREEN_HEIGHT : DEFAULT_OFFSCREEN_HEIGHT;
  try {
    renderShiguangSceneToCanvas(canvas, "crosspage", order, assets, {
      showGazeGuide: false,
      showSeamGuide: false,
      previewBg: "wall",
    });
    return captureShiguangPreviewThumb(canvas);
  } catch {
    return "";
  } finally {
    releaseCanvas(canvas);
  }
}

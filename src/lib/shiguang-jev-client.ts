import type { NormalizedPoint } from "@/data/shiguang-catalog";
import { sessionFetch } from "@/lib/authenticated-fetch";
import type { ShiguangPairRead } from "@/lib/shiguang-auto-plan";
import type { SceneGeometry } from "@/lib/shiguang-geometry";
import type {
  ShiguangJevCutoutQcResponse,
  ShiguangJevGazeQcResponse,
  ShiguangJevPairReadResponse,
  ShiguangJevPhotoPrefillResponse,
  ShiguangJevRequestPayload,
} from "@/types/shiguang-jev";

const JPEG_QUALITY = 0.88;
/** 识别接口会拒收太小的图；实测短边 427 能过，150 不行。 */
const MIN_SIDE = 448;
const BOARD_WIDTH = 640;
const BOARD_HEIGHT = 480;
const HALF_BOARD_WIDTH = BOARD_WIDTH / 2;

interface PanelDrawRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function createSrgbCanvas(width: number, height: number): {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d", { colorSpace: "srgb" }) ?? canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

function fitForJev(w: number, h: number, maxSide: number): { readonly tw: number; readonly th: number } {
  const scale = Math.max(Math.min(1, maxSide / Math.max(w, h)), MIN_SIDE / Math.min(w, h));
  return { tw: Math.max(1, Math.round(w * scale)), th: Math.max(1, Math.round(h * scale)) };
}

/** 识别接口只收 JPEG 和 PNG，送 WebP 会被整单拒绝。 */
function encodeCanvasJpeg(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
}

function loadImageElement(srcUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    if (!srcUrl.startsWith("data:") && !srcUrl.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load image for Jev"));
    img.src = srcUrl;
  });
}

export async function downscaleImageForJev(srcUrl: string, maxSide = 640): Promise<string> {
  const img = await loadImageElement(srcUrl);
  const nw = Math.max(1, img.naturalWidth || img.width);
  const nh = Math.max(1, img.naturalHeight || img.height);
  const cap = Math.max(64, Math.round(maxSide));
  const { tw, th } = fitForJev(nw, nh, cap);
  const { canvas, ctx } = createSrgbCanvas(tw, th);
  // JPEG 没有透明，透明底的照片铺成白底。
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, tw, th);
  ctx.drawImage(img, 0, 0, tw, th);
  return encodeCanvasJpeg(canvas);
}

async function renderCutoutDiagnosticBoard(cutoutUrl: string): Promise<{
  readonly dataUrl: string;
  readonly drawRect: PanelDrawRect;
}> {
  const img = await loadImageElement(cutoutUrl);
  const nw = Math.max(1, img.naturalWidth || img.width);
  const nh = Math.max(1, img.naturalHeight || img.height);
  const scale = Math.min(HALF_BOARD_WIDTH / nw, BOARD_HEIGHT / nh);
  const w = Math.max(1, Math.round(nw * scale));
  const h = Math.max(1, Math.round(nh * scale));
  const x = Math.round((HALF_BOARD_WIDTH - w) / 2);
  const y = Math.round((BOARD_HEIGHT - h) / 2);

  const { canvas, ctx } = createSrgbCanvas(BOARD_WIDTH, BOARD_HEIGHT);
  ctx.fillStyle = "#00D26A";
  ctx.fillRect(0, 0, HALF_BOARD_WIDTH, BOARD_HEIGHT);
  ctx.fillStyle = "#18181C";
  ctx.fillRect(HALF_BOARD_WIDTH, 0, HALF_BOARD_WIDTH, BOARD_HEIGHT);

  ctx.drawImage(img, x, y, w, h);
  ctx.drawImage(img, HALF_BOARD_WIDTH + x, y, w, h);

  return { dataUrl: encodeCanvasJpeg(canvas), drawRect: { x, y, w, h } };
}

export async function buildCutoutDiagnosticBoardDataUrl(cutoutUrl: string): Promise<string> {
  const { dataUrl } = await renderCutoutDiagnosticBoard(cutoutUrl);
  return dataUrl;
}

function cropCanvasRegion(
  source: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxSide: number,
): string | null {
  const x0 = Math.max(0, Math.floor(sx));
  const y0 = Math.max(0, Math.floor(sy));
  const x1 = Math.min(source.width, Math.ceil(sx + sw));
  const y1 = Math.min(source.height, Math.ceil(sy + sh));
  const cw = x1 - x0;
  const ch = y1 - y0;
  if (cw < 8 || ch < 8) return null;
  const { tw, th } = fitForJev(cw, ch, maxSide);
  const { canvas, ctx } = createSrgbCanvas(tw, th);
  ctx.drawImage(source, x0, y0, cw, ch, 0, 0, tw, th);
  return encodeCanvasJpeg(canvas);
}

export function buildGazeInspectionCrops(
  crossCanvas: HTMLCanvasElement,
  geometry: SceneGeometry,
): { readonly pairCropDataUrl: string; readonly headCropDataUrl: string } | null {
  if (
    crossCanvas.width <= 0 ||
    crossCanvas.height <= 0 ||
    geometry.width <= 0 ||
    geometry.height <= 0 ||
    geometry.figW <= 0 ||
    geometry.figH <= 0
  ) {
    return null;
  }

  const rx = crossCanvas.width / geometry.width;
  const ry = crossCanvas.height / geometry.height;
  const padX = geometry.width * 0.018;
  const padY = geometry.height * 0.025;

  const pairLeft = (Math.min(geometry.fx, geometry.figX) - padX) * rx;
  const pairTop = (Math.min(geometry.fy, geometry.figY) - padY) * ry;
  const pairRight = (Math.max(geometry.fx + geometry.fw, geometry.figX + geometry.figW) + padX) * rx;
  const pairBottom = (Math.max(geometry.fy + geometry.fh, geometry.figY + geometry.figH) + padY) * ry;

  const headLeft = (geometry.figX - geometry.figW * 0.15) * rx;
  const headTop = (geometry.figY - geometry.figH * 0.06) * ry;
  const headW = geometry.figW * 1.3 * rx;
  const headH = geometry.figH * 0.36 * ry;

  const pairCropDataUrl = cropCanvasRegion(
    crossCanvas,
    pairLeft,
    pairTop,
    pairRight - pairLeft,
    pairBottom - pairTop,
    640,
  );
  const headCropDataUrl = cropCanvasRegion(crossCanvas, headLeft, headTop, headW, headH, 640);
  if (!pairCropDataUrl || !headCropDataUrl) return null;
  return { pairCropDataUrl, headCropDataUrl };
}

async function postJevRequest<T extends { readonly scene: string; readonly available: boolean }>(
  payload: ShiguangJevRequestPayload,
  signal?: AbortSignal,
): Promise<T | null> {
  const response = await sessionFetch("/api/shiguang/jev", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal,
  });
  if (!response.ok) return null;
  const data: unknown = await response.json();
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const obj = data as Record<string, unknown>;
  if (obj.scene !== payload.scene || typeof obj.available !== "boolean") return null;
  return data as T;
}

function remapPanelPointToCutout(
  panelPoint: NormalizedPoint | null | undefined,
  drawRect: PanelDrawRect,
): NormalizedPoint | null {
  if (!panelPoint) return null;
  const px = panelPoint.u * HALF_BOARD_WIDTH;
  const py = panelPoint.v * BOARD_HEIGHT;
  const u = Math.min(1, Math.max(0, (px - drawRect.x) / Math.max(1, drawRect.w)));
  const v = Math.min(1, Math.max(0, (py - drawRect.y) / Math.max(1, drawRect.h)));
  return { u: Math.round(u * 1000) / 1000, v: Math.round(v * 1000) / 1000 };
}

export async function requestJevPhotoPrefill(
  mainPhotoUrl: string,
  signal?: AbortSignal,
): Promise<ShiguangJevPhotoPrefillResponse> {
  const fallback: ShiguangJevPhotoPrefillResponse = { scene: "photo-prefill", available: false };
  if (!mainPhotoUrl) return fallback;
  try {
    const mainPhotoDataUrl = await downscaleImageForJev(mainPhotoUrl, 640);
    const res = await postJevRequest<ShiguangJevPhotoPrefillResponse>(
      { scene: "photo-prefill", mainPhotoDataUrl },
      signal,
    );
    return res ?? fallback;
  } catch {
    return fallback;
  }
}

export async function requestJevPairRead(firstUrl: string, secondUrl: string): Promise<ShiguangPairRead | null> {
  try {
    const photoDataUrls = await Promise.all([downscaleImageForJev(firstUrl), downscaleImageForJev(secondUrl)]);
    const res = await postJevRequest<ShiguangJevPairReadResponse>({ scene: "pair-read", photoDataUrls });
    return res?.read ?? null;
  } catch {
    return null;
  }
}

export async function requestJevCutoutQc(
  cutoutUrl: string,
  sourcePhotoUrl?: string,
  signal?: AbortSignal,
): Promise<ShiguangJevCutoutQcResponse> {
  const fallback: ShiguangJevCutoutQcResponse = { scene: "cutout-qc", available: false };
  if (!cutoutUrl) return fallback;
  try {
    const [board, sourcePhotoDataUrl] = await Promise.all([
      renderCutoutDiagnosticBoard(cutoutUrl),
      sourcePhotoUrl ? downscaleImageForJev(sourcePhotoUrl, 640).catch(() => undefined) : Promise.resolve(undefined),
    ]);
    const res = await postJevRequest<ShiguangJevCutoutQcResponse>(
      {
        scene: "cutout-qc",
        diagnosticBoardDataUrl: board.dataUrl,
        ...(sourcePhotoDataUrl ? { sourcePhotoDataUrl } : {}),
      },
      signal,
    );
    if (!res) return fallback;
    if (!res.available) return res;
    return {
      ...res,
      outsideEyesCenter: remapPanelPointToCutout(res.outsideEyesCenter, board.drawRect),
    };
  } catch {
    return fallback;
  }
}

export async function requestJevGazeQc(
  crossCanvas: HTMLCanvasElement,
  geometry: SceneGeometry,
  signal?: AbortSignal,
): Promise<ShiguangJevGazeQcResponse> {
  const fallback: ShiguangJevGazeQcResponse = { scene: "gaze-qc", available: false };
  try {
    const crops = buildGazeInspectionCrops(crossCanvas, geometry);
    if (!crops) return fallback;
    const res = await postJevRequest<ShiguangJevGazeQcResponse>(
      {
        scene: "gaze-qc",
        pairCropDataUrl: crops.pairCropDataUrl,
        headCropDataUrl: crops.headCropDataUrl,
      },
      signal,
    );
    return res ?? fallback;
  } catch {
    return fallback;
  }
}

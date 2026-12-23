import { setShiguangWallCatalog } from "@/data/shiguang-catalog";
import type { ShiguangSceneId, ShiguangWallCardValues, ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { sessionFetch } from "@/lib/authenticated-fetch";
import { releaseCanvas } from "@/lib/image-memory";
import { loadHtmlImage } from "@/lib/shiguang-matting";
import { measureWallPixels, type ShiguangWallMeasurement } from "@/lib/shiguang-wall-measure";
import { estimateCustomWallMountPreset } from "@/lib/shiguang-wall-warp";

const MIN_WALL_WIDTH = 2000;
const MAX_WALL_WIDTH = 4320;
const THUMB_WIDTH = 1280;

async function requestLibrary<T extends object>(init?: RequestInit): Promise<T> {
  const response = await sessionFetch("/api/shiguang/walls", { cache: "no-store", ...init });
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !data) throw new Error(data?.error || "墙模板暂时无法读取，请稍后再试");
  return data;
}

function publish(library: ShiguangWallLibrary): ShiguangWallLibrary {
  setShiguangWallCatalog(library.cards.map((card) => card.style));
  return library;
}

export async function loadShiguangWallLibrary(): Promise<ShiguangWallLibrary> {
  return publish(await requestLibrary<ShiguangWallLibrary>());
}

async function patchLibrary(body: object): Promise<ShiguangWallLibrary> {
  const { library } = await requestLibrary<{ library: ShiguangWallLibrary }>({
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return publish(library);
}

/** 值为 null 的项恢复成 AI 的判断。 */
export function editWallCard(
  id: string,
  edits: { readonly [K in keyof ShiguangWallCardValues]?: ShiguangWallCardValues[K] | null },
): Promise<ShiguangWallLibrary> {
  return patchLibrary({ ...edits, id });
}

export function setSceneFirstPick(scene: ShiguangSceneId, wallId: string): Promise<ShiguangWallLibrary> {
  return patchLibrary({ id: wallId, firstPickFor: scene });
}

/** 按出片时的取景方式（左右居中、底边对齐）裁成 2:1，量出来的地面线才和成片一致。 */
function drawWall(img: HTMLImageElement, width: number): HTMLCanvasElement {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const sw = Math.min(ih * 2, iw);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = width / 2;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("浏览器画布不可用");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (iw - sw) / 2, ih - sw / 2, sw, sw / 2, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function measureWallImage(img: HTMLImageElement): ShiguangWallMeasurement {
  const canvas = drawWall(img, 640);
  try {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    const { curvePct = 0, perspectivePct = 0 } = estimateCustomWallMountPreset(img);
    return { ...measureWallPixels(data, canvas.width, canvas.height), curve: curvePct, perspective: perspectivePct };
  } finally {
    releaseCanvas(canvas);
  }
}

async function encodeWall(img: HTMLImageElement, width: number, quality: number): Promise<Blob> {
  const canvas = drawWall(img, width);
  try {
    // 不支持 WebP 编码的浏览器会改出 PNG，体积过大，所以统一用 JPEG
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new Error("墙图处理失败，请重试");
    return blob;
  } finally {
    releaseCanvas(canvas);
  }
}

/** 上传一面空墙；传 id 时给这面已上传的墙换图。 */
export async function uploadShiguangWall(
  file: File,
  id?: string,
): Promise<{ readonly id: string; readonly recognized: boolean; readonly library: ShiguangWallLibrary }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    if (img.naturalWidth / img.naturalHeight < 1.7) throw new Error("请上传 2:1 的横版空墙图");
    const width = Math.min(MAX_WALL_WIDTH, Math.floor(Math.min(img.naturalWidth, img.naturalHeight * 2) / 2) * 2);
    if (width < MIN_WALL_WIDTH) throw new Error(`墙图太小，印刷会发虚，宽度至少需要 ${MIN_WALL_WIDTH} 像素`);
    const form = new FormData();
    form.set("wall", await encodeWall(img, width, 0.92), file.name);
    form.set("thumb", await encodeWall(img, THUMB_WIDTH, 0.82), "thumb.jpg");
    form.set("measurement", JSON.stringify(measureWallImage(img)));
    if (id) form.set("id", id);
    const saved = await requestLibrary<{ id: string; recognized: boolean; library: ShiguangWallLibrary }>({
      method: "POST", body: form,
    });
    publish(saved.library);
    return saved;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

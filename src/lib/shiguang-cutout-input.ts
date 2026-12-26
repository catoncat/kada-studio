import { getManagedBlobEntry, releaseCanvas } from "@/lib/image-memory";
import { loadHtmlImage } from "@/lib/shiguang-matting";

/** 送给生图模型的底图长边上限；成片与打印仍使用本地原图。 */
const MAX_PHOTO_SIDE = 2560;
/** 透明底人物 PNG 保留透明通道，上限略低以控制体积。 */
const MAX_CUTOUT_SIDE = 2560;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const MAX_CUTOUT_BYTES = 5 * 1024 * 1024;
const JPEG_QUALITY = 0.9;
const MAX_ATTEMPTS = 6;
const MIN_OUTPUT_SIDE = 1024;

function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return dataUrl.length;
  return Math.floor((dataUrl.length - comma - 1) * 0.75);
}

function canReuseOriginal(src: string, width: number, height: number, preserveAlpha: boolean, maxBytes: number): boolean {
  const maxSide = preserveAlpha ? MAX_CUTOUT_SIDE : MAX_PHOTO_SIDE;
  if (Math.max(width, height) > maxSide) return false;
  const dataUrlMatch = /^data:image\/(jpeg|png);base64,/i.exec(src);
  if (dataUrlMatch) {
    const isPng = dataUrlMatch[1].toLowerCase() === "png";
    if (preserveAlpha !== isPng) return false;
    return dataUrlBytes(src) <= maxBytes;
  }
  const managed = getManagedBlobEntry(src);
  if (!managed) return false;
  const isPng = managed.blob.type === "image/png";
  const isJpeg = managed.blob.type === "image/jpeg" || managed.blob.type === "image/jpg";
  if (preserveAlpha ? !isPng : !isJpeg) return false;
  return managed.blob.size <= maxBytes;
}

/**
 * 把照片压缩成适合提交给生图模型的 DataURL：控制长边与体积，避免十几兆原图直传导致上游超时。
 * 普通照片转白底 JPEG；透明底人物保留 PNG 透明通道。
 */
export async function prepareShiguangModelInput(
  srcUrl: string,
  options?: { readonly preserveAlpha?: boolean },
): Promise<string> {
  const trimmed = (srcUrl || "").trim();
  if (!trimmed || typeof document === "undefined") return trimmed;
  const img = await loadHtmlImage(trimmed);
  const nw = Math.max(1, img.naturalWidth || img.width);
  const nh = Math.max(1, img.naturalHeight || img.height);
  const preserveAlpha = Boolean(options?.preserveAlpha);
  const maxSide = preserveAlpha ? MAX_CUTOUT_SIDE : MAX_PHOTO_SIDE;
  const maxBytes = preserveAlpha ? MAX_CUTOUT_BYTES : MAX_PHOTO_BYTES;
  if (canReuseOriginal(trimmed, nw, nh, preserveAlpha, maxBytes)) return trimmed;

  let scale = Math.min(1, maxSide / Math.max(nw, nh));
  let lastOut = "";
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const tw = Math.max(1, Math.round(nw * scale));
    const th = Math.max(1, Math.round(nh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("浏览器画布不可用，无法压缩照片");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if (!preserveAlpha) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, tw, th);
      }
      ctx.drawImage(img, 0, 0, tw, th);
      const out = preserveAlpha
        ? canvas.toDataURL("image/png")
        : canvas.toDataURL("image/jpeg", JPEG_QUALITY);
      if (!out || out === "data:,") throw new Error("照片压缩导出失败，请重新选择");
      lastOut = out;
      if (dataUrlBytes(out) <= maxBytes) return out;
    } finally {
      releaseCanvas(canvas);
    }
    const nextMaxSide = Math.max(tw, th) * 0.8;
    if (nextMaxSide < MIN_OUTPUT_SIDE) break;
    scale *= 0.8;
  }
  if (!lastOut) throw new Error("照片压缩失败，请重新选择");
  return lastOut;
}

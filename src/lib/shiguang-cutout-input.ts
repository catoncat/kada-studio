import { releaseCanvas } from "@/lib/image-memory";
import { loadHtmlImage } from "@/lib/shiguang-matting";

/** 送给生图模型的底图长边上限；成片与打印仍使用本地原图。 */
const MAX_PHOTO_SIDE = 2560;
/** 透明底人物 PNG 保留透明通道，上限略低以控制体积。 */
const MAX_CUTOUT_SIDE = 2048;
const MAX_BYTES = 3 * 1024 * 1024;
const JPEG_QUALITY = 0.9;
const MIN_SCALE = 0.3;

function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return dataUrl.length;
  return Math.floor((dataUrl.length - comma - 1) * 0.75);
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
  let scale = Math.min(1, maxSide / Math.max(nw, nh));
  let lastOut = "";
  while (scale >= MIN_SCALE) {
    const tw = Math.max(1, Math.round(nw * scale));
    const th = Math.max(1, Math.round(nh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) return trimmed;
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
      if (!out || out === "data:,") return trimmed;
      if (dataUrlBytes(out) <= MAX_BYTES) return out;
      lastOut = out;
    } finally {
      releaseCanvas(canvas);
    }
    scale *= 0.8;
  }
  return lastOut || trimmed;
}

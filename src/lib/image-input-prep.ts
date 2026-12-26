import { throwIfSignalAborted } from "@/lib/abort-signal";
import { readDataUrlOrientation } from "@/lib/direct-assets";
import { releaseCanvas } from "@/lib/image-memory";

const MAX_COMPRESS_ATTEMPTS = 6;
const MIN_OUTPUT_SIDE = 1024;
const DEFAULT_JPEG_QUALITY = 0.9;
const MIN_JPEG_QUALITY = 0.76;

export interface ModelImagePrepOptions {
  maxSide?: number;
  maxBytes?: number;
  quality?: number;
  preserveAlpha?: boolean;
  signal?: AbortSignal;
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return dataUrl.length;
  return Math.floor((dataUrl.length - comma - 1) * 0.75);
}

function extractDataUrlMime(dataUrl: string): string {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(dataUrl.trim());
  return match ? match[1].toLowerCase() : "";
}

function loadImageElement(src: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const img = new Image();
    const onAbort = () => {
      img.onload = null;
      img.onerror = null;
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    img.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve(img);
    };
    img.onerror = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("图片解码失败，请重新选择照片"));
    };
    img.src = src;
  });
}

/**
 * 将送给生图/多模态模型的底图或参考图按长边和体积上限重编码为干净的标准图，
 * 避免超高像素原图（如 6000×4000 / 10MB+）或异常 EXIF 方向导致上传超时、413 或上游 400 拒收。
 * 本地展示、对比与下载仍保留原始全分辨率图片。
 */
export async function downscaleDataUrlForModelInput(
  dataUrl: string,
  options: ModelImagePrepOptions,
): Promise<string> {
  const maxSide = options.maxSide && options.maxSide > 0 ? Math.round(options.maxSide) : 0;
  const maxBytes = options.maxBytes && options.maxBytes > 0 ? Math.round(options.maxBytes) : 0;
  if (!maxSide && !maxBytes) return dataUrl;
  if (!dataUrl.startsWith("data:image/")) return dataUrl;
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return dataUrl;
  }

  throwIfSignalAborted(options.signal);
  const preserveAlpha = Boolean(options.preserveAlpha);
  const mime = extractDataUrlMime(dataUrl);
  const orientation = readDataUrlOrientation(dataUrl);
  const currentBytes = estimateDataUrlBytes(dataUrl);

  const img = await loadImageElement(dataUrl, options.signal);
  throwIfSignalAborted(options.signal);

  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) return dataUrl;

  const withinSide = !maxSide || Math.max(nw, nh) <= maxSide;
  const withinBytes = !maxBytes || currentBytes <= maxBytes;
  const orientationOk = !orientation || orientation === 1;
  const mimeOk = preserveAlpha
    ? mime === "image/png"
    : mime === "image/jpeg" || mime === "image/png" || mime === "image/webp";

  if (withinSide && withinBytes && orientationOk && mimeOk) {
    return dataUrl;
  }

  let scale = maxSide ? Math.min(1, maxSide / Math.max(nw, nh)) : 1;
  let quality = Math.min(0.96, Math.max(0.5, options.quality ?? DEFAULT_JPEG_QUALITY));
  let lastOut = "";

  for (let attempt = 0; attempt < MAX_COMPRESS_ATTEMPTS; attempt++) {
    throwIfSignalAborted(options.signal);
    const tw = Math.max(1, Math.round(nw * scale));
    const th = Math.max(1, Math.round(nh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) return lastOut || dataUrl;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if (!preserveAlpha) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, tw, th);
      }
      ctx.drawImage(img, 0, 0, tw, th);
      const out = preserveAlpha
        ? canvas.toDataURL("image/png")
        : canvas.toDataURL("image/jpeg", quality);
      if (!out || out === "data:,") break;
      lastOut = out;
      if (!maxBytes || estimateDataUrlBytes(out) <= maxBytes) {
        return out;
      }
    } finally {
      releaseCanvas(canvas);
    }

    const nextMaxSide = Math.max(tw, th) * 0.8;
    const canLowerQuality = !preserveAlpha && quality > MIN_JPEG_QUALITY;
    if (nextMaxSide < MIN_OUTPUT_SIDE && !canLowerQuality) {
      break;
    }
    if (nextMaxSide >= MIN_OUTPUT_SIDE) {
      scale *= 0.8;
    }
    if (canLowerQuality) {
      quality = Math.max(MIN_JPEG_QUALITY, Number((quality - 0.05).toFixed(2)));
    }
  }

  return lastOut || dataUrl;
}

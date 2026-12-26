import { fileToDataUrl } from "@/lib/idb";
import { registerManagedBlob, releaseCanvas } from "@/lib/image-memory";
import { loadHtmlImage } from "@/lib/shiguang-matting";

const MAX_RECOVERY_SIDE = 4096;
const MAX_DATA_URL_FALLBACK_BYTES = 20 * 1024 * 1024;

export interface PreparedShiguangPhoto {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly img: HTMLImageElement;
}

interface SniffedImageFormat {
  readonly mime: "image/jpeg" | "image/png" | "image/webp" | null;
  readonly unsupportedLabel: string | null;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  if (bytes.length < start + len) return "";
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(bytes[start + i]);
  }
  return out;
}

function sniffImageFormat(bytes: Uint8Array): SniffedImageFormat {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", unsupportedLabel: null };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", unsupportedLabel: null };
  }
  if (bytes.length >= 12 && readAscii(bytes, 0, 4) === "RIFF" && readAscii(bytes, 8, 4) === "WEBP") {
    return { mime: "image/webp", unsupportedLabel: null };
  }
  if (bytes.length >= 12 && readAscii(bytes, 4, 4) === "ftyp") {
    const brand = readAscii(bytes, 8, 4).toLowerCase();
    if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(brand)) {
      return { mime: null, unsupportedLabel: "HEIC/HEIF" };
    }
  }
  if (
    bytes.length >= 4 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
  ) {
    return { mime: null, unsupportedLabel: "TIFF" };
  }
  if (bytes.length >= 4 && readAscii(bytes, 0, 4) === "8BPS") {
    return { mime: null, unsupportedLabel: "PSD" };
  }
  return { mime: null, unsupportedLabel: null };
}

async function decodeImageFully(srcUrl: string): Promise<HTMLImageElement> {
  const img = await loadHtmlImage(srcUrl);
  if (typeof img.decode === "function") {
    await img.decode();
  }
  if ((img.naturalWidth || img.width) <= 0 || (img.naturalHeight || img.height) <= 0) {
    throw new Error("图片尺寸无效，可能已损坏。");
  }
  return img;
}

async function tryTranscodeViaImageBitmap(
  blob: Blob,
  outMime: "image/jpeg" | "image/png" | "image/webp",
): Promise<Blob | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
    return null;
  }
  let bitmap: ImageBitmap | null = null;
  try {
    try {
      bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch {
      bitmap = await createImageBitmap(blob);
    }
    const bw = bitmap.width || 0;
    const bh = bitmap.height || 0;
    if (bw <= 0 || bh <= 0) return null;
    const scale = Math.min(1, MAX_RECOVERY_SIDE / Math.max(bw, bh));
    const tw = Math.max(1, Math.round(bw * scale));
    const th = Math.max(1, Math.round(bh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      releaseCanvas(canvas);
      return null;
    }
    try {
      if (outMime === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, tw, th);
      }
      ctx.drawImage(bitmap, 0, 0, tw, th);
      return await new Promise<Blob | null>((resolve) => {
        try {
          canvas.toBlob((out) => resolve(out), outMime, outMime === "image/png" ? undefined : 0.92);
        } catch {
          resolve(null);
        }
      });
    } finally {
      releaseCanvas(canvas);
    }
  } catch {
    return null;
  } finally {
    try {
      bitmap?.close();
    } catch {
      // ignore
    }
  }
}

function buildResult(url: string, img: HTMLImageElement): PreparedShiguangPhoto {
  return {
    url,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    img,
  };
}

/**
 * 校验并准备上传到时光对望画框的照片：
 * - 常规有效图片走零拷贝 ObjectURL 快路径，并完成一次 decode 确保无截断/坏帧；
 * - 若快路径失败，按文件头识别真实格式并尝试纠正 MIME、ImageBitmap 重编码或 dataURL 回退；
 * - 无法解码时抛出面向用户的中文提示，避免静默显示空白缩略图和「放入原片」。
 */
export async function prepareShiguangUploadedPhoto(file: File): Promise<PreparedShiguangPhoto> {
  if (!file || file.size <= 0) {
    throw new Error(`无法读取「${file?.name || "所选文件"}」，文件为空（0 字节），请重新导出或更换照片。`);
  }

  // Fast zero-copy path
  const directUrl = registerManagedBlob(file);
  if (directUrl) {
    try {
      const img = await decodeImageFully(directUrl);
      return buildResult(directUrl, img);
    } catch {
      // Fall through to format inspection & recovery
    }
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new Error(`无法读取「${file.name}」，文件可能已被移动、删除或尚未从云盘下载完成。`);
  }

  const sniffed = sniffImageFormat(bytes);
  if (sniffed.unsupportedLabel) {
    throw new Error(
      `暂不支持 ${sniffed.unsupportedLabel} 格式（${file.name}），请先导出为标准 JPG / PNG / WebP 后再上传。`,
    );
  }

  const resolvedMime: "image/jpeg" | "image/png" | "image/webp" =
    sniffed.mime ??
    (file.type === "image/png" || file.type === "image/webp" ? file.type : "image/jpeg");
  const normalizedBlob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
    type: resolvedMime,
  });

  // Retry with sniffed MIME as a fresh in-memory Blob ObjectURL
  const normalizedUrl = registerManagedBlob(normalizedBlob);
  if (normalizedUrl) {
    try {
      const img = await decodeImageFully(normalizedUrl);
      return buildResult(normalizedUrl, img);
    } catch {
      // Try ImageBitmap transcode next
    }
  }

  // Attempt recovery via createImageBitmap -> Canvas re-encode (handles quirky studio encodings)
  const transcoded = await tryTranscodeViaImageBitmap(normalizedBlob, resolvedMime);
  if (transcoded) {
    const transcodedUrl = registerManagedBlob(transcoded);
    if (transcodedUrl) {
      try {
        const img = await decodeImageFully(transcodedUrl);
        return buildResult(transcodedUrl, img);
      } catch {
        // Try dataURL fallback next
      }
    }
    if (transcoded.size <= MAX_DATA_URL_FALLBACK_BYTES) {
      try {
        const dataUrl = await fileToDataUrl(new File([transcoded], file.name, { type: transcoded.type || resolvedMime }));
        const img = await decodeImageFully(dataUrl);
        return buildResult(dataUrl, img);
      } catch {
        // Fall through to error
      }
    }
  }

  // Final fallback for environments where blob: URLs are blocked by extensions/policies
  if (normalizedBlob.size <= MAX_DATA_URL_FALLBACK_BYTES) {
    try {
      const dataUrl = await fileToDataUrl(new File([normalizedBlob], file.name, { type: resolvedMime }));
      const img = await decodeImageFully(dataUrl);
      return buildResult(dataUrl, img);
    } catch {
      // Fall through to final error
    }
  }

  throw new Error(
    `无法解码「${file.name}」，文件可能已损坏或编码不被浏览器支持，请重新导出为标准 sRGB JPG / PNG / WebP。`,
  );
}

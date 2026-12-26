import { imageSize } from "image-size";
import { combineAbortSignals } from "./abort-signal";

const BASE64_DATA_URL_RE = /^data:([^,]*);base64,([\s\S]+)$/i;

export type StandardImageMime = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

export function detectImageMimeFromBytes(bytes: Uint8Array): StandardImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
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
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  return null;
}

function canonicalizeDeclaredImageMime(meta: string): string | null {
  const raw = meta.split(";")[0]?.trim().toLowerCase() ?? "";
  if (raw === "image/jpg" || raw === "image/pjpeg") return "image/jpeg";
  if (raw === "image/x-png") return "image/png";
  if (/^image\/[\w.+-]+$/.test(raw)) return raw;
  return null;
}

function decodeBase64PrefixBytes(cleanBase64: string, maxBytes = 24): Uint8Array | null {
  const chunkLen = Math.min(Math.ceil(maxBytes / 3) * 4, cleanBase64.length - (cleanBase64.length % 4));
  if (chunkLen < 4) return null;
  try {
    const binary = atob(cleanBase64.slice(0, chunkLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function parseImageDataUrlParts(dataUrl: string): { mime: string; base64: string } | null {
  const match = BASE64_DATA_URL_RE.exec((dataUrl || "").trim());
  if (!match) return null;
  const base64 = match[2].replace(/\s/g, "");
  if (!base64) return null;
  const headBytes = decodeBase64PrefixBytes(base64, 24);
  const sniffed = headBytes ? detectImageMimeFromBytes(headBytes) : null;
  const mime = sniffed ?? canonicalizeDeclaredImageMime(match[1]);
  if (!mime) return null;
  return { mime, base64 };
}

export function normalizeBase64ImageDataUrl(dataUrl: string): string | null {
  const parts = parseImageDataUrlParts(dataUrl);
  return parts ? `data:${parts.mime};base64,${parts.base64}` : null;
}

export function imageInputToBlob(dataUrl: string) {
  const match = BASE64_DATA_URL_RE.exec((dataUrl || "").trim());
  if (!match) throw new Error("图片尚未加载完成，请重新选择");
  const cleanBase64 = match[2].replace(/\s/g, "");
  if (!cleanBase64) throw new Error("图片尚未加载完成，请重新选择");
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(atob(cleanBase64), (c) => c.charCodeAt(0));
  } catch {
    throw new Error("图片数据损坏，请重新选择");
  }
  if (bytes.length === 0) throw new Error("图片尚未加载完成，请重新选择");
  let dimensions: ReturnType<typeof imageSize>;
  try {
    dimensions = imageSize(bytes);
  } catch {
    throw new Error("不支持的图片格式，请更换标准 JPG、PNG 或 WebP 照片");
  }
  if (!dimensions.width || !dimensions.height) throw new Error("无法读取图片尺寸");
  const mime = `image/${dimensions.type === "jpg" ? "jpeg" : dimensions.type}`;
  return { blob: new Blob([bytes], { type: mime }), ext: dimensions.type || "png", dimensions };
}

export function readDataUrlDimensions(dataUrl?: string) {
  if (!dataUrl || !BASE64_DATA_URL_RE.test(dataUrl.trim())) return;
  try {
    const { dimensions } = imageInputToBlob(dataUrl);
    const { width, height, orientation } = dimensions;
    return orientation && orientation >= 5 && orientation <= 8
      ? { width: height, height: width } : { width, height };
  } catch {
    return;
  }
}

export async function inlineRemoteImageAsDataUrl(value: string, signal: AbortSignal): Promise<string> {
  if (/^data:/i.test(value.trim())) {
    return normalizeBase64ImageDataUrl(value) ?? value;
  }
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("上游图片需通过 HTTPS 下载");
  const downloadAbort = combineAbortSignals([signal], 45_000);
  try {
    const response = await fetch(url, { signal: downloadAbort.signal, credentials: "omit" });
    if (!response.ok) throw new Error(`下载上游图片失败（HTTP ${response.status}）`);
    const blob = await response.blob();
    const headBytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
    const sniffed = detectImageMimeFromBytes(headBytes);
    const typedBlob = sniffed && blob.type !== sniffed ? blob.slice(0, blob.size, sniffed) : blob;
    const raw = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("无法读取上游图片"));
      reader.readAsDataURL(typedBlob);
    });
    return normalizeBase64ImageDataUrl(raw) ?? raw;
  } finally {
    downloadAbort.cleanup();
  }
}

export function readDataUrlOrientation(dataUrl?: string): number {
  if (!dataUrl || !BASE64_DATA_URL_RE.test(dataUrl.trim())) return 1;
  try {
    const { dimensions } = imageInputToBlob(dataUrl);
    return dimensions.orientation ?? 1;
  } catch {
    return 1;
  }
}

export function bytesHaveNonDefaultOrientation(bytes: Uint8Array): boolean {
  try {
    const orientation = imageSize(bytes).orientation;
    return Boolean(orientation && orientation !== 1);
  } catch {
    return false;
  }
}

export async function blobHasNonDefaultOrientation(blob: Blob): Promise<boolean> {
  try {
    return bytesHaveNonDefaultOrientation(new Uint8Array(await blob.arrayBuffer()));
  } catch {
    return false;
  }
}

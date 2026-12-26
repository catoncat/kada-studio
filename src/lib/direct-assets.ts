import { imageSize } from "image-size";
import { combineAbortSignals } from "./abort-signal";

export function imageInputToBlob(dataUrl: string) {
  const match = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) throw new Error("图片尚未加载完成，请重新选择");
  const bytes = Uint8Array.from(atob(match[2].replace(/\s/g, "")), (c) => c.charCodeAt(0));
  const dimensions = imageSize(bytes);
  if (!dimensions.width || !dimensions.height) throw new Error("无法读取图片尺寸");
  const mime = `image/${dimensions.type === "jpg" ? "jpeg" : dimensions.type}`;
  return { blob: new Blob([bytes], { type: mime }), ext: dimensions.type || "png", dimensions };
}

export function readDataUrlDimensions(dataUrl?: string) {
  if (!dataUrl?.startsWith("data:image/")) return;
  const { dimensions } = imageInputToBlob(dataUrl);
  const { width, height, orientation } = dimensions;
  return orientation && orientation >= 5 && orientation <= 8
    ? { width: height, height: width } : { width, height };
}

export async function inlineRemoteImageAsDataUrl(value: string, signal: AbortSignal): Promise<string> {
  if (value.startsWith("data:image/")) return value;
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("上游图片需通过 HTTPS 下载");
  const downloadAbort = combineAbortSignals([signal], 45_000);
  try {
    const response = await fetch(url, { signal: downloadAbort.signal, credentials: "omit" });
    if (!response.ok) throw new Error(`下载上游图片失败（HTTP ${response.status}）`);
    const blob = await response.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("无法读取上游图片"));
      reader.readAsDataURL(blob);
    });
  } finally {
    downloadAbort.cleanup();
  }
}

export function readDataUrlOrientation(dataUrl?: string): number {
  if (!dataUrl?.startsWith("data:image/")) return 1;
  const { dimensions } = imageInputToBlob(dataUrl);
  return dimensions.orientation ?? 1;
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

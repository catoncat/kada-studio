"use client";

import type JSZip from "jszip";
import { triggerBrowserDownload } from "@/lib/idb";

interface SaveFilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}

interface SaveFilePickerOptions {
  id?: string;
  suggestedName?: string;
  types?: SaveFilePickerAcceptType[];
  excludeAcceptAllOption?: boolean;
}

interface WindowWithSaveFilePicker extends Window {
  showSaveFilePicker?: (
    options?: SaveFilePickerOptions
  ) => Promise<FileSystemFileHandle>;
}

interface RemovableFileHandle extends FileSystemFileHandle {
  remove?: () => Promise<void>;
}

export interface PickSaveTargetOptions {
  /** Whether to open the OS Save-As dialog when supported. Defaults to true. */
  askLocation?: boolean;
  /** Chrome/Edge remembers the last directory per picker id. */
  pickerId?: string;
}

export type SaveTarget =
  | { readonly status: "cancelled" }
  | {
      readonly status: "handle";
      readonly handle: FileSystemFileHandle;
      readonly filename: string;
      readonly fallbackFilename: string;
    }
  | {
      readonly status: "download";
      readonly filename: string;
    };

export type ActiveSaveTarget = Exclude<SaveTarget, { readonly status: "cancelled" }>;

export interface SaveWriteResult {
  readonly method: "picker" | "download";
  readonly filename: string;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".zip": "application/zip",
};

export function isSaveFilePickerSupported(): boolean {
  if (typeof window === "undefined") return false;
  return typeof (window as WindowWithSaveFilePicker).showSaveFilePicker === "function";
}

function sanitizeSuggestedFilename(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "KADA_export";
}

function extractExtension(filename: string): string {
  const match = filename.match(/(\.[a-z0-9]{1,8})$/i);
  return match ? match[1].toLowerCase() : "";
}

function ensureFilenameExtension(filename: string, expectedExt: string): string {
  if (!expectedExt) return filename;
  const lower = filename.toLowerCase();
  if (lower.endsWith(expectedExt)) return filename;
  if (expectedExt === ".jpg" && lower.endsWith(".jpeg")) return filename;
  return `${filename}${expectedExt}`;
}

function inferPickerTypes(filename: string): SaveFilePickerAcceptType[] | undefined {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return [{ description: "JPEG 图片", accept: { "image/jpeg": [".jpg", ".jpeg"] } }];
  }
  if (lower.endsWith(".png")) {
    return [{ description: "PNG 图片", accept: { "image/png": [".png"] } }];
  }
  if (lower.endsWith(".webp")) {
    return [{ description: "WebP 图片", accept: { "image/webp": [".webp"] } }];
  }
  if (lower.endsWith(".zip")) {
    return [{ description: "ZIP 压缩包", accept: { "application/zip": [".zip"] } }];
  }
  return undefined;
}

function normalizeBlobMimeForFilename(blob: Blob, filename: string): Blob {
  const expectedMime = MIME_BY_EXT[extractExtension(filename)];
  if (!expectedMime || blob.type === expectedMime) return blob;
  return new Blob([blob], { type: expectedMime });
}

/**
 * Verifies ZIP binary structure (non-empty payload, PK\x03\x04 local file header,
 * and PK\x05\x06 End of Central Directory record) so corrupted/empty archives are
 * never written to disk.
 */
export function verifyZipBytes(bytes: Uint8Array): void {
  if (bytes.byteLength < 30) {
    throw new Error("压缩包数据为空或不完整，请重试导出");
  }
  if (
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    throw new Error("压缩包文件头校验失败，请重试导出");
  }
  const searchStart = Math.max(0, bytes.byteLength - 65557);
  let hasEocd = false;
  for (let i = bytes.byteLength - 22; i >= searchStart; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      hasEocd = true;
      break;
    }
  }
  if (!hasEocd) {
    throw new Error("压缩包目录结构不完整，请重试导出");
  }
}

export async function generateVerifiedZipBlob(zip: JSZip): Promise<Blob> {
  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "STORE",
  });
  verifyZipBytes(bytes);
  return new Blob([bytes.slice()], { type: "application/zip" });
}

/**
 * Removes an empty 0-byte placeholder file created by `showSaveFilePicker` when
 * rendering or packaging fails before any bytes are written. Never removes a
 * pre-existing non-empty file.
 */
export async function discardUnusedSaveTarget(
  target: SaveTarget | null | undefined
): Promise<void> {
  if (!target || target.status !== "handle") return;
  try {
    const file = await target.handle.getFile();
    if (file.size === 0) {
      const removable = target.handle as RemovableFileHandle;
      if (typeof removable.remove === "function") {
        await removable.remove();
      }
    }
  } catch {
    // Best-effort cleanup only on browsers supporting handle.remove()
  }
}

/**
 * Must be called immediately inside a user click gesture (before slow async
 * canvas rendering or ZIP packaging) so `showSaveFilePicker` never loses user
 * activation. Falls back seamlessly to browser download on unsupported browsers.
 */
export async function pickSaveTarget(
  suggestedName: string,
  options?: PickSaveTargetOptions
): Promise<SaveTarget> {
  const safeName = sanitizeSuggestedFilename(suggestedName);
  const expectedExt = extractExtension(safeName);
  const askLocation = options?.askLocation ?? true;
  if (!askLocation || !isSaveFilePickerSupported()) {
    return { status: "download", filename: safeName };
  }

  const win = window as WindowWithSaveFilePicker;
  if (typeof win.showSaveFilePicker !== "function") {
    return { status: "download", filename: safeName };
  }

  try {
    const types = inferPickerTypes(safeName);
    const handle = await win.showSaveFilePicker({
      id: options?.pickerId ?? "kada-export",
      suggestedName: safeName,
      ...(types ? { types, excludeAcceptAllOption: true } : {}),
    });
    const resolvedName = handle.name || safeName;
    return {
      status: "handle",
      handle,
      filename: resolvedName,
      fallbackFilename: ensureFilenameExtension(resolvedName, expectedExt),
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { status: "cancelled" };
    }
    return { status: "download", filename: safeName };
  }
}

function downloadBlobInBrowser(blob: Blob, filename: string): SaveWriteResult {
  const typedBlob = normalizeBlobMimeForFilename(blob, filename);
  const url = URL.createObjectURL(typedBlob);
  triggerBrowserDownload(url, filename);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { method: "download", filename };
}

export async function writeBlobToSaveTarget(
  target: ActiveSaveTarget,
  blob: Blob
): Promise<SaveWriteResult> {
  if (!blob || blob.size === 0) {
    await discardUnusedSaveTarget(target);
    throw new Error("导出文件为空，请重试");
  }

  if (target.status === "handle") {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.byteLength === 0) {
      await discardUnusedSaveTarget(target);
      throw new Error("导出文件为空，请重试");
    }

    let writable: FileSystemWritableFileStream | null = null;
    try {
      writable = await target.handle.createWritable();
      await writable.write(bytes);
      await writable.close();
      return { method: "picker", filename: target.filename };
    } catch {
      if (writable) {
        await writable.abort().catch(() => {});
      }
      await discardUnusedSaveTarget(target);
      const fallbackBlob = new Blob([bytes.slice()], {
        type: blob.type || MIME_BY_EXT[extractExtension(target.fallbackFilename)] || "",
      });
      return downloadBlobInBrowser(fallbackBlob, target.fallbackFilename);
    }
  }

  return downloadBlobInBrowser(blob, target.filename);
}

export async function saveUrlWithSavePicker(
  url: string,
  suggestedName: string,
  options?: PickSaveTargetOptions
): Promise<{ readonly status: "cancelled" } | ({ readonly status: "saved" } & SaveWriteResult)> {
  const target = await pickSaveTarget(suggestedName, options);
  if (target.status === "cancelled") {
    return { status: "cancelled" };
  }
  if (target.status === "download") {
    triggerBrowserDownload(url, target.filename);
    return { status: "saved", method: "download", filename: target.filename };
  }

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const written = await writeBlobToSaveTarget(target, blob);
    return { status: "saved", ...written };
  } catch {
    await discardUnusedSaveTarget(target);
    triggerBrowserDownload(url, target.fallbackFilename);
    return { status: "saved", method: "download", filename: target.fallbackFilename };
  }
}

"use client";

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
      ...(types ? { types } : {}),
    });
    return {
      status: "handle",
      handle,
      filename: handle.name || safeName,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { status: "cancelled" };
    }
    return { status: "download", filename: safeName };
  }
}

export async function writeBlobToSaveTarget(
  target: ActiveSaveTarget,
  blob: Blob
): Promise<SaveWriteResult> {
  if (target.status === "handle") {
    const writable = await target.handle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => {});
      throw err;
    }
    return { method: "picker", filename: target.filename };
  }

  const url = URL.createObjectURL(blob);
  triggerBrowserDownload(url, target.filename);
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return { method: "download", filename: target.filename };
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
    triggerBrowserDownload(url, target.filename);
    return { status: "saved", method: "download", filename: target.filename };
  }
}

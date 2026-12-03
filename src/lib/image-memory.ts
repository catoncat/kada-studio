"use client";

import { useEffect, useState } from "react";

export const BLOB_REF_PREFIX = "kada-blob://";

interface ManagedBlobEntry {
  id: string;
  blob: Blob;
  objectUrl: string;
}

const urlToEntry = new Map<string, ManagedBlobEntry>();
const idToEntry = new Map<string, ManagedBlobEntry>();
const thumbCache = new Map<string, string>();
const inflightThumbs = new Map<string, Promise<string>>();

let thumbRunning = 0;
const THUMB_CONCURRENCY = 2;
const thumbQueue: Array<() => void> = [];

function runWithThumbSlot<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      thumbRunning += 1;
      task()
        .then(resolve, reject)
        .finally(() => {
          thumbRunning -= 1;
          const next = thumbQueue.shift();
          if (next) next();
        });
    };
    if (thumbRunning < THUMB_CONCURRENCY) start();
    else thumbQueue.push(start);
  });
}

function createBlobId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function dataUrlToBlobSync(dataUrl: string): Blob | null {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(dataUrl);
  if (!match) return null;
  const mime = match[1] || "image/png";
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || "";
  try {
    if (!isBase64) {
      return new Blob([decodeURIComponent(payload)], { type: mime });
    }
    const binary = atob(payload);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

export function registerManagedBlob(blob: Blob, existingId?: string): string {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return "";
  }
  if (existingId) {
    const existing = idToEntry.get(existingId);
    if (existing) return existing.objectUrl;
  }
  const id = existingId || createBlobId();
  const objectUrl = URL.createObjectURL(blob);
  const entry: ManagedBlobEntry = { id, blob, objectUrl };
  urlToEntry.set(objectUrl, entry);
  idToEntry.set(id, entry);
  return objectUrl;
}

/**
 * Converts a large data:image/... URL into a lightweight browser blob: ObjectURL
 * so React state and DOM attributes never hold multi-megabyte Base64 strings.
 */
export function promoteImageUrlToObjectUrl(url?: string): string {
  if (!url) return "";
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return url;
  }
  if (!url.startsWith("data:image/")) return url;
  // Keep tiny inline icons/SVGs as-is; promote real raster photos (> 32KB)
  if (url.length < 32_768) return url;
  const blob = dataUrlToBlobSync(url);
  if (!blob) return url;
  return registerManagedBlob(blob);
}

export function getManagedBlobEntry(url?: string): ManagedBlobEntry | undefined {
  if (!url) return undefined;
  return urlToEntry.get(url);
}

export function getManagedObjectUrlById(id: string): string | undefined {
  return idToEntry.get(id)?.objectUrl;
}

export function isBlobRef(value?: string): boolean {
  return Boolean(value && value.startsWith(BLOB_REF_PREFIX));
}

export function extractBlobRefId(value: string): string {
  return value.slice(BLOB_REF_PREFIX.length);
}

export function makeBlobRef(id: string): string {
  return `${BLOB_REF_PREFIX}${id}`;
}

export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Generates and caches a compact JPEG thumbnail ObjectURL (maxSide <= 360px, ~15-25KB)
 * so filmstrips and grids never decode dozens of 4K bitmaps (32MB each) into GPU memory.
 */
export function getThumbnailUrl(src: string, maxSide = 360): Promise<string> {
  if (!src) return Promise.resolve("");
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return Promise.resolve(src);
  }
  // Static public preset thumbnails are already lightweight JPEGs.
  if (!src.startsWith("blob:") && !src.startsWith("data:image/")) {
    return Promise.resolve(src);
  }
  const cacheKey = `${maxSide}:${src}`;
  const cached = thumbCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const existing = inflightThumbs.get(cacheKey);
  if (existing) return existing;

  const promise = runWithThumbSlot(
    () =>
      new Promise<string>((resolve) => {
        const img = new Image();
        img.decoding = "async";
        img.onload = () => {
          const nw = img.naturalWidth || img.width;
          const nh = img.naturalHeight || img.height;
          if (!nw || !nh || Math.max(nw, nh) <= maxSide) {
            thumbCache.set(cacheKey, src);
            resolve(src);
            return;
          }
          const scale = maxSide / Math.max(nw, nh);
          const tw = Math.max(1, Math.round(nw * scale));
          const th = Math.max(1, Math.round(nh * scale));
          const canvas = document.createElement("canvas");
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            releaseCanvas(canvas);
            resolve(src);
            return;
          }
          ctx.fillStyle = "#141416";
          ctx.fillRect(0, 0, tw, th);
          ctx.drawImage(img, 0, 0, tw, th);
          canvas.toBlob(
            (blob) => {
              releaseCanvas(canvas);
              if (blob) {
                const thumbUrl = URL.createObjectURL(blob);
                thumbCache.set(cacheKey, thumbUrl);
                resolve(thumbUrl);
              } else {
                resolve(src);
              }
            },
            "image/jpeg",
            0.78
          );
        };
        img.onerror = () => resolve(src);
        img.src = src;
      })
  ).finally(() => {
    inflightThumbs.delete(cacheKey);
  });

  inflightThumbs.set(cacheKey, promise);
  return promise;
}

export function useThumbnailUrl(src?: string, maxSide = 360): string {
  const isManagedOrData = Boolean(
    src && (src.startsWith("blob:") || src.startsWith("data:image/"))
  );
  const cacheKey = isManagedOrData && src ? `${maxSide}:${src}` : "";
  const cached = cacheKey ? thumbCache.get(cacheKey) : undefined;
  const [asyncResult, setAsyncResult] = useState<{ key: string; url: string } | null>(null);

  useEffect(() => {
    if (!src || !isManagedOrData || cached) return;
    let cancelled = false;
    void getThumbnailUrl(src, maxSide).then((url) => {
      if (!cancelled) {
        setAsyncResult({ key: cacheKey, url });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [src, isManagedOrData, cached, maxSide, cacheKey]);

  if (!src) return "";
  if (!isManagedOrData) return src;
  if (cached) return cached;
  return asyncResult?.key === cacheKey ? asyncResult.url : "";
}

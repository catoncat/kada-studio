"use client";

import { useEffect, useState } from "react";

export const BLOB_REF_PREFIX = "kada-blob://";

export interface ManagedBlobEntry {
  id: string;
  blob: Blob;
  objectUrl: string;
  size: number;
  lastAccessedAt: number;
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
    if (existing) {
      existing.lastAccessedAt = Date.now();
      return existing.objectUrl;
    }
  }
  const id = existingId || createBlobId();
  const objectUrl = URL.createObjectURL(blob);
  const entry: ManagedBlobEntry = {
    id,
    blob,
    objectUrl,
    size: blob.size,
    lastAccessedAt: Date.now(),
  };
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
  const entry = urlToEntry.get(url);
  if (entry) {
    entry.lastAccessedAt = Date.now();
  }
  return entry;
}

export function getManagedObjectUrlById(id: string): string | undefined {
  const entry = idToEntry.get(id);
  if (!entry) return undefined;
  entry.lastAccessedAt = Date.now();
  return entry.objectUrl;
}

const DEFAULT_MANAGED_BLOB_BUDGET_BYTES = 256 * 1024 * 1024;
const UNMANAGED_BLOB_EXPIRED_MESSAGE = "原片缓存已失效，请重新选择该照片";

export async function ensureOwnedManagedBlob(url: string): Promise<string> {
  if (!url) return "";
  if (getManagedBlobEntry(url)) return url;
  if (url.startsWith("data:image/")) {
    const blob = dataUrlToBlobSync(url);
    if (!blob) return url;
    return registerManagedBlob(blob) || url;
  }
  if (url.startsWith("blob:")) {
    let blob: Blob;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      blob = await res.blob();
    } catch (error) {
      throw new Error(UNMANAGED_BLOB_EXPIRED_MESSAGE, { cause: error });
    }
    return registerManagedBlob(blob) || url;
  }
  return url;
}

export function releaseManagedBlobById(id: string): boolean {
  const entry = idToEntry.get(id);
  if (!entry) return false;
  idToEntry.delete(id);
  urlToEntry.delete(entry.objectUrl);
  const canRevoke = typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function";
  const thumbSuffix = `:${entry.objectUrl}`;
  for (const [key, thumbUrl] of Array.from(thumbCache.entries())) {
    if (!key.endsWith(thumbSuffix)) continue;
    thumbCache.delete(key);
    if (canRevoke && thumbUrl !== entry.objectUrl && thumbUrl.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(thumbUrl);
      } catch {
        // ignore
      }
    }
  }
  if (canRevoke) {
    try {
      URL.revokeObjectURL(entry.objectUrl);
    } catch {
      // ignore
    }
  }
  return true;
}

export function evictManagedBlobsOverBudget(options: {
  readonly persistedIds: ReadonlySet<string>;
  readonly pinnedIds?: ReadonlySet<string>;
  readonly budgetBytes?: number;
}): readonly string[] {
  const budgetBytes = options.budgetBytes ?? DEFAULT_MANAGED_BLOB_BUDGET_BYTES;
  let totalBytes = 0;
  for (const entry of idToEntry.values()) {
    totalBytes += entry.size;
  }
  if (totalBytes <= budgetBytes) return [];

  const candidates: ManagedBlobEntry[] = [];
  for (const entry of idToEntry.values()) {
    if (!options.persistedIds.has(entry.id)) continue;
    if (options.pinnedIds?.has(entry.id)) continue;
    candidates.push(entry);
  }
  candidates.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);

  const evicted: string[] = [];
  for (const candidate of candidates) {
    if (totalBytes <= budgetBytes) break;
    if (releaseManagedBlobById(candidate.id)) {
      totalBytes -= candidate.size;
      evicted.push(candidate.id);
    }
  }
  return evicted;
}

export function getManagedBlobStats(): { readonly count: number; readonly totalBytes: number } {
  let totalBytes = 0;
  for (const entry of idToEntry.values()) {
    totalBytes += entry.size;
  }
  return { count: idToEntry.size, totalBytes };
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

function renderImageToThumbnailBlob(
  img: HTMLImageElement,
  maxSide: number,
  onDone: (blob: Blob | null) => void,
): void {
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) {
    onDone(null);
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
    onDone(null);
    return;
  }
  try {
    ctx.fillStyle = "#141416";
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(img, 0, 0, tw, th);
    canvas.toBlob(
      (blob) => {
        releaseCanvas(canvas);
        onDone(blob);
      },
      "image/jpeg",
      0.78
    );
  } catch {
    releaseCanvas(canvas);
    onDone(null);
  }
}

/**
 * Seeds the thumbnail cache from an already-decoded HTMLImageElement so newly uploaded
 * photos appear immediately without a second full-resolution decode.
 */
export function primeThumbnailFromImage(
  src: string,
  img: HTMLImageElement,
  maxSide = 180,
): void {
  if (!src || typeof document === "undefined") return;
  if (!src.startsWith("blob:") && !src.startsWith("data:image/")) return;
  const cacheKey = `${maxSide}:${src}`;
  if (thumbCache.has(cacheKey) || inflightThumbs.has(cacheKey)) return;
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) return;
  if (Math.max(nw, nh) <= maxSide) {
    thumbCache.set(cacheKey, src);
    return;
  }
  const pending = new Promise<string>((resolve) => {
    renderImageToThumbnailBlob(img, maxSide, (blob) => {
      if (blob) {
        const thumbUrl = URL.createObjectURL(blob);
        thumbCache.set(cacheKey, thumbUrl);
        resolve(thumbUrl);
      } else {
        resolve(src);
      }
    });
  }).finally(() => {
    inflightThumbs.delete(cacheKey);
  });
  inflightThumbs.set(cacheKey, pending);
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
          if (!nw || !nh) {
            resolve(src);
            return;
          }
          if (Math.max(nw, nh) <= maxSide) {
            thumbCache.set(cacheKey, src);
            resolve(src);
            return;
          }
          renderImageToThumbnailBlob(img, maxSide, (blob) => {
            if (blob) {
              const thumbUrl = URL.createObjectURL(blob);
              thumbCache.set(cacheKey, thumbUrl);
              resolve(thumbUrl);
            } else {
              resolve(src);
            }
          });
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
    void getThumbnailUrl(src, maxSide)
      .then((url) => {
        if (!cancelled) {
          setAsyncResult({ key: cacheKey, url });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAsyncResult({ key: cacheKey, url: src });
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

/* -------------------------------------------------------------------------- */
/* Full-Resolution On-Demand ObjectURL LRU Cache (Zero-Copy Order Folders)     */
/* -------------------------------------------------------------------------- */

const MAX_FULL_RES_CACHE = 8;
const fullResLru = new Map<string, string>(); // key -> blob: ObjectURL (insertion order = LRU)

export function getCachedFullResUrl(key: string): string | undefined {
  const existing = fullResLru.get(key);
  if (!existing) return undefined;
  // Refresh recency
  fullResLru.delete(key);
  fullResLru.set(key, existing);
  return existing;
}

export function setCachedFullResUrl(key: string, blob: Blob): string {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return "";
  }
  const prev = fullResLru.get(key);
  if (prev) {
    fullResLru.delete(key);
    try {
      URL.revokeObjectURL(prev);
    } catch {
      // ignore
    }
  }
  const objectUrl = URL.createObjectURL(blob);
  fullResLru.set(key, objectUrl);
  while (fullResLru.size > MAX_FULL_RES_CACHE) {
    const oldestKey = fullResLru.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestUrl = fullResLru.get(oldestKey);
    fullResLru.delete(oldestKey);
    if (oldestUrl) {
      try {
        URL.revokeObjectURL(oldestUrl);
      } catch {
        // ignore
      }
    }
  }
  return objectUrl;
}

export function clearFullResCache(): void {
  for (const url of fullResLru.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  fullResLru.clear();
}

export async function createThumbnailFromFile(
  file: File,
  maxSide = 320
): Promise<{ width: number; height: number; thumbBlob: Blob | null }> {
  if (typeof document === "undefined") {
    return { width: 0, height: 0, thumbBlob: null };
  }

  if (typeof createImageBitmap === "function") {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      const nw = bitmap.width || 0;
      const nh = bitmap.height || 0;
      if (!nw || !nh) {
        return { width: nw, height: nh, thumbBlob: null };
      }
      const scale = Math.min(1, maxSide / Math.max(nw, nh));
      const tw = Math.max(1, Math.round(nw * scale));
      const th = Math.max(1, Math.round(nh * scale));
      const canvas = document.createElement("canvas");
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        releaseCanvas(canvas);
        return { width: nw, height: nh, thumbBlob: null };
      }
      ctx.fillStyle = "#141416";
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(bitmap, 0, 0, tw, th);
      const thumbBlob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((blob) => resolve(blob), "image/webp", 0.78);
      }).then((b) =>
        b
          ? b
          : new Promise<Blob | null>((resolve) => {
              canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.78);
            })
      );
      releaseCanvas(canvas);
      return { width: nw, height: nh, thumbBlob };
    } catch {
      // fall through to Image fallback
    } finally {
      try {
        bitmap?.close();
      } catch {
        // ignore
      }
    }
  }

  // Fallback for formats/environments where createImageBitmap fails
  return new Promise((resolve) => {
    if (typeof URL === "undefined" || typeof Image === "undefined") {
      resolve({ width: 0, height: 0, thumbBlob: null });
      return;
    }
    const tempUrl = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      const nw = img.naturalWidth || img.width || 0;
      const nh = img.naturalHeight || img.height || 0;
      const scale = nw && nh ? Math.min(1, maxSide / Math.max(nw, nh)) : 1;
      const tw = Math.max(1, Math.round((nw || maxSide) * scale));
      const th = Math.max(1, Math.round((nh || maxSide) * scale));
      const canvas = document.createElement("canvas");
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        releaseCanvas(canvas);
        URL.revokeObjectURL(tempUrl);
        resolve({ width: nw, height: nh, thumbBlob: null });
        return;
      }
      ctx.fillStyle = "#141416";
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(img, 0, 0, tw, th);
      canvas.toBlob(
        (blob) => {
          releaseCanvas(canvas);
          URL.revokeObjectURL(tempUrl);
          resolve({ width: nw, height: nh, thumbBlob: blob });
        },
        "image/jpeg",
        0.78
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(tempUrl);
      resolve({ width: 0, height: 0, thumbBlob: null });
    };
    img.src = tempUrl;
  });
}

export async function createThumbnailDataUrlFromUrl(
  src: string,
  maxSide = 320
): Promise<string> {
  if (!src || typeof document === "undefined" || typeof Image === "undefined") {
    return "";
  }
  return new Promise<string>((resolve) => {
    const img = new Image();
    if (!src.startsWith("data:") && !src.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.decoding = "async";
    img.onload = () => {
      const nw = img.naturalWidth || img.width || 0;
      const nh = img.naturalHeight || img.height || 0;
      if (!nw || !nh) {
        resolve("");
        return;
      }
      const scale = Math.min(1, maxSide / Math.max(nw, nh));
      const tw = Math.max(1, Math.round(nw * scale));
      const th = Math.max(1, Math.round(nh * scale));
      const canvas = document.createElement("canvas");
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        releaseCanvas(canvas);
        resolve("");
        return;
      }
      ctx.fillStyle = "#141416";
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(img, 0, 0, tw, th);
      try {
        const out = canvas.toDataURL("image/jpeg", 0.72);
        releaseCanvas(canvas);
        resolve(out);
      } catch {
        releaseCanvas(canvas);
        resolve("");
      }
    };
    img.onerror = () => resolve("");
    img.src = src;
  });
}

export function useResolvedImageUrl(
  key: string | undefined,
  fallbackUrl: string | undefined,
  resolver: (key?: string, fallback?: string) => Promise<string>,
  needsResolve = Boolean(key)
): string {
  const [resolved, setResolved] = useState<{ key: string; url: string } | null>(null);

  useEffect(() => {
    if (!key || !needsResolve) return;
    let cancelled = false;
    void resolver(key, fallbackUrl).then((url) => {
      if (!cancelled && url) {
        setResolved({ key, url });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [key, fallbackUrl, resolver, needsResolve]);

  if (!needsResolve) return fallbackUrl || "";
  if (key && resolved?.key === key) return resolved.url;
  return fallbackUrl || "";
}

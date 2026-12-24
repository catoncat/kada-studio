import {
  DEFAULT_KADA_SETTINGS,
  WORKSPACE_FOLDER_NAME,
  type AspectRatioOption,
  type AutoSaveSubfolderMode,
  type CustomCommercialTheme,
  type CustomCommercialThemeVariant,
  type DeliverableCard,
  type GenerationJob,
  type KadaSessionSnapshot,
  type KadaSettings,
  type KadaThemeBundleFile,
  type OutputFormatOption,
  type PoseTag,
  type RawPhotoItem,
  type ThemeIntentMode,
  type WorkspaceId,
} from "@/types/kada";
import { ensurePortableImageDataUrl } from "@/lib/ai-client";
import { blobHasNonDefaultOrientation } from "@/lib/direct-assets";
import { computeSafeCanvasSize } from "@/lib/engines/_shared";
import { resolutionTierForSize } from "@/lib/image-output";
import { AUTO_IMAGE_MODEL_ID, is4kModelVariant } from "@/lib/model-routing";
import {
  createThumbnailFromFile,
  dataUrlToBlobSync,
  extractBlobRefId,
  getManagedBlobEntry,
  getManagedObjectUrlById,
  isBlobRef,
  makeBlobRef,
  promoteImageUrlToObjectUrl,
  registerManagedBlob,
  releaseCanvas,
} from "@/lib/image-memory";

const DB_NAME = "kada_studio_db";
const DB_VERSION = 4;

export const SESSION_STORE_NAME = "kada_session_v1";
export const IMAGE_BLOBS_STORE_NAME = "kada_image_blobs_v1";
export const CUSTOM_THEMES_STORE_NAME = "kada_custom_themes_v1";
export const DIR_HANDLES_STORE_NAME = "kada_dir_handles_v1";
export const FILE_HANDLES_STORE_NAME = "kada_file_handles_v1";
export const SETTINGS_STORAGE_KEY = "kada_settings_v1";
export const JOBS_STORE_NAME = "kada_jobs_v1";
export const MAX_PERSISTED_SCRATCH_ITEMS = 30;

const persistedBlobIdsByAccount = new Map<string, Set<string>>();

function getPersistedBlobSet(accountId: string): Set<string> {
  let set = persistedBlobIdsByAccount.get(accountId);
  if (!set) {
    set = new Set<string>();
    persistedBlobIdsByAccount.set(accountId, set);
  }
  return set;
}

export const MAX_PERSISTED_DELIVERABLES = 80;

export type DirHandleSlot = "output" | "watch";

interface ExtendedDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?: (descriptor?: {
    mode?: "read" | "readwrite";
  }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: {
    mode?: "read" | "readwrite";
  }) => Promise<PermissionState>;
  values?: () => AsyncIterable<FileSystemHandle>;
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: "read" | "readwrite";
  }) => Promise<FileSystemDirectoryHandle>;
}

const accountDatabases = new Map<string, Promise<IDBDatabase>>();

function openKadaDb(accountId: string): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  const existing = accountDatabases.get(accountId);
  if (existing) return existing;

  const dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(`${DB_NAME}:${accountId}`, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SESSION_STORE_NAME)) {
        db.createObjectStore(SESSION_STORE_NAME, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(CUSTOM_THEMES_STORE_NAME)) {
        db.createObjectStore(CUSTOM_THEMES_STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(DIR_HANDLES_STORE_NAME)) {
        db.createObjectStore(DIR_HANDLES_STORE_NAME, { keyPath: "slot" });
      }
      if (!db.objectStoreNames.contains(FILE_HANDLES_STORE_NAME)) {
        db.createObjectStore(FILE_HANDLES_STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(IMAGE_BLOBS_STORE_NAME)) {
        db.createObjectStore(IMAGE_BLOBS_STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(JOBS_STORE_NAME)) {
        db.createObjectStore(JOBS_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        accountDatabases.delete(accountId);
      };
      db.onclose = () => {
        accountDatabases.delete(accountId);
      };
      resolve(db);
    };
    req.onerror = () => {
      accountDatabases.delete(accountId);
      reject(req.error || new Error("打开 KADA IndexedDB 失败"));
    };
    req.onblocked = () => {
      accountDatabases.delete(accountId);
      reject(new Error("打开 KADA IndexedDB 被阻塞"));
    };
  });

  accountDatabases.set(accountId, dbPromise);
  return dbPromise;
}

function dehydrateImageField(
  url: string | undefined,
  pendingBlobs: Map<string, Blob>,
  persistedSet: Set<string>
): string | undefined {
  if (!url) return url;
  if (isBlobRef(url)) return url;
  const managed = getManagedBlobEntry(url);
  if (managed) {
    if (!persistedSet.has(managed.id)) {
      pendingBlobs.set(managed.id, managed.blob);
    }
    return makeBlobRef(managed.id);
  }
  if (url.startsWith("data:image/") && url.length >= 32_768) {
    const blob = dataUrlToBlobSync(url);
    if (blob) {
      const objectUrl = registerManagedBlob(blob);
      const entry = getManagedBlobEntry(objectUrl);
      if (entry) {
        if (!persistedSet.has(entry.id)) {
          pendingBlobs.set(entry.id, entry.blob);
        }
        return makeBlobRef(entry.id);
      }
    }
  }
  return url;
}

function collectBlobRefIds(snapshot: KadaSessionSnapshot): Set<string> {
  const ids = new Set<string>();
  const add = (value?: string) => {
    if (value && isBlobRef(value)) ids.add(extractBlobRefId(value));
  };
  for (const raw of snapshot.rawPool) add(raw.dataUrl);
  add(snapshot.identityCard?.face?.dataUrl);
  add(snapshot.identityCard?.side?.dataUrl);
  add(snapshot.identityCard?.full?.dataUrl);
  for (const card of snapshot.deliverables) {
    add(card.originFaceUrl);
    add(card.compareBaseUrl);
    for (const rev of card.revisions) {
      add(rev.dataUrl);
      add(rev.inputDataUrl);
      add(rev.recipe?.referenceUrl);
    }
  }
  for (const card of snapshot.scratchDeliverables ?? []) {
    add(card.originFaceUrl);
    add(card.compareBaseUrl);
    for (const rev of card.revisions) {
      add(rev.dataUrl);
      add(rev.inputDataUrl);
      add(rev.recipe?.referenceUrl);
    }
  }
  return ids;
}

function rehydrateImageField(
  url: string | undefined,
  loadedBlobs: Map<string, Blob>
): string | undefined {
  if (!url) return url;
  if (isBlobRef(url)) {
    const id = extractBlobRefId(url);
    const existing = getManagedObjectUrlById(id);
    if (existing) return existing;
    const blob = loadedBlobs.get(id);
    if (blob) return registerManagedBlob(blob, id);
    return "";
  }
  if (url.startsWith("data:image/") && url.length >= 32_768) {
    return promoteImageUrlToObjectUrl(url);
  }
  return url;
}

export async function saveKadaSession(
  accountId: string,
  snapshot: KadaSessionSnapshot
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb(accountId);
  const persistedSet = getPersistedBlobSet(accountId);
  const pendingBlobs = new Map<string, Blob>();
  const dehydrate = (url?: string) => dehydrateImageField(url, pendingBlobs, persistedSet);

  const dehydrateCard = (card: DeliverableCard, evictToDisk: boolean): DeliverableCard => ({
    ...card,
    originFaceUrl: evictToDisk ? undefined : dehydrate(card.originFaceUrl),
    compareBaseUrl: evictToDisk ? undefined : dehydrate(card.compareBaseUrl),
    revisions: card.revisions.map((rev) => {
      const canEvict = evictToDisk && Boolean(rev.diskSaved);
      return {
        ...rev,
        dataUrl: canEvict ? "" : dehydrate(rev.dataUrl) || "",
        inputDataUrl: canEvict ? undefined : dehydrate(rev.inputDataUrl),
        recipe:
          !canEvict && rev.recipe?.referenceUrl
            ? { ...rev.recipe, referenceUrl: dehydrate(rev.recipe.referenceUrl) }
            : rev.recipe,
      };
    }),
  });

  // Keep ALL order deliverable cards in metadata: cards beyond MAX_PERSISTED_DELIVERABLES
  // that have been written to disk drop their full Blob (retaining thumbDataUrl + diskSaved).
  const trimmedDeliverables: DeliverableCard[] = [];
  let nonEvictedCount = 0;
  for (let i = 0; i < snapshot.deliverables.length; i++) {
    const card = snapshot.deliverables[i];
    const hasDiskSaved = card.revisions.some((r) => Boolean(r.diskSaved));
    if (i < MAX_PERSISTED_DELIVERABLES) {
      trimmedDeliverables.push(dehydrateCard(card, false));
      nonEvictedCount += 1;
    } else if (hasDiskSaved) {
      trimmedDeliverables.push(dehydrateCard(card, true));
    } else if (nonEvictedCount < MAX_PERSISTED_DELIVERABLES) {
      trimmedDeliverables.push(dehydrateCard(card, false));
      nonEvictedCount += 1;
    }
  }

  const trimmedScratchDeliverables: DeliverableCard[] = (
    snapshot.scratchDeliverables ?? []
  )
    .slice(0, MAX_PERSISTED_SCRATCH_ITEMS)
    .map((card) => dehydrateCard(card, false));

  // External loose raw photos keep blobs capped; zero-copy folder photos only store lightweight 320px thumbs.
  const dehydratedRawPool: RawPhotoItem[] = snapshot.rawPool.map((raw) => ({
    ...raw,
    dataUrl: dehydrate(raw.dataUrl) || "",
  }));

  const dehydratedIdentityCard = snapshot.identityCard
    ? {
        face: snapshot.identityCard.face
          ? {
              ...snapshot.identityCard.face,
              dataUrl: dehydrate(snapshot.identityCard.face.dataUrl) || "",
            }
          : undefined,
        side: snapshot.identityCard.side
          ? {
              ...snapshot.identityCard.side,
              dataUrl: dehydrate(snapshot.identityCard.side.dataUrl) || "",
            }
          : undefined,
        full: snapshot.identityCard.full
          ? {
              ...snapshot.identityCard.full,
              dataUrl: dehydrate(snapshot.identityCard.full.dataUrl) || "",
            }
          : undefined,
      }
    : {};

  // Store each new image Blob independently so session metadata stays tiny (< 50KB)
  // and never hits Chrome's structured-clone size limit or OOMs on 4K batches.
  for (const [id, blob] of pendingBlobs) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAGE_BLOBS_STORE_NAME, "readwrite");
      tx.objectStore(IMAGE_BLOBS_STORE_NAME).put({
        id,
        blob,
        updatedAt: Date.now(),
      });
      tx.oncomplete = () => {
        persistedSet.add(id);
        resolve();
      };
      tx.onerror = () =>
        reject(tx.error ?? new Error("IndexedDB 图片二进制写入失败"));
      tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB 图片写入事务中止"));
    });
  }

  const record = {
    key: "active_order",
    sessionId: snapshot.sessionId,
    orderName: snapshot.orderName,
    hasOrderDir: snapshot.hasOrderDir,
    isWatching: snapshot.isWatching,
    rawPool: dehydratedRawPool,
    identityCard: dehydratedIdentityCard,
    deliverables: trimmedDeliverables,
    scratchDeliverables: trimmedScratchDeliverables,
    updatedAt: Date.now(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SESSION_STORE_NAME, "readwrite");
    tx.objectStore(SESSION_STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB 会话快照写入失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function loadKadaSession(accountId: string): Promise<KadaSessionSnapshot | null> {
  try {
    const db = await openKadaDb(accountId);
    const row = await new Promise<
      (KadaSessionSnapshot & { key: string }) | undefined
    >((resolve, reject) => {
      const tx = db.transaction(SESSION_STORE_NAME, "readonly");
      const req = tx.objectStore(SESSION_STORE_NAME).get("active_order");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("读取会话快照失败"));
      tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB 读取事务中止"));
    });
    if (!row) return null;

    const snapshot: KadaSessionSnapshot = {
      sessionId: typeof row.sessionId === "string" ? row.sessionId : undefined,
      orderName: typeof row.orderName === "string" ? row.orderName : "",
      hasOrderDir: Boolean(row.hasOrderDir),
      isWatching: Boolean(row.isWatching),
      rawPool: Array.isArray(row.rawPool) ? row.rawPool : [],
      identityCard: row.identityCard || {},
      deliverables: Array.isArray(row.deliverables) ? row.deliverables : [],
      scratchDeliverables: Array.isArray(row.scratchDeliverables)
        ? row.scratchDeliverables
        : [],
      updatedAt: row.updatedAt || Date.now(),
    };

    const neededIds = collectBlobRefIds(snapshot);
    const loadedBlobs = new Map<string, Blob>();
    const persistedSet = getPersistedBlobSet(accountId);

    if (neededIds.size > 0 && db.objectStoreNames.contains(IMAGE_BLOBS_STORE_NAME)) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(IMAGE_BLOBS_STORE_NAME, "readonly");
        const store = tx.objectStore(IMAGE_BLOBS_STORE_NAME);
        for (const id of neededIds) {
          if (getManagedObjectUrlById(id)) {
            persistedSet.add(id);
            continue;
          }
          const req = store.get(id);
          req.onsuccess = () => {
            const found = req.result as { id: string; blob?: Blob } | undefined;
            if (found?.blob instanceof Blob) {
              loadedBlobs.set(id, found.blob);
              persistedSet.add(id);
            }
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    }

    const rehydrate = (url?: string) => rehydrateImageField(url, loadedBlobs);

    const rehydrateCard = (card: DeliverableCard): DeliverableCard => ({
      ...card,
      originFaceUrl: rehydrate(card.originFaceUrl),
      compareBaseUrl: rehydrate(card.compareBaseUrl),
      revisions: card.revisions.map((rev) => ({
        ...rev,
        dataUrl: rehydrate(rev.dataUrl) || "",
        inputDataUrl: rehydrate(rev.inputDataUrl),
        recipe: rev.recipe?.referenceUrl
          ? { ...rev.recipe, referenceUrl: rehydrate(rev.recipe.referenceUrl) }
          : rev.recipe,
      })),
    });

    return {
      sessionId: snapshot.sessionId,
      orderName: snapshot.orderName,
      hasOrderDir: snapshot.hasOrderDir,
      isWatching: snapshot.isWatching,
      rawPool: snapshot.rawPool.map((raw) => ({
        ...raw,
        dataUrl: rehydrate(raw.dataUrl) || "",
      })),
      identityCard: snapshot.identityCard
        ? {
            face: snapshot.identityCard.face
              ? {
                  ...snapshot.identityCard.face,
                  dataUrl: rehydrate(snapshot.identityCard.face.dataUrl) || "",
                }
              : undefined,
            side: snapshot.identityCard.side
              ? {
                  ...snapshot.identityCard.side,
                  dataUrl: rehydrate(snapshot.identityCard.side.dataUrl) || "",
                }
              : undefined,
            full: snapshot.identityCard.full
              ? {
                  ...snapshot.identityCard.full,
                  dataUrl: rehydrate(snapshot.identityCard.full.dataUrl) || "",
                }
              : undefined,
          }
        : {},
      deliverables: snapshot.deliverables.map(rehydrateCard),
      scratchDeliverables: (snapshot.scratchDeliverables ?? []).map(rehydrateCard),
      updatedAt: snapshot.updatedAt,
    };
  } catch {
    return null;
  }
}

export async function clearKadaSession(accountId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb(accountId);
  persistedBlobIdsByAccount.delete(accountId);
  const storeNames = [SESSION_STORE_NAME];
  if (db.objectStoreNames.contains(IMAGE_BLOBS_STORE_NAME)) {
    storeNames.push(IMAGE_BLOBS_STORE_NAME);
  }
  if (db.objectStoreNames.contains(FILE_HANDLES_STORE_NAME)) {
    storeNames.push(FILE_HANDLES_STORE_NAME);
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeNames, "readwrite");
    tx.objectStore(SESSION_STORE_NAME).delete("active_order");
    if (db.objectStoreNames.contains(IMAGE_BLOBS_STORE_NAME)) {
      tx.objectStore(IMAGE_BLOBS_STORE_NAME).clear();
    }
    if (db.objectStoreNames.contains(FILE_HANDLES_STORE_NAME)) {
      tx.objectStore(FILE_HANDLES_STORE_NAME).clear();
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("清空 IndexedDB 会话失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function loadCustomThemes(accountId: string): Promise<CustomCommercialTheme[]> {
  try {
    const db = await openKadaDb(accountId);
    return await new Promise<CustomCommercialTheme[]>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_THEMES_STORE_NAME, "readonly");
      const req = tx.objectStore(CUSTOM_THEMES_STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = (req.result as CustomCommercialTheme[]) || [];
        list.sort((a, b) => b.createdAt - a.createdAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error ?? new Error("读取门店主题失败"));
      tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB 读取事务中止"));
    });
  } catch {
    return [];
  }
}

export async function putCustomTheme(
  accountId: string,
  theme: CustomCommercialTheme
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CUSTOM_THEMES_STORE_NAME, "readwrite");
    tx.objectStore(CUSTOM_THEMES_STORE_NAME).put(theme);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(
        tx.error ?? new Error("保存门店主题失败（浏览器存储配额可能已满）")
      );
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function putManyCustomThemes(
  accountId: string,
  themes: CustomCommercialTheme[]
): Promise<void> {
  if (themes.length === 0 || typeof indexedDB === "undefined") return;
  const db = await openKadaDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CUSTOM_THEMES_STORE_NAME, "readwrite");
    const store = tx.objectStore(CUSTOM_THEMES_STORE_NAME);
    for (const theme of themes) {
      store.put(theme);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(
        tx.error ?? new Error("批量导入门店主题写入失败（浏览器存储配额可能已满）")
      );
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function removeCustomThemeFromIdb(accountId: string, id: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CUSTOM_THEMES_STORE_NAME, "readwrite");
    tx.objectStore(CUSTOM_THEMES_STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("删除门店主题失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function saveDirHandle(
  accountId: string,
  slot: DirHandleSlot,
  handle: FileSystemDirectoryHandle
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DIR_HANDLES_STORE_NAME, "readwrite");
    tx.objectStore(DIR_HANDLES_STORE_NAME).put({
      slot,
      handle,
      updatedAt: Date.now(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("保存本地目录授权句柄失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function loadDirHandle(
  accountId: string,
  slot: DirHandleSlot
): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openKadaDb(accountId);
    const row = await new Promise<
      { slot: DirHandleSlot; handle: FileSystemDirectoryHandle } | undefined
    >((resolve, reject) => {
      const tx = db.transaction(DIR_HANDLES_STORE_NAME, "readonly");
      const req = tx.objectStore(DIR_HANDLES_STORE_NAME).get(slot);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("读取目录句柄失败"));
      tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB 读取事务中止"));
    });
    return row?.handle || null;
  } catch {
    return null;
  }
}

export async function clearDirHandle(accountId: string, slot: DirHandleSlot): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DIR_HANDLES_STORE_NAME, "readwrite");
    tx.objectStore(DIR_HANDLES_STORE_NAME).delete(slot);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("清理目录授权句柄失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function saveRawFileHandles(
  accountId: string,
  entries: Array<{ id: string; handle: FileSystemFileHandle }>
): Promise<void> {
  if (entries.length === 0 || typeof indexedDB === "undefined") return;
  const db = await openKadaDb(accountId);
  if (!db.objectStoreNames.contains(FILE_HANDLES_STORE_NAME)) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FILE_HANDLES_STORE_NAME, "readwrite");
    const store = tx.objectStore(FILE_HANDLES_STORE_NAME);
    const now = Date.now();
    for (const entry of entries) {
      store.put({ id: entry.id, handle: entry.handle, updatedAt: now });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("保存原图文件句柄失败"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB 事务中止"));
  });
}

export async function loadRawFileHandles(
  accountId: string
): Promise<Map<string, FileSystemFileHandle>> {
  const result = new Map<string, FileSystemFileHandle>();
  try {
    const db = await openKadaDb(accountId);
    if (!db.objectStoreNames.contains(FILE_HANDLES_STORE_NAME)) return result;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(FILE_HANDLES_STORE_NAME, "readonly");
      const req = tx.objectStore(FILE_HANDLES_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as Array<{ id?: string; handle?: FileSystemFileHandle }>) || [];
        for (const row of rows) {
          if (row?.id && row?.handle) {
            result.set(row.id, row.handle);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // ignore
  }
  return result;
}

export async function deleteRawFileHandles(
  accountId: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0 || typeof indexedDB === "undefined") return;
  try {
    const db = await openKadaDb(accountId);
    if (!db.objectStoreNames.contains(FILE_HANDLES_STORE_NAME)) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(FILE_HANDLES_STORE_NAME, "readwrite");
      const store = tx.objectStore(FILE_HANDLES_STORE_NAME);
      for (const id of ids) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // ignore
  }
}

export async function clearRawFileHandles(accountId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openKadaDb(accountId);
    if (!db.objectStoreNames.contains(FILE_HANDLES_STORE_NAME)) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(FILE_HANDLES_STORE_NAME, "readwrite");
      tx.objectStore(FILE_HANDLES_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // ignore
  }
}

const CURRENT_SETTINGS_VERSION = 6;
const CURRENT_TOOL_PREFS_VERSION = 2;
export const LOSSY_EXPORT_QUALITY = 1.0;

export function saveKadaSettings(accountId: string, settings: KadaSettings): void {
  try {
    localStorage.setItem(
      `${SETTINGS_STORAGE_KEY}:${accountId}`,
      JSON.stringify({ ...settings, settingsVersion: CURRENT_SETTINGS_VERSION })
    );
  } catch {
    // The working copy remains available if browser storage is full.
  }
}

export function loadKadaSettings(accountId: string): KadaSettings {
  const fallback = DEFAULT_KADA_SETTINGS;
  try {
    const raw = localStorage.getItem(`${SETTINGS_STORAGE_KEY}:${accountId}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<KadaSettings>;
    const version = typeof parsed.settingsVersion === "number" ? parsed.settingsVersion : 1;
    const needsV3Upgrade = version < 3;
    const needsV4Upgrade = version < 4;
    const needsV5Upgrade = version < 5;
    const needsV6Upgrade = version < CURRENT_SETTINGS_VERSION;
    const parsedSize = typeof parsed.imageOutputSize === "string" ? parsed.imageOutputSize : undefined;
    const parsedSizeTier = resolutionTierForSize(parsedSize);

    // v3 upgraded legacy accounts to 4K defaults; v4 switches default export format
    // to max-quality JPG (1.0) while keeping the internal retouch pipeline lossless PNG.
    const ratio =
      version < 2 && !parsedSize && parsed.ratio === "3:4"
        ? fallback.ratio
        : parsed.ratio ?? fallback.ratio;
    let imageOutputSize =
      needsV3Upgrade && parsedSize && parsedSizeTier !== "4K"
        ? undefined
        : parsedSize;
    if (needsV6Upgrade && ratio === "auto") {
      imageOutputSize = undefined;
    }
    const resolution = needsV3Upgrade
      ? "4K"
      : parsed.resolution ?? fallback.resolution;
    const outputFormat: OutputFormatOption = needsV4Upgrade
      ? fallback.outputFormat
      : parsed.outputFormat === "png" ||
          parsed.outputFormat === "jpg" ||
          parsed.outputFormat === "webp"
        ? parsed.outputFormat
        : fallback.outputFormat;

    let subfolderMode: AutoSaveSubfolderMode =
      parsed.autoSaveSubfolderMode === "fx" ||
      parsed.autoSaveSubfolderMode === "order-workspace" ||
      parsed.autoSaveSubfolderMode === "order" ||
      parsed.autoSaveSubfolderMode === "workspace" ||
      parsed.autoSaveSubfolderMode === "flat"
        ? parsed.autoSaveSubfolderMode
        : fallback.autoSaveSubfolderMode;
    // v5 changes the default folder layout to a single "特效" subfolder.
    // Accounts still on the old default follow the new default; accounts that
    // explicitly picked another layout keep their setting untouched.
    if (needsV5Upgrade && subfolderMode === "order-workspace") {
      subfolderMode = fallback.autoSaveSubfolderMode;
    }

    let imageModelId =
      typeof parsed.imageModelId === "string"
        ? parsed.imageModelId
        : fallback.imageModelId;
    // v6 switches accounts stuck on the old default (or broken *-4k variants) to automatic
    // resolution-aware routing so 4K defaults to the sharpest verified model.
    if (
      needsV6Upgrade &&
      (!imageModelId ||
        imageModelId === "gpt-image-2.6-flare" ||
        is4kModelVariant(imageModelId))
    ) {
      imageModelId = AUTO_IMAGE_MODEL_ID;
    }

    const loaded: KadaSettings = {
      imageModelId,
      concurrency: Math.max(1, Math.min(6, Math.round(Number(parsed.concurrency) || fallback.concurrency))),
      ratio,
      imageOutputSize,
      resolution,
      outputFormat,
      askExportLocation:
        typeof parsed.askExportLocation === "boolean"
          ? parsed.askExportLocation
          : fallback.askExportLocation,
      canvasBg: parsed.canvasBg ?? fallback.canvasBg,
      autoSaveToDisk: parsed.autoSaveToDisk ?? fallback.autoSaveToDisk,
      autoSaveSubfolderMode: subfolderMode,
      settingsVersion: CURRENT_SETTINGS_VERSION,
    };
    if (needsV6Upgrade) {
      saveKadaSettings(accountId, loaded);
    }
    return loaded;
  } catch {
    return fallback;
  }
}

export function saveToolOutputPrefs<T>(accountId: string, toolKey: string, value: T): void {
  try {
    localStorage.setItem(
      `kada_tool_output_${toolKey}:${accountId}`,
      JSON.stringify({ ...value, prefsVersion: CURRENT_TOOL_PREFS_VERSION })
    );
  } catch {
    // Ignore storage quota errors.
  }
}

export function loadToolOutputPrefs<T extends { imageOutputSize?: string; resolution?: string }>(
  accountId: string,
  toolKey: string,
  fallback: T
): T {
  try {
    const raw = localStorage.getItem(`kada_tool_output_${toolKey}:${accountId}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<T> & { prefsVersion?: number };
    if (!parsed || typeof parsed !== "object") return fallback;
    const { prefsVersion, ...rest } = parsed;
    const merged = { ...fallback, ...rest } as T;
    if (prefsVersion !== CURRENT_TOOL_PREFS_VERSION) {
      const sizeTier = resolutionTierForSize(merged.imageOutputSize);
      const upgraded: T = {
        ...merged,
        imageOutputSize:
          merged.imageOutputSize && sizeTier !== "4K"
            ? undefined
            : merged.imageOutputSize,
        resolution: "4K",
      };
      saveToolOutputPrefs(accountId, toolKey, upgraded);
      return upgraded;
    }
    return merged;
  } catch {
    return fallback;
  }
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`读取文件失败: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function readImageDimensions(
  src: string
): Promise<{ width: number; height: number }> {
  if (typeof Image === "undefined" || !src) {
    return Promise.resolve({ width: 0, height: 0 });
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () =>
      resolve({
        width: img.naturalWidth || img.width || 0,
        height: img.naturalHeight || img.height || 0,
      });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = src;
  });
}

export function createKadaId(prefix = "kada"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function fileToRawPhotoItem(file: File): Promise<RawPhotoItem> {
  const objectUrl = registerManagedBlob(file) || (await fileToDataUrl(file));
  const dims = await readImageDimensions(objectUrl);
  return {
    id: createKadaId("raw"),
    name: file.name,
    dataUrl: objectUrl,
    width: dims.width,
    height: dims.height,
    createdAt: Date.now(),
  };
}

export async function urlToRawPhotoItem(
  url: string,
  displayName?: string
): Promise<RawPhotoItem> {
  const dataUrl = await ensurePortableImageDataUrl(url);
  const managedUrl = promoteImageUrlToObjectUrl(dataUrl || url);
  const dims = await readImageDimensions(managedUrl || url);
  const fallbackName =
    displayName || decodeURIComponent(url.split("/").pop() || "sample.jpg");
  return {
    id: createKadaId("raw"),
    name: fallbackName,
    dataUrl: managedUrl || url,
    width: dims.width,
    height: dims.height,
    createdAt: Date.now(),
  };
}

export function isDirectoryPickerSupported(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as WindowWithDirectoryPicker;
  return typeof win.showDirectoryPicker === "function";
}

export async function pickDirectoryHandle(
  mode: "read" | "readwrite" = "readwrite",
  pickerId = "kada-dir"
): Promise<FileSystemDirectoryHandle | null> {
  if (typeof window === "undefined") return null;
  const win = window as WindowWithDirectoryPicker;
  if (typeof win.showDirectoryPicker !== "function") {
    throw new Error(
      "当前浏览器不支持直接写入本机文件夹，请改用桌面版 Chrome 或 Edge，或使用成片墙下载导出"
    );
  }
  try {
    return await win.showDirectoryPicker({ id: pickerId, mode });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return null;
    }
    throw new Error(
      err instanceof Error ? err.message : "选择本机目录失败，请确认未在无痕模式或受限窗口中操作"
    );
  }
}

export async function queryDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  readWrite = true
): Promise<"granted" | "prompt" | "denied"> {
  const ext = handle as ExtendedDirectoryHandle;
  const opts = { mode: readWrite ? ("readwrite" as const) : ("read" as const) };
  try {
    if (typeof ext.queryPermission === "function") {
      const state = await ext.queryPermission(opts);
      if (state === "granted" || state === "denied" || state === "prompt") {
        return state;
      }
    }
    return "granted";
  } catch {
    return "denied";
  }
}

export async function verifyDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  readWrite = true
): Promise<boolean> {
  const ext = handle as ExtendedDirectoryHandle;
  const opts = { mode: readWrite ? ("readwrite" as const) : ("read" as const) };
  try {
    if (typeof ext.queryPermission === "function") {
      const current = await ext.queryPermission(opts);
      if (current === "granted") return true;
    }
    if (typeof ext.requestPermission === "function") {
      const granted = await ext.requestPermission(opts);
      return granted === "granted";
    }
    return true;
  } catch {
    return false;
  }
}

export async function listImageFilesInDirectory(
  handle: FileSystemDirectoryHandle
): Promise<File[]> {
  const ext = handle as ExtendedDirectoryHandle;
  if (typeof ext.values !== "function") return [];
  const files: File[] = [];
  try {
    for await (const entry of ext.values()) {
      if (entry.kind === "file" && /\.(jpe?g|png|webp)$/i.test(entry.name)) {
        const fileEntry = entry as FileSystemFileHandle;
        const file = await fileEntry.getFile();
        files.push(file);
      }
    }
  } catch {
    // 权限撤回或目录移动时安全返回空列表
  }
  files.sort((a, b) =>
    a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" })
  );
  return files;
}

export const DEFAULT_SKIP_DIR_NAMES = new Set([
  "特效",
  "精修",
  "导出",
  "成片",
  "KADA",
]);

export interface ScannedOrderFile {
  file: File;
  handle: FileSystemFileHandle;
  relativePath: string;
}

export async function scanOrderDirectory(
  rootHandle: FileSystemDirectoryHandle,
  options?: { maxDepth?: number; extraSkipDirs?: string[] }
): Promise<ScannedOrderFile[]> {
  const maxDepth = options?.maxDepth ?? 2;
  const skipNames = new Set(DEFAULT_SKIP_DIR_NAMES);
  for (const extra of options?.extraSkipDirs ?? []) {
    const seg = extra.trim();
    if (seg) skipNames.add(seg);
  }
  const results: ScannedOrderFile[] = [];

  const walk = async (
    dir: FileSystemDirectoryHandle,
    prefix: string,
    depth: number
  ): Promise<void> => {
    const ext = dir as ExtendedDirectoryHandle;
    if (typeof ext.values !== "function") return;
    try {
      for await (const entry of ext.values()) {
        const name = entry.name || "";
        if (!name || name.startsWith(".")) continue;
        const relPath = prefix ? `${prefix}/${name}` : name;
        if (entry.kind === "file" && /\.(jpe?g|png|webp)$/i.test(name)) {
          try {
            const fileHandle = entry as FileSystemFileHandle;
            const file = await fileHandle.getFile();
            results.push({ file, handle: fileHandle, relativePath: relPath });
          } catch {
            // Skip unreadable individual files
          }
        } else if (
          entry.kind === "directory" &&
          depth < maxDepth &&
          !skipNames.has(name)
        ) {
          await walk(entry as FileSystemDirectoryHandle, relPath, depth + 1);
        }
      }
    } catch {
      // Directory permission revoked or moved
    }
  };

  await walk(rootHandle, "", 0);
  results.sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath, "zh-CN", {
      numeric: true,
      sensitivity: "base",
    })
  );
  return results;
}

export async function fileHandleToZeroCopyRawPhotoItem(
  file: File,
  handle: FileSystemFileHandle,
  relativePath: string
): Promise<{ item: RawPhotoItem; handle: FileSystemFileHandle }> {
  const { width, height, thumbBlob } = await createThumbnailFromFile(file, 320);
  const thumbUrl = thumbBlob
    ? registerManagedBlob(thumbBlob)
    : registerManagedBlob(file);
  const item: RawPhotoItem = {
    id: createKadaId("raw"),
    name: file.name,
    dataUrl: thumbUrl,
    width,
    height,
    createdAt: Date.now(),
    sourceKind: "order",
    relativePath,
    hasFileHandle: true,
  };
  return { item, handle };
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const count = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (cursor < items.length) {
        const idx = cursor;
        cursor += 1;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );
  return results;
}

export async function readFileFromDirectory(
  dirHandle: FileSystemDirectoryHandle,
  subdirs: string[],
  filename: string
): Promise<File | null> {
  try {
    let current = dirHandle;
    for (const rawSeg of subdirs) {
      const seg = sanitizePathSegment(rawSeg, "");
      if (!seg) continue;
      current = await current.getDirectoryHandle(seg, { create: false });
    }
    const fileHandle = await current.getFileHandle(filename, { create: false });
    return await fileHandle.getFile();
  } catch {
    return null;
  }
}

export async function convertImageUrlToFormatBlob(
  srcUrl: string,
  format?: OutputFormatOption
): Promise<Blob> {
  if (
    !format ||
    typeof document === "undefined" ||
    typeof Image === "undefined"
  ) {
    const res = await fetch(srcUrl);
    return await res.blob();
  }

  const targetMime =
    format === "jpg"
      ? "image/jpeg"
      : format === "webp"
        ? "image/webp"
        : "image/png";

  if (srcUrl.startsWith(`data:${targetMime};`)) {
    const res = await fetch(srcUrl);
    const sourceBlob = await res.blob();
    if (!(await blobHasNonDefaultOrientation(sourceBlob))) {
      return sourceBlob;
    }
  }

  if (srcUrl.startsWith("blob:")) {
    const res = await fetch(srcUrl);
    const sourceBlob = await res.blob();
    if (
      sourceBlob.type === targetMime &&
      !(await blobHasNonDefaultOrientation(sourceBlob))
    ) {
      return sourceBlob;
    }
  }

  return new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    if (!srcUrl.startsWith("data:") && !srcUrl.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      const natW = Math.max(1, img.naturalWidth || img.width || 1024);
      const natH = Math.max(1, img.naturalHeight || img.height || 1024);
      const { width: w, height: h } = computeSafeCanvasSize(natW, natH, 4096);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        releaseCanvas(canvas);
        reject(new Error("Canvas 初始化失败"));
        return;
      }
      if (format === "jpg") {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          releaseCanvas(canvas);
          if (blob) resolve(blob);
          else reject(new Error("编码输出图像失败"));
        },
        targetMime,
        LOSSY_EXPORT_QUALITY
      );
    };
    img.onerror = () => reject(new Error("加载待导出图像失败"));
    img.src = srcUrl;
  });
}

export function sanitizePathSegment(raw: string, fallback = "KADA"): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/\.+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return fallback;
  }
  return cleaned;
}

function sanitizeFileBase(rawName: string): string {
  const withoutExt = rawName.replace(/\.[a-zA-Z0-9]{1,5}$/, "");
  return sanitizePathSegment(withoutExt, "KADA_Output");
}

export function resolveAutoSaveSubdirs(
  mode: AutoSaveSubfolderMode,
  orderName: string,
  workspace?: WorkspaceId
): string[] {
  const orderSeg = sanitizePathSegment(orderName || "未命名客单", "未命名客单");
  const wsSeg = workspace
    ? sanitizePathSegment(WORKSPACE_FOLDER_NAME[workspace] || workspace, "成片")
    : "";

  switch (mode) {
    case "fx":
      return ["特效"];
    case "order-workspace":
      return wsSeg ? [orderSeg, wsSeg] : [orderSeg];
    case "order":
      return [orderSeg];
    case "workspace":
      return wsSeg ? [wsSeg] : [];
    case "flat":
      return [];
  }
}

export function formatAutoSaveSubdirLabel(
  mode: AutoSaveSubfolderMode,
  orderName: string,
  workspace?: WorkspaceId
): string {
  const subdirs = resolveAutoSaveSubdirs(mode, orderName, workspace);
  return subdirs.length > 0 ? subdirs.join("/") : "";
}

export function formatAutoSaveFolderPath(
  rootName: string,
  mode: AutoSaveSubfolderMode,
  orderName: string,
  workspace?: WorkspaceId
): string {
  const subdirs = resolveAutoSaveSubdirs(mode, orderName, workspace);
  return [rootName, ...subdirs].join("/");
}

async function getOrCreateSubdirectory(
  root: FileSystemDirectoryHandle,
  subdirs: string[]
): Promise<FileSystemDirectoryHandle> {
  let current = root;
  for (const rawSeg of subdirs) {
    const seg = sanitizePathSegment(rawSeg, "");
    if (!seg) continue;
    current = await current.getDirectoryHandle(seg, { create: true });
  }
  return current;
}

async function resolveUniqueFileName(
  dir: FileSystemDirectoryHandle,
  baseName: string,
  ext: OutputFormatOption,
  avoidOverwrite: boolean
): Promise<string> {
  const firstCandidate = `${baseName}.${ext}`;
  if (!avoidOverwrite) return firstCandidate;

  const exists = async (name: string): Promise<boolean> => {
    try {
      await dir.getFileHandle(name, { create: false });
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotFoundError") {
        return false;
      }
      return false;
    }
  };

  if (!(await exists(firstCandidate))) {
    return firstCandidate;
  }

  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${baseName}_${i}.${ext}`;
    if (!(await exists(candidate))) {
      return candidate;
    }
  }

  return `${baseName}_${Date.now()}.${ext}`;
}

export interface SaveToDirectoryOptions {
  subdirs?: string[];
  avoidOverwrite?: boolean;
  requestPermissionIfNeeded?: boolean;
}

export interface SaveToDirectoryResult {
  ok: boolean;
  reason?: "permission" | "error";
  relativePath?: string;
  savedFilename?: string;
}

export async function saveDataUrlToDirectory(
  dirHandle: FileSystemDirectoryHandle,
  dataUrl: string,
  filename: string,
  format: OutputFormatOption = "jpg",
  options?: SaveToDirectoryOptions
): Promise<SaveToDirectoryResult> {
  try {
    const requestPermission = options?.requestPermissionIfNeeded ?? false;
    const permitted = requestPermission
      ? await verifyDirectoryPermission(dirHandle, true)
      : (await queryDirectoryPermission(dirHandle, true)) === "granted";

    if (!permitted) {
      return { ok: false, reason: "permission" };
    }

    const subdirs = (options?.subdirs ?? [])
      .map((s) => sanitizePathSegment(s, ""))
      .filter(Boolean);
    const targetDir =
      subdirs.length > 0
        ? await getOrCreateSubdirectory(dirHandle, subdirs)
        : dirHandle;

    const blob = await convertImageUrlToFormatBlob(dataUrl, format);
    const baseName = sanitizeFileBase(filename);
    const finalName = await resolveUniqueFileName(
      targetDir,
      baseName,
      format,
      options?.avoidOverwrite ?? true
    );
    const fileHandle = await targetDir.getFileHandle(finalName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();

    const relativeDir = subdirs.length > 0 ? `${dirHandle.name}/${subdirs.join("/")}` : dirHandle.name;
    return {
      ok: true,
      relativePath: `${relativeDir}/${finalName}`,
      savedFilename: finalName,
    };
  } catch (err) {
    if (err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError")) {
      return { ok: false, reason: "permission" };
    }
    return { ok: false, reason: "error" };
  }
}

export function triggerBrowserDownload(dataUrl: string, filename: string): void {
  if (typeof document === "undefined") return;
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function exportCustomThemesToFile(
  themes: CustomCommercialTheme[],
  filename = `KADA_门店主题包_${new Date().toISOString().slice(0, 10)}.kada-theme.json`
): void {
  if (typeof document === "undefined") return;
  const payload: KadaThemeBundleFile = {
    format: "kada-theme-v1",
    exportedAt: Date.now(),
    themes,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  triggerBrowserDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

const VALID_INTENTS: ReadonlySet<ThemeIntentMode> = new Set([
  "smart-blend",
  "one-click",
  "light-color-match",
  "color-match",
]);

const VALID_POSES: ReadonlySet<PoseTag> = new Set([
  "standing",
  "sitting",
  "closeup",
  "any",
]);

export function parseCustomThemesJson(rawJson: string): CustomCommercialTheme[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson) as unknown;
  } catch {
    throw new Error("主题包格式无效，请选择 .kada-theme.json 文件");
  }
  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === "object" &&
        Array.isArray((parsed as { themes?: unknown }).themes)
      ? ((parsed as { themes: unknown[] }).themes ?? [])
      : parsed && typeof parsed === "object"
        ? [parsed]
        : [];

  const validThemes: CustomCommercialTheme[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) continue;

    const intentRaw = typeof obj.intentMode === "string" ? obj.intentMode : "one-click";
    const intentMode: ThemeIntentMode = VALID_INTENTS.has(intentRaw as ThemeIntentMode)
      ? (intentRaw as ThemeIntentMode)
      : "one-click";

    const poseRaw = typeof obj.poseTag === "string" ? obj.poseTag : "any";
    const poseTag: PoseTag = VALID_POSES.has(poseRaw as PoseTag)
      ? (poseRaw as PoseTag)
      : "any";

    const rawVariants = Array.isArray(obj.variants) ? obj.variants : [];
    const variants: CustomCommercialThemeVariant[] = rawVariants
      .map((v, idx): CustomCommercialThemeVariant | null => {
        if (!v || typeof v !== "object") return null;
        const vr = v as Record<string, unknown>;
        const imageUrl =
          typeof vr.imageUrl === "string"
            ? vr.imageUrl
            : typeof vr.referenceDataUrl === "string"
              ? vr.referenceDataUrl
              : "";
        const referenceDataUrl =
          typeof vr.referenceDataUrl === "string" && vr.referenceDataUrl
            ? vr.referenceDataUrl
            : imageUrl;
        if (!imageUrl && !referenceDataUrl) return null;

        const vPoseRaw = typeof vr.poseTag === "string" ? vr.poseTag : undefined;
        const vPose: PoseTag | undefined =
          vPoseRaw && VALID_POSES.has(vPoseRaw as PoseTag)
            ? (vPoseRaw as PoseTag)
            : undefined;

        return {
          id:
            typeof vr.id === "string" && vr.id.trim()
              ? vr.id.trim()
              : createKadaId(`var-${idx + 1}`),
          name:
            typeof vr.name === "string" && vr.name.trim()
              ? vr.name.trim()
              : `方案${idx + 1}`,
          imageUrl: imageUrl || referenceDataUrl,
          referenceDataUrl: referenceDataUrl || imageUrl,
          prompt: typeof vr.prompt === "string" ? vr.prompt : "",
          poseTag: vPose,
        };
      })
      .filter((v): v is CustomCommercialThemeVariant => v !== null);

    if (variants.length === 0) continue;

    validThemes.push({
      id:
        typeof obj.id === "string" && obj.id.trim()
          ? obj.id.trim()
          : createKadaId("theme"),
      name,
      category:
        typeof obj.category === "string" && obj.category.trim()
          ? obj.category.trim()
          : "门店自建",
      intentMode,
      poseTag,
      preferredRatio:
        typeof obj.preferredRatio === "string"
          ? (obj.preferredRatio as AspectRatioOption)
          : undefined,
      variants,
      createdAt:
        typeof obj.createdAt === "number" && obj.createdAt > 0
          ? obj.createdAt
          : Date.now(),
    });
  }

  return validThemes;
}

export async function getStorageUsageEstimate(): Promise<{
  usedBytes: number;
  quotaBytes: number;
}> {
  if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usedBytes: est.usage || 0,
        quotaBytes: est.quota || 1024 * 1024 * 1024,
      };
    } catch {
      // fallback
    }
  }
  return { usedBytes: 0, quotaBytes: 1024 * 1024 * 1024 };
}

export async function saveKadaJobs(accountId: string, jobs: GenerationJob[]): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openKadaDb(accountId);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(JOBS_STORE_NAME, "readwrite");
      tx.objectStore(JOBS_STORE_NAME).put({ id: "list", jobs });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("保存任务队列失败"));
      tx.onabort = () => reject(tx.error ?? new Error("保存任务队列事务中止"));
    });
  } catch {
    // 队列持久化失败不影响当前会话继续使用
  }
}

export async function saveKadaRetryTask(
  accountId: string,
  jobId: string,
  task: unknown
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openKadaDb(accountId);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(JOBS_STORE_NAME, "readwrite");
      tx.objectStore(JOBS_STORE_NAME).put({ id: `retry:${jobId}`, task });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("保存任务参数失败"));
      tx.onabort = () => reject(tx.error ?? new Error("保存任务参数事务中止"));
    });
  } catch {
    // 忽略持久化失败
  }
}

export async function deleteKadaRetryTask(accountId: string, jobId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openKadaDb(accountId);
    await new Promise<void>((resolve) => {
      const tx = db.transaction(JOBS_STORE_NAME, "readwrite");
      tx.objectStore(JOBS_STORE_NAME).delete(`retry:${jobId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // 忽略
  }
}

export async function loadKadaJobs(
  accountId: string
): Promise<{ jobs: GenerationJob[]; retryTasks: Map<string, unknown> }> {
  try {
    const db = await openKadaDb(accountId);
    const rows = await new Promise<Array<{ id: string; jobs?: GenerationJob[]; task?: unknown }>>(
      (resolve, reject) => {
        const tx = db.transaction(JOBS_STORE_NAME, "readonly");
        const req = tx.objectStore(JOBS_STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as Array<{ id: string; jobs?: GenerationJob[]; task?: unknown }>) || []);
        req.onerror = () => reject(req.error ?? new Error("读取任务队列失败"));
        tx.onabort = () => reject(tx.error ?? new Error("读取任务队列事务中止"));
      }
    );
    let jobs: GenerationJob[] = [];
    const retryTasks = new Map<string, unknown>();
    for (const row of rows) {
      if (row.id === "list" && Array.isArray(row.jobs)) {
        jobs = row.jobs;
      } else if (row.id.startsWith("retry:") && row.task !== undefined) {
        retryTasks.set(row.id.slice("retry:".length), row.task);
      }
    }
    return { jobs, retryTasks };
  } catch {
    return { jobs: [], retryTasks: new Map() };
  }
}

import {
  createInitialShiguangOrder,
  type ShiguangOrderState,
  type ShiguangShopRecipe,
} from "@/data/shiguang-catalog";
import {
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

const DB_PREFIX = "kada_shiguang_v1_";
const DB_VERSION = 3;
const PROJECTS_STORE = "projects";
const SUMMARIES_STORE = "project_summaries";
const BLOBS_STORE = "blobs";
const RECIPES_STORE = "recipes";
const MAX_SAVED_PROJECTS = 40;
const INLINE_DATA_URL_THRESHOLD = 32_768;
const PREVIEW_THUMB_WIDTH = 480;
const PREVIEW_THUMB_HEIGHT = 240;

export interface SavedShiguangProjectSummary {
  readonly projectId: string;
  readonly title: string;
  readonly customerName: string;
  readonly orderNo: string;
  readonly styleId: string;
  readonly updatedAt: number;
  readonly createdAt: number;
  readonly completedSteps: number;
  readonly previewThumbUrl: string;
  readonly hasMainPhoto: boolean;
}

interface StoredProjectRecord {
  readonly projectId: string;
  readonly title: string;
  readonly styleId: string;
  readonly updatedAt: number;
  readonly createdAt: number;
  readonly completedSteps: number;
  readonly previewThumbUrl: string;
  readonly orderState: ShiguangOrderState;
}

const dbPromiseByAccount = new Map<string, Promise<IDBDatabase>>();
const persistedBlobIdsByAccount = new Map<string, Set<string>>();
const migratedAccounts = new Set<string>();

function getPersistedBlobSet(accountId: string): Set<string> {
  const key = accountId || "default";
  let set = persistedBlobIdsByAccount.get(key);
  if (!set) {
    set = new Set<string>();
    persistedBlobIdsByAccount.set(key, set);
  }
  return set;
}

function openShiguangDb(accountId: string): Promise<IDBDatabase> {
  const key = accountId || "default";
  const existing = dbPromiseByAccount.get(key);
  if (existing) return existing;

  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(`${DB_PREFIX}${key}`, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        const store = db.createObjectStore(PROJECTS_STORE, { keyPath: "projectId" });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(SUMMARIES_STORE)) {
        const store = db.createObjectStore(SUMMARIES_STORE, { keyPath: "projectId" });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(BLOBS_STORE)) {
        db.createObjectStore(BLOBS_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(RECIPES_STORE)) {
        db.createObjectStore(RECIPES_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromiseByAccount.delete(key);
      };
      db.onclose = () => {
        dbPromiseByAccount.delete(key);
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromiseByAccount.delete(key);
      reject(req.error ?? new Error("无法打开时光对望本地存储"));
    };
    req.onblocked = () => {
      dbPromiseByAccount.delete(key);
      reject(new Error("打开时光对望本地存储被阻塞"));
    };
  });
  dbPromiseByAccount.set(key, p);
  return p;
}

/**
 * 将 3200×1600 跨页画布压缩为轻量 480×240 JPEG 缩略图（~15KB），避免在主线程同步编码 5MP 原画。
 */
export function captureShiguangPreviewThumb(canvas: HTMLCanvasElement | null): string {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0 || typeof document === "undefined") {
    return "";
  }
  const scratch = document.createElement("canvas");
  scratch.width = PREVIEW_THUMB_WIDTH;
  scratch.height = PREVIEW_THUMB_HEIGHT;
  const ctx = scratch.getContext("2d");
  if (!ctx) {
    releaseCanvas(scratch);
    return "";
  }
  try {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";
    ctx.drawImage(canvas, 0, 0, PREVIEW_THUMB_WIDTH, PREVIEW_THUMB_HEIGHT);
    return scratch.toDataURL("image/jpeg", 0.72);
  } catch {
    return "";
  } finally {
    releaseCanvas(scratch);
  }
}

export function countCompletedSteps(order: ShiguangOrderState): number {
  if (!order.mainPhotoUrl) return 0;
  let done = 0;
  const photoOk =
    Boolean(order.faceDirection) &&
    (order.peopleKind === "single" || Boolean(order.groupProtagonistNote.trim()));
  if (photoOk) done += 1;

  const wallOk =
    order.wall.kind === "builtin"
      ? Boolean(order.wall.styleId)
      : Boolean(order.wall.customWallUrl);
  const copyOk =
    order.copy.kind === "none" ||
    order.copy.kind === "stock" ||
    Boolean(order.copy.maskDataUrl);
  if (wallOk && copyOk) done += 1;

  const figureOk = order.figureSource === "none" || Boolean(order.cutoutDataUrl);
  if (figureOk) done += 1;

  const gazeOk = order.figureSource === "none" || Boolean(order.eyesIn);
  if (gazeOk) done += 1;

  const sigOk =
    order.signature.kind === "none" ||
    (order.signature.kind === "font" && Boolean(order.signature.text.trim())) ||
    (order.signature.kind === "uploaded" && Boolean(order.signature.imageDataUrl));
  if (sigOk) done += 1;

  if (photoOk && wallOk && copyOk && figureOk) done += 1;
  return done;
}

function isRecordObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === "object" && !Array.isArray(v));
}

function isStoredProjectRecord(v: unknown): v is StoredProjectRecord {
  if (!isRecordObject(v)) return false;
  return (
    typeof v.projectId === "string" &&
    typeof v.title === "string" &&
    typeof v.updatedAt === "number" &&
    isRecordObject(v.orderState)
  );
}

function isSummaryRecord(v: unknown): v is SavedShiguangProjectSummary {
  if (!isRecordObject(v)) return false;
  return (
    typeof v.projectId === "string" &&
    typeof v.title === "string" &&
    typeof v.updatedAt === "number"
  );
}

function dehydrateImageField(
  url: string,
  pendingBlobs: Map<string, Blob>,
  persistedSet: Set<string>,
): string {
  if (!url) return url;
  if (isBlobRef(url)) return url;
  const managed = getManagedBlobEntry(url);
  if (managed) {
    if (!persistedSet.has(managed.id)) {
      pendingBlobs.set(managed.id, managed.blob);
    }
    return makeBlobRef(managed.id);
  }
  if (url.startsWith("data:image/") && url.length >= INLINE_DATA_URL_THRESHOLD) {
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

function dehydrateOrderState(
  order: ShiguangOrderState,
  pendingBlobs: Map<string, Blob>,
  persistedSet: Set<string>,
): ShiguangOrderState {
  const d = (url: string) => dehydrateImageField(url, pendingBlobs, persistedSet);
  return {
    ...order,
    mainPhotoUrl: d(order.mainPhotoUrl),
    secondaryPhotoUrl: order.secondaryPhotoUrl ? d(order.secondaryPhotoUrl) : order.secondaryPhotoUrl,
    secondRefUrl: d(order.secondRefUrl),
    cutoutDataUrl: d(order.cutoutDataUrl),
    wall:
      order.wall.kind === "custom"
        ? { ...order.wall, customWallUrl: d(order.wall.customWallUrl) }
        : order.wall,
    copy:
      order.copy.kind === "custom"
        ? { ...order.copy, maskDataUrl: d(order.copy.maskDataUrl) }
        : order.copy,
    signature:
      order.signature.kind === "font"
        ? { ...order.signature, renderedDataUrl: d(order.signature.renderedDataUrl) }
        : order.signature.kind === "uploaded"
          ? { ...order.signature, imageDataUrl: d(order.signature.imageDataUrl) }
          : order.signature,
  };
}

function collectOrderBlobRefIds(order: ShiguangOrderState): Set<string> {
  const ids = new Set<string>();
  const add = (val?: string) => {
    if (val && isBlobRef(val)) ids.add(extractBlobRefId(val));
  };
  add(order.mainPhotoUrl);
  add(order.secondaryPhotoUrl);
  add(order.secondRefUrl);
  add(order.cutoutDataUrl);
  if (order.wall.kind === "custom") add(order.wall.customWallUrl);
  if (order.copy.kind === "custom") add(order.copy.maskDataUrl);
  if (order.signature.kind === "font") add(order.signature.renderedDataUrl);
  if (order.signature.kind === "uploaded") add(order.signature.imageDataUrl);
  return ids;
}

function rehydrateImageField(url: string, loadedBlobs: Map<string, Blob>): string {
  if (!url) return url;
  if (isBlobRef(url)) {
    const id = extractBlobRefId(url);
    const existing = getManagedObjectUrlById(id);
    if (existing) return existing;
    const blob = loadedBlobs.get(id);
    if (blob) return registerManagedBlob(blob, id);
    return "";
  }
  if (url.startsWith("data:image/") && url.length >= INLINE_DATA_URL_THRESHOLD) {
    return promoteImageUrlToObjectUrl(url);
  }
  return url;
}

function rehydrateOrderState(
  order: ShiguangOrderState,
  loadedBlobs: Map<string, Blob>,
): ShiguangOrderState {
  const r = (url: string) => rehydrateImageField(url, loadedBlobs);
  return {
    ...order,
    mainPhotoUrl: r(order.mainPhotoUrl),
    secondaryPhotoUrl: order.secondaryPhotoUrl ? r(order.secondaryPhotoUrl) : order.secondaryPhotoUrl,
    secondRefUrl: r(order.secondRefUrl),
    cutoutDataUrl: r(order.cutoutDataUrl),
    wall:
      order.wall.kind === "custom"
        ? { ...order.wall, customWallUrl: r(order.wall.customWallUrl) }
        : order.wall,
    copy:
      order.copy.kind === "custom"
        ? { ...order.copy, maskDataUrl: r(order.copy.maskDataUrl) }
        : order.copy,
    signature:
      order.signature.kind === "font"
        ? { ...order.signature, renderedDataUrl: r(order.signature.renderedDataUrl) }
        : order.signature.kind === "uploaded"
          ? { ...order.signature, imageDataUrl: r(order.signature.imageDataUrl) }
          : order.signature,
  };
}

function buildSummaryFromRecord(record: StoredProjectRecord): SavedShiguangProjectSummary {
  const styleId = record.styleId || "01";
  const thumb =
    record.previewThumbUrl && record.previewThumbUrl.length <= 200_000
      ? record.previewThumbUrl
      : `/shiguang/samples-thumb/${styleId}.webp`;
  return {
    projectId: record.projectId,
    title: record.title,
    customerName: typeof record.orderState.customerName === "string" ? record.orderState.customerName : "",
    orderNo: typeof record.orderState.orderNo === "string" ? record.orderState.orderNo : "",
    styleId,
    updatedAt: record.updatedAt,
    createdAt: record.createdAt,
    completedSteps: record.completedSteps,
    previewThumbUrl: thumb,
    hasMainPhoto: Boolean(record.orderState.mainPhotoUrl),
  };
}

async function writePendingBlobs(
  db: IDBDatabase,
  pendingBlobs: Map<string, Blob>,
  persistedSet: Set<string>,
): Promise<void> {
  if (pendingBlobs.size === 0 || !db.objectStoreNames.contains(BLOBS_STORE)) return;
  for (const [id, blob] of pendingBlobs) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BLOBS_STORE, "readwrite");
      tx.objectStore(BLOBS_STORE).put({ id, blob, updatedAt: Date.now() });
      tx.oncomplete = () => {
        persistedSet.add(id);
        resolve();
      };
      tx.onerror = () => reject(tx.error ?? new Error("保存图片二进制失败"));
      tx.onabort = () => reject(tx.error ?? new Error("保存图片事务中止"));
    });
  }
}

async function trimOverflowProjects(db: IDBDatabase): Promise<void> {
  const count = await new Promise<number>((resolve) => {
    const tx = db.transaction(SUMMARIES_STORE, "readonly");
    const req = tx.objectStore(SUMMARIES_STORE).count();
    req.onsuccess = () => resolve(typeof req.result === "number" ? req.result : 0);
    req.onerror = () => resolve(0);
  });
  if (count <= MAX_SAVED_PROJECTS) return;

  const summaries = await new Promise<SavedShiguangProjectSummary[]>((resolve) => {
    const tx = db.transaction(SUMMARIES_STORE, "readonly");
    const req = tx.objectStore(SUMMARIES_STORE).getAll();
    req.onsuccess = () => {
      const raw = Array.isArray(req.result) ? req.result : [];
      resolve(raw.filter(isSummaryRecord).sort((a, b) => b.updatedAt - a.updatedAt));
    };
    req.onerror = () => resolve([]);
  });

  const stale = summaries.slice(MAX_SAVED_PROJECTS);
  if (stale.length === 0) return;

  await new Promise<void>((resolve) => {
    const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
    const projStore = tx.objectStore(PROJECTS_STORE);
    const sumStore = tx.objectStore(SUMMARIES_STORE);
    for (const item of stale) {
      projStore.delete(item.projectId);
      sumStore.delete(item.projectId);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

async function migrateLegacyProjectsIfNeeded(
  accountId: string,
  db: IDBDatabase,
): Promise<SavedShiguangProjectSummary[]> {
  const key = accountId || "default";
  if (migratedAccounts.has(key)) return [];

  const legacyCount = await new Promise<number>((resolve) => {
    const tx = db.transaction(PROJECTS_STORE, "readonly");
    const req = tx.objectStore(PROJECTS_STORE).count();
    req.onsuccess = () => resolve(typeof req.result === "number" ? req.result : 0);
    req.onerror = () => resolve(0);
  });
  migratedAccounts.add(key);
  if (legacyCount === 0) return [];

  const persistedSet = getPersistedBlobSet(accountId);
  const migratedSummaries: SavedShiguangProjectSummary[] = [];

  // Iterate keys first so we never load all legacy 50MB base64 records into RAM at once.
  const keys = await new Promise<string[]>((resolve) => {
    const tx = db.transaction(PROJECTS_STORE, "readonly");
    const req = tx.objectStore(PROJECTS_STORE).getAllKeys();
    req.onsuccess = () =>
      resolve((Array.isArray(req.result) ? req.result : []).filter((k): k is string => typeof k === "string"));
    req.onerror = () => resolve([]);
  });

  for (const projectId of keys) {
    const record = await new Promise<StoredProjectRecord | null>((resolve) => {
      const tx = db.transaction(PROJECTS_STORE, "readonly");
      const req = tx.objectStore(PROJECTS_STORE).get(projectId);
      req.onsuccess = () => resolve(isStoredProjectRecord(req.result) ? req.result : null);
      req.onerror = () => resolve(null);
    });
    if (!record) continue;

    const pendingBlobs = new Map<string, Blob>();
    const compactOrder = dehydrateOrderState(record.orderState, pendingBlobs, persistedSet);
    const summary = buildSummaryFromRecord(record);
    const compactRecord: StoredProjectRecord = {
      ...record,
      previewThumbUrl: summary.previewThumbUrl,
      orderState: compactOrder,
    };

    try {
      await writePendingBlobs(db, pendingBlobs, persistedSet);
      await new Promise<void>((resolve) => {
        const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
        tx.objectStore(PROJECTS_STORE).put(compactRecord);
        tx.objectStore(SUMMARIES_STORE).put(summary);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } catch {
      // Continue migrating remaining records if one fails
    }
    migratedSummaries.push(summary);
  }

  return migratedSummaries.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveShiguangProject(
  accountId: string,
  order: ShiguangOrderState,
  previewThumbUrl: string,
): Promise<SavedShiguangProjectSummary> {
  const now = Date.now();
  const styleId =
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
  const fallbackSummary: SavedShiguangProjectSummary = {
    projectId: order.projectId,
    title: order.title,
    customerName: order.customerName,
    orderNo: order.orderNo,
    styleId: styleId || "01",
    createdAt: order.createdAt,
    updatedAt: now,
    completedSteps: countCompletedSteps(order),
    previewThumbUrl: previewThumbUrl || `/shiguang/samples-thumb/${styleId || "01"}.webp`,
    hasMainPhoto: Boolean(order.mainPhotoUrl),
  };

  if (typeof indexedDB === "undefined") return fallbackSummary;
  const db = await openShiguangDb(accountId);
  const persistedSet = getPersistedBlobSet(accountId);
  const pendingBlobs = new Map<string, Blob>();
  const dehydratedOrder = dehydrateOrderState(
    { ...order, updatedAt: now },
    pendingBlobs,
    persistedSet,
  );

  await writePendingBlobs(db, pendingBlobs, persistedSet);

  const record: StoredProjectRecord = {
    projectId: order.projectId,
    title: order.title,
    styleId: styleId || "01",
    createdAt: order.createdAt,
    updatedAt: now,
    completedSteps: fallbackSummary.completedSteps,
    previewThumbUrl: fallbackSummary.previewThumbUrl,
    orderState: dehydratedOrder,
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
    tx.objectStore(PROJECTS_STORE).put(record);
    tx.objectStore(SUMMARIES_STORE).put(fallbackSummary);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("保存制作记录失败"));
    tx.onabort = () => reject(tx.error ?? new Error("保存制作记录事务中止"));
  });

  await trimOverflowProjects(db);
  return fallbackSummary;
}

export async function listShiguangProjects(
  accountId: string,
): Promise<SavedShiguangProjectSummary[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openShiguangDb(accountId);
  const summaries = await new Promise<SavedShiguangProjectSummary[]>((resolve, reject) => {
    const tx = db.transaction(SUMMARIES_STORE, "readonly");
    const req = tx.objectStore(SUMMARIES_STORE).getAll();
    req.onsuccess = () => {
      const raw = Array.isArray(req.result) ? req.result : [];
      resolve(raw.filter(isSummaryRecord).sort((a, b) => b.updatedAt - a.updatedAt));
    };
    req.onerror = () => reject(req.error ?? new Error("读取制作列表失败"));
  });

  if (summaries.length > 0) {
    migratedAccounts.add(accountId || "default");
    return summaries;
  }

  return migrateLegacyProjectsIfNeeded(accountId, db);
}

export async function loadShiguangProject(
  accountId: string,
  projectId: string,
): Promise<ShiguangOrderState | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openShiguangDb(accountId);
  const stored = await new Promise<StoredProjectRecord | null>((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, "readonly");
    const req = tx.objectStore(PROJECTS_STORE).get(projectId);
    req.onsuccess = () => {
      resolve(isStoredProjectRecord(req.result) ? req.result : null);
    };
    req.onerror = () => reject(req.error ?? new Error("加载制作记录失败"));
  });
  if (!stored) return null;

  const fallback = createInitialShiguangOrder(stored.styleId || "01", projectId);
  const merged: ShiguangOrderState = { ...fallback, ...stored.orderState };
  const neededIds = collectOrderBlobRefIds(merged);
  const loadedBlobs = new Map<string, Blob>();
  const persistedSet = getPersistedBlobSet(accountId);

  if (neededIds.size > 0 && db.objectStoreNames.contains(BLOBS_STORE)) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BLOBS_STORE, "readonly");
      const store = tx.objectStore(BLOBS_STORE);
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

  return rehydrateOrderState(merged, loadedBlobs);
}

export async function updateShiguangProjectOrderNo(
  accountId: string,
  projectId: string,
  orderNo: string,
): Promise<SavedShiguangProjectSummary | null> {
  if (typeof indexedDB === "undefined") return null;
  const trimmed = orderNo.trim().slice(0, 40);
  const db = await openShiguangDb(accountId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
    const projStore = tx.objectStore(PROJECTS_STORE);
    const sumStore = tx.objectStore(SUMMARIES_STORE);
    let storedRecord: StoredProjectRecord | null = null;
    let storedSummary: SavedShiguangProjectSummary | null = null;
    let updatedSummary: SavedShiguangProjectSummary | null = null;
    let pending = 2;

    const finishIfReady = () => {
      pending -= 1;
      if (pending > 0) return;
      if (storedRecord) {
        const nextRecord: StoredProjectRecord = {
          ...storedRecord,
          orderState: {
            ...storedRecord.orderState,
            orderNo: trimmed,
          },
        };
        projStore.put(nextRecord);
        const baseSummary = storedSummary ?? buildSummaryFromRecord(nextRecord);
        updatedSummary = {
          ...baseSummary,
          orderNo: trimmed,
        };
        sumStore.put(updatedSummary);
      } else if (storedSummary) {
        updatedSummary = {
          ...storedSummary,
          orderNo: trimmed,
        };
        sumStore.put(updatedSummary);
      }
    };

    const projReq = projStore.get(projectId);
    projReq.onsuccess = () => {
      storedRecord = isStoredProjectRecord(projReq.result) ? projReq.result : null;
      finishIfReady();
    };
    projReq.onerror = () => finishIfReady();

    const sumReq = sumStore.get(projectId);
    sumReq.onsuccess = () => {
      storedSummary = isSummaryRecord(sumReq.result) ? sumReq.result : null;
      finishIfReady();
    };
    sumReq.onerror = () => finishIfReady();

    tx.oncomplete = () => resolve(updatedSummary);
    tx.onerror = () => reject(tx.error ?? new Error("更新顾客编号失败"));
    tx.onabort = () => reject(tx.error ?? new Error("更新顾客编号事务中止"));
  });
}

export async function deleteShiguangProject(
  accountId: string,
  projectId: string,
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
    tx.objectStore(PROJECTS_STORE).delete(projectId);
    tx.objectStore(SUMMARIES_STORE).delete(projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("删除制作记录失败"));
  });
}

function isShiguangShopRecipe(v: unknown): v is ShiguangShopRecipe {
  if (!isRecordObject(v)) return false;
  return (
    typeof v.id === "string" &&
    typeof v.name === "string" &&
    typeof v.createdAt === "number" &&
    typeof v.wallStyleId === "string"
  );
}

export async function saveShiguangShopRecipe(
  accountId: string,
  recipe: ShiguangShopRecipe,
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RECIPES_STORE, "readwrite");
    tx.objectStore(RECIPES_STORE).put(recipe);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("保存门店模板失败"));
  });
}

export async function listShiguangShopRecipes(
  accountId: string,
): Promise<ShiguangShopRecipe[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openShiguangDb(accountId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECIPES_STORE, "readonly");
    const req = tx.objectStore(RECIPES_STORE).getAll();
    req.onsuccess = () => {
      const raw = Array.isArray(req.result) ? req.result : [];
      resolve(
        raw
          .filter(isShiguangShopRecipe)
          .sort((a, b) => b.createdAt - a.createdAt),
      );
    };
    req.onerror = () => reject(req.error ?? new Error("读取门店模板失败"));
  });
}

export async function deleteShiguangShopRecipe(
  accountId: string,
  recipeId: string,
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECIPES_STORE, "readwrite");
    tx.objectStore(RECIPES_STORE).delete(recipeId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("删除门店模板失败"));
  });
}

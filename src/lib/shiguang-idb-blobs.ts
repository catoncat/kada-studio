import { SHIGUANG_ORDER_SCHEMA_VERSION, type ShiguangOrderState } from "@/data/shiguang-catalog";
import {
  dataUrlToBlobSync,
  ensureOwnedManagedBlob,
  extractBlobRefId,
  getManagedBlobEntry,
  getManagedObjectUrlById,
  isBlobRef,
  makeBlobRef,
  promoteImageUrlToObjectUrl,
  registerManagedBlob,
  releaseCanvas,
} from "@/lib/image-memory";

export const DB_PREFIX = "kada_shiguang_v1_";
export const DB_VERSION = 4;
export const PROJECTS_STORE = "projects";
export const SUMMARIES_STORE = "project_summaries";
export const BLOBS_STORE = "blobs";
export const RECIPES_STORE = "recipes";
export const META_STORE = "meta";
export const TOMBSTONES_STORE = "tombstones";
export const JOBS_STORE = "jobs";
export const INLINE_DATA_URL_THRESHOLD = 32_768;
const PREVIEW_THUMB_WIDTH = 480;
const PREVIEW_THUMB_HEIGHT = 240;

export function captureShiguangPreviewThumb(canvas: HTMLCanvasElement | null): string {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0 || typeof document === "undefined") return "";
  const scratch = document.createElement("canvas");
  scratch.width = PREVIEW_THUMB_WIDTH;
  scratch.height = PREVIEW_THUMB_HEIGHT;
  const ctx = scratch.getContext("2d");
  if (!ctx) { releaseCanvas(scratch); return ""; }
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

export interface JobBlobFields {
  readonly inputRefs: readonly string[];
  readonly rawResultUrl?: string;
}

export class ShiguangProjectDeletedError extends Error {
  readonly projectId: string;
  constructor(projectId: string) {
    super("该制作记录已删除，无法继续保存");
    this.name = "ShiguangProjectDeletedError";
    this.projectId = projectId;
  }
}

const dbPromiseByAccount = new Map<string, Promise<IDBDatabase>>();
const persistedBlobIdsByAccount = new Map<string, Set<string>>();
const blobGcChainsByAccount = new Map<string, Promise<unknown>>();

export const accountKey = (accountId: string) => accountId || "default";

/** Per-account async mutex serializing blob writes/project saves with blob GC. */
export function withBlobGcMutex<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
  const key = accountKey(accountId);
  const prev = blobGcChainsByAccount.get(key) ?? Promise.resolve();
  const run = prev.then(fn);
  const safeTail = run.catch(() => undefined);
  blobGcChainsByAccount.set(key, safeTail);
  void safeTail.finally(() => {
    if (blobGcChainsByAccount.get(key) === safeTail) blobGcChainsByAccount.delete(key);
  });
  return run;
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));

export const idbReq = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("本地存储请求失败"));
  });

export const waitTx = (tx: IDBTransaction, errMsg: string): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(errMsg));
    tx.onabort = () => reject(tx.error ?? new Error(`${errMsg}（事务中止）`));
  });

export function getPersistedBlobSet(accountId: string): Set<string> {
  const key = accountKey(accountId);
  let set = persistedBlobIdsByAccount.get(key);
  if (!set) {
    set = new Set<string>();
    persistedBlobIdsByAccount.set(key, set);
  }
  return set;
}

export const getShiguangPersistedBlobIds = (accountId: string): ReadonlySet<string> =>
  new Set(getPersistedBlobSet(accountId));

export function resetShiguangBlobDbConnections(): void {
  for (const promise of dbPromiseByAccount.values()) {
    void promise.then((db) => db.close()).catch(() => undefined);
  }
  dbPromiseByAccount.clear();
  persistedBlobIdsByAccount.clear();
}

export function openShiguangDb(accountId: string): Promise<IDBDatabase> {
  const key = accountKey(accountId);
  const existing = dbPromiseByAccount.get(key);
  if (existing) return existing;

  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(`${DB_PREFIX}${key}`, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        db.createObjectStore(PROJECTS_STORE, { keyPath: "projectId" }).createIndex("updatedAt", "updatedAt");
      }
      if (!db.objectStoreNames.contains(SUMMARIES_STORE)) {
        db.createObjectStore(SUMMARIES_STORE, { keyPath: "projectId" }).createIndex("updatedAt", "updatedAt");
      }
      if (!db.objectStoreNames.contains(BLOBS_STORE)) db.createObjectStore(BLOBS_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(RECIPES_STORE)) db.createObjectStore(RECIPES_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: "key" });
      if (!db.objectStoreNames.contains(TOMBSTONES_STORE)) db.createObjectStore(TOMBSTONES_STORE, { keyPath: "projectId" });
      if (!db.objectStoreNames.contains(JOBS_STORE)) {
        const jobs = db.createObjectStore(JOBS_STORE, { keyPath: "jobId" });
        jobs.createIndex("projectId", "projectId");
        jobs.createIndex("status", "status");
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromiseByAccount.delete(key); };
      db.onclose = () => dbPromiseByAccount.delete(key);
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

export async function isShiguangProjectTombstoned(accountId: string, projectId: string): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  const db = await openShiguangDb(accountId);
  return Boolean(await idbReq(db.transaction(TOMBSTONES_STORE, "readonly").objectStore(TOMBSTONES_STORE).get(projectId)).catch(() => undefined));
}

export async function listShiguangTombstones(accountId: string): Promise<string[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openShiguangDb(accountId);
  const keys = await idbReq(db.transaction(TOMBSTONES_STORE, "readonly").objectStore(TOMBSTONES_STORE).getAllKeys()).catch(() => []);
  return (Array.isArray(keys) ? keys : []).filter((k): k is string => typeof k === "string");
}

/** Single source of truth for traversing every image field on ShiguangOrderState. */
export function mapOrderImages(
  order: ShiguangOrderState,
  fn: (url: string, field: string) => string,
): ShiguangOrderState {
  const m = (url: string, field: string) => (url ? fn(url, field) : url);
  return {
    ...order,
    mainPhotoUrl: m(order.mainPhotoUrl, "mainPhotoUrl"),
    secondaryPhotoUrl: order.secondaryPhotoUrl ? m(order.secondaryPhotoUrl, "secondaryPhotoUrl") : order.secondaryPhotoUrl,
    secondRefUrl: m(order.secondRefUrl, "secondRefUrl"),
    cutoutDataUrl: m(order.cutoutDataUrl, "cutoutDataUrl"),
    wall: order.wall.kind === "custom" ? { ...order.wall, customWallUrl: m(order.wall.customWallUrl, "wall.customWallUrl") } : order.wall,
    copy: order.copy.kind === "custom" ? { ...order.copy, maskDataUrl: m(order.copy.maskDataUrl, "copy.maskDataUrl") } : order.copy,
    signature: order.signature.kind === "font"
      ? { ...order.signature, renderedDataUrl: m(order.signature.renderedDataUrl, "signature.renderedDataUrl") }
      : order.signature.kind === "uploaded"
        ? { ...order.signature, imageDataUrl: m(order.signature.imageDataUrl, "signature.imageDataUrl") }
        : order.signature,
    cutoutVersions: order.cutoutVersions?.map((v, i) => ({
      ...v,
      rawCutoutUrl: m(v.rawCutoutUrl, `cutoutVersions[${i}].rawCutoutUrl`),
      displayCutoutUrl: m(v.displayCutoutUrl, `cutoutVersions[${i}].displayCutoutUrl`),
      refPhotoUrl: v.refPhotoUrl ? m(v.refPhotoUrl, `cutoutVersions[${i}].refPhotoUrl`) : v.refPhotoUrl,
      pendingRawImageUrl: v.pendingRawImageUrl ? m(v.pendingRawImageUrl, `cutoutVersions[${i}].pendingRawImageUrl`) : v.pendingRawImageUrl,
    })),
  };
}

export async function ensureUrlsOwned(urls: readonly string[]): Promise<Map<string, string>> {
  const unmanaged = new Map<string, Promise<string>>();
  for (const url of urls) {
    if (url.startsWith("blob:") && !getManagedBlobEntry(url) && !unmanaged.has(url)) {
      unmanaged.set(url, ensureOwnedManagedBlob(url));
    }
  }
  const resolved = new Map<string, string>();
  await Promise.all(Array.from(unmanaged.entries()).map(async ([raw, p]) => { resolved.set(raw, await p); }));
  return resolved;
}

export async function ensureOrderBlobFieldsOwned(order: ShiguangOrderState): Promise<ShiguangOrderState> {
  const urls: string[] = [];
  mapOrderImages(order, (url) => { urls.push(url); return url; });
  const resolved = await ensureUrlsOwned(urls);
  return resolved.size === 0 ? order : mapOrderImages(order, (url) => resolved.get(url) ?? url);
}

export function dehydrateField(
  url: string,
  pendingBlobs: Map<string, Blob>,
  persistedSet: Set<string>,
  cache: Map<string, string>,
): string {
  if (!url || isBlobRef(url)) return url;
  const hit = cache.get(url);
  if (hit) return hit;
  const managed = getManagedBlobEntry(url);
  if (managed) {
    if (!persistedSet.has(managed.id)) pendingBlobs.set(managed.id, managed.blob);
    const ref = makeBlobRef(managed.id);
    cache.set(url, ref);
    return ref;
  }
  if (url.startsWith("data:image/") && url.length >= INLINE_DATA_URL_THRESHOLD) {
    const blob = dataUrlToBlobSync(url);
    const entry = blob ? getManagedBlobEntry(registerManagedBlob(blob)) : undefined;
    if (entry) {
      if (!persistedSet.has(entry.id)) pendingBlobs.set(entry.id, entry.blob);
      const ref = makeBlobRef(entry.id);
      cache.set(url, ref);
      return ref;
    }
  }
  return url;
}

export function dehydrateOrderState(
  order: ShiguangOrderState,
  pendingBlobs: Map<string, Blob>,
  persistedSet: Set<string>,
): ShiguangOrderState {
  const cache = new Map<string, string>();
  return mapOrderImages(order, (url) => dehydrateField(url, pendingBlobs, persistedSet, cache));
}

export function collectOrderBlobRefIds(order: ShiguangOrderState): Set<string> {
  const ids = new Set<string>();
  mapOrderImages(order, (url) => { if (isBlobRef(url)) ids.add(extractBlobRefId(url)); return url; });
  return ids;
}

export function collectShiguangOrderManagedBlobIds(order: ShiguangOrderState): Set<string> {
  const ids = new Set<string>();
  mapOrderImages(order, (url) => {
    if (isBlobRef(url)) ids.add(extractBlobRefId(url));
    else { const entry = getManagedBlobEntry(url); if (entry) ids.add(entry.id); }
    return url;
  });
  return ids;
}

export function collectJobBlobRefIds(job: JobBlobFields): Set<string> {
  const ids = new Set<string>();
  for (const ref of job.inputRefs) if (ref && isBlobRef(ref)) ids.add(extractBlobRefId(ref));
  if (job.rawResultUrl && isBlobRef(job.rawResultUrl)) ids.add(extractBlobRefId(job.rawResultUrl));
  return ids;
}

function rehydrateField(url: string, loadedBlobs: Map<string, Blob>, missing: string[], field: string): string {
  if (!url) return url;
  if (isBlobRef(url)) {
    const id = extractBlobRefId(url);
    const existing = getManagedObjectUrlById(id);
    if (existing) return existing;
    const blob = loadedBlobs.get(id);
    if (blob) return registerManagedBlob(blob, id);
    missing.push(field);
    return "";
  }
  if (url.startsWith("blob:")) {
    if (getManagedBlobEntry(url)) return url;
    missing.push(field);
    return "";
  }
  return url.startsWith("data:image/") && url.length >= INLINE_DATA_URL_THRESHOLD
    ? promoteImageUrlToObjectUrl(url)
    : url;
}

export function rehydrateOrderState(order: ShiguangOrderState, loadedBlobs: Map<string, Blob>): ShiguangOrderState {
  const newlyMissing: string[] = [];
  const next = mapOrderImages(order, (url, field) => rehydrateField(url, loadedBlobs, newlyMissing, field));
  const merged = new Set<string>(order.missingAssetFields ?? []);
  for (const field of newlyMissing) merged.add(field);
  return { ...next, missingAssetFields: merged.size > 0 ? Array.from(merged) : undefined };
}

export function rehydrateJobFields<T extends JobBlobFields>(job: T, loadedBlobs: Map<string, Blob>): T {
  const missing: string[] = [];
  return {
    ...job,
    inputRefs: job.inputRefs.map((ref, i) => rehydrateField(ref, loadedBlobs, missing, `inputRefs[${i}]`)),
    rawResultUrl: job.rawResultUrl ? rehydrateField(job.rawResultUrl, loadedBlobs, missing, "rawResultUrl") : job.rawResultUrl,
  };
}

export async function loadBlobsByIds(
  db: IDBDatabase,
  accountId: string,
  neededIds: ReadonlySet<string>,
): Promise<Map<string, Blob>> {
  const loaded = new Map<string, Blob>();
  if (neededIds.size === 0 || !db.objectStoreNames.contains(BLOBS_STORE)) return loaded;
  const persistedSet = getPersistedBlobSet(accountId);
  const tx = db.transaction(BLOBS_STORE, "readonly");
  const store = tx.objectStore(BLOBS_STORE);
  for (const id of neededIds) {
    if (getManagedObjectUrlById(id)) { persistedSet.add(id); continue; }
    const req = store.get(id);
    req.onsuccess = () => {
      const found = req.result as { id: string; blob?: Blob } | undefined;
      if (found?.blob instanceof Blob) { loaded.set(id, found.blob); persistedSet.add(id); }
    };
  }
  await waitTx(tx, "读取图片二进制失败");
  return loaded;
}

export async function writePendingBlobs(
  db: IDBDatabase,
  pendingBlobs: Map<string, Blob>,
  persistedSet: Set<string>,
): Promise<void> {
  if (pendingBlobs.size === 0 || !db.objectStoreNames.contains(BLOBS_STORE)) return;
  for (const [id, blob] of pendingBlobs) {
    const tx = db.transaction(BLOBS_STORE, "readwrite");
    tx.objectStore(BLOBS_STORE).put({ id, blob, updatedAt: Date.now() });
    await waitTx(tx, "保存图片二进制失败");
    persistedSet.add(id);
  }
}

export async function dehydrateAndPersistOrderBlobs(
  db: IDBDatabase,
  accountId: string,
  order: ShiguangOrderState,
): Promise<ShiguangOrderState> {
  const persistedSet = getPersistedBlobSet(accountId);
  const pendingBlobs = new Map<string, Blob>();
  const dehydrated = dehydrateOrderState(
    {
      ...order,
      schemaVersion: order.schemaVersion ?? SHIGUANG_ORDER_SCHEMA_VERSION,
      orderRevision: order.orderRevision ?? 1,
      inputRevision: order.inputRevision ?? 1,
    },
    pendingBlobs,
    persistedSet,
  );
  // Write all blobs before metadata so a failed blob write never leaves dangling refs.
  await writePendingBlobs(db, pendingBlobs, persistedSet);
  return dehydrated;
}

export async function gcBlobsOnDb(
  db: IDBDatabase,
  accountId: string,
  extraProtectedBlobIds?: ReadonlySet<string>,
): Promise<{ deletedCount: number }> {
  if (!db.objectStoreNames.contains(BLOBS_STORE)) return { deletedCount: 0 };
  const hasJobs = db.objectStoreNames.contains(JOBS_STORE);
  const txStores = hasJobs ? [PROJECTS_STORE, JOBS_STORE, BLOBS_STORE] : [PROJECTS_STORE, BLOBS_STORE];
  const tx = db.transaction(txStores, "readwrite");

  let projects: unknown[] = [];
  let jobs: unknown[] = [];
  let blobKeys: unknown[] = [];
  let deletedIds: string[] = [];
  let aborted = false;
  let pending = hasJobs ? 3 : 2;

  const failScan = () => {
    if (aborted) return;
    aborted = true;
    try { tx.abort(); } catch { /* ignore */ }
  };

  const maybeDeleteOrphans = () => {
    if (aborted || (pending -= 1) > 0) return;
    const liveIds = new Set<string>(extraProtectedBlobIds);
    for (const record of projects) {
      if (isRecord(record) && isRecord(record.orderState)) {
        for (const id of collectOrderBlobRefIds(record.orderState as unknown as ShiguangOrderState)) liveIds.add(id);
      }
    }
    for (const job of jobs) {
      if (isRecord(job) && Array.isArray(job.inputRefs)) {
        for (const id of collectJobBlobRefIds(job as unknown as JobBlobFields)) liveIds.add(id);
      }
    }
    deletedIds = blobKeys.filter((k): k is string => typeof k === "string" && !liveIds.has(k));
    const blobStore = tx.objectStore(BLOBS_STORE);
    for (const id of deletedIds) blobStore.delete(id);
  };

  const projReq = tx.objectStore(PROJECTS_STORE).getAll();
  projReq.onsuccess = () => { projects = Array.isArray(projReq.result) ? projReq.result : []; maybeDeleteOrphans(); };
  projReq.onerror = failScan;

  if (hasJobs) {
    const jobsReq = tx.objectStore(JOBS_STORE).getAll();
    jobsReq.onsuccess = () => { jobs = Array.isArray(jobsReq.result) ? jobsReq.result : []; maybeDeleteOrphans(); };
    jobsReq.onerror = failScan;
  }

  const blobKeysReq = tx.objectStore(BLOBS_STORE).getAllKeys();
  blobKeysReq.onsuccess = () => { blobKeys = Array.isArray(blobKeysReq.result) ? blobKeysReq.result : []; maybeDeleteOrphans(); };
  blobKeysReq.onerror = failScan;

  await waitTx(tx, "回收未引用图片失败");
  if (deletedIds.length === 0) return { deletedCount: 0 };
  const persistedSet = getPersistedBlobSet(accountId);
  for (const id of deletedIds) persistedSet.delete(id);
  return { deletedCount: deletedIds.length };
}

export async function gcUnreferencedShiguangBlobs(
  accountId: string,
  extraProtectedBlobIds?: ReadonlySet<string>,
): Promise<{ deletedCount: number }> {
  if (typeof indexedDB === "undefined") return { deletedCount: 0 };
  return withBlobGcMutex(accountId, async () => gcBlobsOnDb(await openShiguangDb(accountId), accountId, extraProtectedBlobIds));
}

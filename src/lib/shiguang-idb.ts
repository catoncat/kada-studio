import {
  createInitialShiguangOrder,
  SHIGUANG_ORDER_SCHEMA_VERSION,
  type ShiguangCutoutVersion,
  type ShiguangOrderState,
  type ShiguangShopRecipe,
} from "@/data/shiguang-catalog";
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

const DB_PREFIX = "kada_shiguang_v1_";
const DB_VERSION = 4;
const PROJECTS_STORE = "projects";
const SUMMARIES_STORE = "project_summaries";
const BLOBS_STORE = "blobs";
const RECIPES_STORE = "recipes";
const META_STORE = "meta";
const TOMBSTONES_STORE = "tombstones";
const JOBS_STORE = "jobs";
const MIGRATION_V2_KEY = "migration_v2";
const MAX_SAVED_PROJECTS = 40;
const INLINE_DATA_URL_THRESHOLD = 32_768;
const PREVIEW_THUMB_WIDTH = 480;
const PREVIEW_THUMB_HEIGHT = 240;

export type ShiguangJobKind = "auto-compose" | "ai-outside" | "ai-matting" | "ai-gaze-fix" | "ai-text-edit";
export type ShiguangJobStatus =
  | "queued"
  | "inflight"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted_unconfirmed"
  | "postprocess_failed"
  | "persist_failed";

export interface ShiguangPersistedJob {
  readonly jobId: string;
  readonly accountId: string;
  readonly projectId: string;
  readonly kind: ShiguangJobKind;
  readonly stage: string;
  readonly status: ShiguangJobStatus;
  readonly inputRevision: number;
  readonly inputRefs: readonly string[];
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly requestId?: string;
  readonly rawResultUrl?: string;
  readonly errorMessage?: string;
  readonly instruction?: string;
  readonly parentVersionId?: string;
  readonly allowAutoRedo?: boolean;
  readonly attempt?: number;
}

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
  readonly orderRevision?: number;
  readonly lastExportedRevision?: number;
  readonly lastExportedVersionId?: string;
  readonly activeCutoutVersionId?: string;
  readonly hasMissingAssets?: boolean;
  readonly retentionProtected?: boolean;
}

export interface ShiguangRetentionPressureInfo {
  readonly totalCount: number;
  readonly maxCount: number;
  readonly protectedCount: number;
  readonly evictableCount: number;
  readonly overLimit: boolean;
}

export class ShiguangProjectDeletedError extends Error {
  readonly projectId: string;
  constructor(projectId: string) {
    super("该制作记录已删除，无法继续保存");
    this.name = "ShiguangProjectDeletedError";
    this.projectId = projectId;
  }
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

interface MigrationMetaRecord {
  readonly key: string;
  readonly completed: boolean;
  readonly schemaVersion: number;
  readonly completedAt?: number;
}

const ACTIVE_JOB_STATUSES: ReadonlySet<ShiguangJobStatus> = new Set([
  "queued", "inflight", "interrupted_unconfirmed", "postprocess_failed", "persist_failed",
]);

const dbPromiseByAccount = new Map<string, Promise<IDBDatabase>>();
const persistedBlobIdsByAccount = new Map<string, Set<string>>();
const migratedAccounts = new Set<string>();
const migrationPromisesByAccount = new Map<string, Promise<{ migratedCount: number; failedCount: number }>>();

const accountKey = (accountId: string) => accountId || "default";

function getPersistedBlobSet(accountId: string): Set<string> {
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

export function resetShiguangDbConnectionsForTest(): void {
  for (const promise of dbPromiseByAccount.values()) {
    void promise.then((db) => db.close()).catch(() => undefined);
  }
  dbPromiseByAccount.clear();
  persistedBlobIdsByAccount.clear();
  migratedAccounts.clear();
  migrationPromisesByAccount.clear();
}

function openShiguangDb(accountId: string): Promise<IDBDatabase> {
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
    req.onerror = () => { dbPromiseByAccount.delete(key); reject(req.error ?? new Error("无法打开时光对望本地存储")); };
    req.onblocked = () => { dbPromiseByAccount.delete(key); reject(new Error("打开时光对望本地存储被阻塞")); };
  });
  dbPromiseByAccount.set(key, p);
  return p;
}

const idbReq = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("本地存储请求失败"));
  });

const waitTx = (tx: IDBTransaction, errMsg: string): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(errMsg));
    tx.onabort = () => reject(tx.error ?? new Error(`${errMsg}（事务中止）`));
  });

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

export function countCompletedSteps(order: ShiguangOrderState): number {
  if (!order.mainPhotoUrl) return 0;
  let done = 0;
  const photoOk = Boolean(order.faceDirection) && (order.peopleKind === "single" || Boolean(order.groupProtagonistNote.trim()));
  if (photoOk) done += 1;
  const wallOk = order.wall.kind === "builtin" ? Boolean(order.wall.styleId) : Boolean(order.wall.customWallUrl);
  const copyOk = order.copy.kind !== "custom" || Boolean(order.copy.maskDataUrl);
  if (wallOk && copyOk) done += 1;
  const figureOk = order.figureSource === "none" || Boolean(order.cutoutDataUrl);
  if (figureOk) done += 1;
  if (order.figureSource === "none" || Boolean(order.eyesIn)) done += 1;
  const sigOk = order.signature.kind === "none"
    || (order.signature.kind === "font" && Boolean(order.signature.text.trim()))
    || (order.signature.kind === "uploaded" && Boolean(order.signature.imageDataUrl));
  if (sigOk) done += 1;
  if (photoOk && wallOk && copyOk && figureOk) done += 1;
  return done;
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));
const isProjectRecord = (v: unknown): v is StoredProjectRecord =>
  isRecord(v) && typeof v.projectId === "string" && typeof v.title === "string" && typeof v.updatedAt === "number" && isRecord(v.orderState);
const isSummary = (v: unknown): v is SavedShiguangProjectSummary =>
  isRecord(v) && typeof v.projectId === "string" && typeof v.title === "string" && typeof v.updatedAt === "number";
const isJob = (v: unknown): v is ShiguangPersistedJob =>
  isRecord(v) && typeof v.jobId === "string" && typeof v.projectId === "string" && typeof v.kind === "string" && typeof v.status === "string" && Array.isArray(v.inputRefs);
const isRecipe = (v: unknown): v is ShiguangShopRecipe =>
  isRecord(v) && typeof v.id === "string" && typeof v.name === "string" && typeof v.createdAt === "number" && typeof v.wallStyleId === "string";
const isSampleThumb = (url?: string) => !url || url.startsWith("/shiguang/samples-thumb/");
const isUnexported = (lastExportedRev: number | undefined, orderRev: number) =>
  lastExportedRev === undefined || lastExportedRev < orderRev;

/** Single source of truth for traversing every image field on ShiguangOrderState. */
function mapOrderImages(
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

async function ensureOrderBlobFieldsOwned(order: ShiguangOrderState): Promise<ShiguangOrderState> {
  const unmanaged = new Map<string, Promise<string>>();
  mapOrderImages(order, (url) => {
    if (url.startsWith("blob:") && !getManagedBlobEntry(url) && !unmanaged.has(url)) {
      unmanaged.set(url, ensureOwnedManagedBlob(url));
    }
    return url;
  });
  if (unmanaged.size === 0) return order;
  const resolved = new Map<string, string>();
  await Promise.all(Array.from(unmanaged.entries()).map(async ([raw, p]) => { resolved.set(raw, await p); }));
  return mapOrderImages(order, (url) => resolved.get(url) ?? url);
}

function dehydrateField(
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

function dehydrateOrderState(order: ShiguangOrderState, pendingBlobs: Map<string, Blob>, persistedSet: Set<string>): ShiguangOrderState {
  const cache = new Map<string, string>();
  return mapOrderImages(order, (url) => dehydrateField(url, pendingBlobs, persistedSet, cache));
}

function collectOrderBlobRefIds(order: ShiguangOrderState): Set<string> {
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

function collectJobBlobRefIds(job: ShiguangPersistedJob): Set<string> {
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

function rehydrateOrderState(order: ShiguangOrderState, loadedBlobs: Map<string, Blob>): ShiguangOrderState {
  const missing: string[] = [];
  const next = mapOrderImages(order, (url, field) => rehydrateField(url, loadedBlobs, missing, field));
  return { ...next, missingAssetFields: missing.length > 0 ? missing : undefined };
}

function rehydrateJob(job: ShiguangPersistedJob, loadedBlobs: Map<string, Blob>): ShiguangPersistedJob {
  const missing: string[] = [];
  return {
    ...job,
    inputRefs: job.inputRefs.map((ref, i) => rehydrateField(ref, loadedBlobs, missing, `inputRefs[${i}]`)),
    rawResultUrl: job.rawResultUrl ? rehydrateField(job.rawResultUrl, loadedBlobs, missing, "rawResultUrl") : job.rawResultUrl,
  };
}

function buildSummaryFromRecord(record: StoredProjectRecord): SavedShiguangProjectSummary {
  const styleId = record.styleId || "01";
  const thumb = record.previewThumbUrl && record.previewThumbUrl.length <= 200_000
    ? record.previewThumbUrl
    : `/shiguang/samples-thumb/${styleId}.webp`;
  const o = record.orderState;
  const orderRevision = o.orderRevision ?? 1;
  return {
    projectId: record.projectId,
    title: record.title,
    customerName: typeof o.customerName === "string" ? o.customerName : "",
    orderNo: typeof o.orderNo === "string" ? o.orderNo : "",
    styleId,
    updatedAt: record.updatedAt,
    createdAt: record.createdAt,
    completedSteps: record.completedSteps,
    previewThumbUrl: thumb,
    hasMainPhoto: Boolean(o.mainPhotoUrl),
    orderRevision,
    lastExportedRevision: o.lastExportedRevision,
    lastExportedVersionId: o.lastExportedVersionId,
    activeCutoutVersionId: o.activeCutoutVersionId,
    hasMissingAssets: Boolean(o.missingAssetFields && o.missingAssetFields.length > 0),
    retentionProtected: isUnexported(o.lastExportedRevision, orderRevision),
  };
}

async function loadBlobsByIds(db: IDBDatabase, accountId: string, neededIds: ReadonlySet<string>): Promise<Map<string, Blob>> {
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
  await waitTx(tx, "读取图片二进制失败").catch(() => undefined);
  return loaded;
}

async function writePendingBlobs(db: IDBDatabase, pendingBlobs: Map<string, Blob>, persistedSet: Set<string>): Promise<void> {
  if (pendingBlobs.size === 0 || !db.objectStoreNames.contains(BLOBS_STORE)) return;
  for (const [id, blob] of pendingBlobs) {
    const tx = db.transaction(BLOBS_STORE, "readwrite");
    tx.objectStore(BLOBS_STORE).put({ id, blob, updatedAt: Date.now() });
    await waitTx(tx, "保存图片二进制失败");
    persistedSet.add(id);
  }
}

async function getProtectedProjectSet(
  db: IDBDatabase,
  summaries: readonly SavedShiguangProjectSummary[],
  extra?: ReadonlySet<string>,
): Promise<Set<string>> {
  const set = new Set<string>(extra);
  for (const item of summaries) {
    if (isUnexported(item.lastExportedRevision, item.orderRevision ?? 1)) set.add(item.projectId);
  }
  if (db.objectStoreNames.contains(JOBS_STORE)) {
    const raw = await idbReq(db.transaction(JOBS_STORE, "readonly").objectStore(JOBS_STORE).getAll()).catch(() => []);
    for (const job of Array.isArray(raw) ? raw : []) {
      if (isJob(job) && ACTIVE_JOB_STATUSES.has(job.status)) set.add(job.projectId);
    }
  }
  return set;
}

async function gcBlobsOnDb(
  db: IDBDatabase,
  accountId: string,
  extraProtectedBlobIds?: ReadonlySet<string>,
): Promise<{ deletedCount: number }> {
  if (!db.objectStoreNames.contains(BLOBS_STORE)) return { deletedCount: 0 };
  const liveIds = new Set<string>(extraProtectedBlobIds);
  const projectKeys = await idbReq(db.transaction(PROJECTS_STORE, "readonly").objectStore(PROJECTS_STORE).getAllKeys()).catch(() => []);
  for (const key of Array.isArray(projectKeys) ? projectKeys : []) {
    if (typeof key !== "string") continue;
    const record = await idbReq(db.transaction(PROJECTS_STORE, "readonly").objectStore(PROJECTS_STORE).get(key)).catch(() => null);
    if (isProjectRecord(record)) for (const id of collectOrderBlobRefIds(record.orderState)) liveIds.add(id);
  }
  if (db.objectStoreNames.contains(JOBS_STORE)) {
    const rawJobs = await idbReq(db.transaction(JOBS_STORE, "readonly").objectStore(JOBS_STORE).getAll()).catch(() => []);
    for (const job of Array.isArray(rawJobs) ? rawJobs : []) {
      if (isJob(job)) for (const id of collectJobBlobRefIds(job)) liveIds.add(id);
    }
  }
  const blobKeys = await idbReq(db.transaction(BLOBS_STORE, "readonly").objectStore(BLOBS_STORE).getAllKeys()).catch(() => []);
  const stale = (Array.isArray(blobKeys) ? blobKeys : []).filter((k): k is string => typeof k === "string" && !liveIds.has(k));
  if (stale.length === 0) return { deletedCount: 0 };

  const tx = db.transaction(BLOBS_STORE, "readwrite");
  const store = tx.objectStore(BLOBS_STORE);
  for (const id of stale) store.delete(id);
  await waitTx(tx, "回收未引用图片失败");
  const persistedSet = getPersistedBlobSet(accountId);
  for (const id of stale) persistedSet.delete(id);
  return { deletedCount: stale.length };
}

export async function gcUnreferencedShiguangBlobs(
  accountId: string,
  extraProtectedBlobIds?: ReadonlySet<string>,
): Promise<{ deletedCount: number }> {
  if (typeof indexedDB === "undefined") return { deletedCount: 0 };
  return gcBlobsOnDb(await openShiguangDb(accountId), accountId, extraProtectedBlobIds);
}

async function trimOverflowProjects(
  db: IDBDatabase,
  accountId: string,
  protectedProjectIds?: ReadonlySet<string>,
  protectedBlobIds?: ReadonlySet<string>,
): Promise<{ evictedIds: string[]; overLimitProtectedCount: number }> {
  const raw = await idbReq(db.transaction(SUMMARIES_STORE, "readonly").objectStore(SUMMARIES_STORE).getAll()).catch(() => []);
  const summaries = (Array.isArray(raw) ? raw : []).filter(isSummary).sort((a, b) => b.updatedAt - a.updatedAt);
  if (summaries.length <= MAX_SAVED_PROJECTS) return { evictedIds: [], overLimitProtectedCount: 0 };

  const protectedSet = await getProtectedProjectSet(db, summaries, protectedProjectIds);
  let remaining = summaries.length;
  const evictedIds: string[] = [];
  for (let i = summaries.length - 1; i >= 0 && remaining > MAX_SAVED_PROJECTS; i -= 1) {
    if (protectedSet.has(summaries[i].projectId)) continue;
    evictedIds.push(summaries[i].projectId);
    remaining -= 1;
  }
  if (evictedIds.length > 0) {
    const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE, JOBS_STORE], "readwrite");
    const projStore = tx.objectStore(PROJECTS_STORE);
    const sumStore = tx.objectStore(SUMMARIES_STORE);
    const jobIndex = tx.objectStore(JOBS_STORE).index("projectId");
    for (const id of evictedIds) {
      projStore.delete(id);
      sumStore.delete(id);
      const req = jobIndex.getAllKeys(id);
      req.onsuccess = () => {
        const jobStore = tx.objectStore(JOBS_STORE);
        for (const jk of Array.isArray(req.result) ? req.result : []) jobStore.delete(jk);
      };
    }
    await waitTx(tx, "清理过期制作记录失败").catch(() => undefined);
    await gcBlobsOnDb(db, accountId, protectedBlobIds).catch(() => undefined);
  }
  return { evictedIds, overLimitProtectedCount: Math.max(0, remaining - MAX_SAVED_PROJECTS) };
}

export async function checkShiguangRetentionPressure(
  accountId: string,
  protectedProjectIds?: ReadonlySet<string>,
): Promise<ShiguangRetentionPressureInfo> {
  if (typeof indexedDB === "undefined") {
    return { totalCount: 0, maxCount: MAX_SAVED_PROJECTS, protectedCount: 0, evictableCount: 0, overLimit: false };
  }
  const db = await openShiguangDb(accountId);
  const raw = await idbReq(db.transaction(SUMMARIES_STORE, "readonly").objectStore(SUMMARIES_STORE).getAll()).catch(() => []);
  const summaries = (Array.isArray(raw) ? raw : []).filter(isSummary);
  const protectedSet = await getProtectedProjectSet(db, summaries, protectedProjectIds);
  const protectedCount = summaries.filter((s) => protectedSet.has(s.projectId)).length;
  return {
    totalCount: summaries.length,
    maxCount: MAX_SAVED_PROJECTS,
    protectedCount,
    evictableCount: Math.max(0, summaries.length - protectedCount),
    overLimit: summaries.length > MAX_SAVED_PROJECTS,
  };
}

export async function ensureShiguangMigration(
  accountId: string,
): Promise<{ migratedCount: number; failedCount: number }> {
  if (typeof indexedDB === "undefined") return { migratedCount: 0, failedCount: 0 };
  const key = accountKey(accountId);
  if (migratedAccounts.has(key)) return { migratedCount: 0, failedCount: 0 };
  const inflight = migrationPromisesByAccount.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    const db = await openShiguangDb(accountId);
    const meta = (await idbReq(db.transaction(META_STORE, "readonly").objectStore(META_STORE).get(MIGRATION_V2_KEY)).catch(() => undefined)) as MigrationMetaRecord | undefined;
    if (meta?.completed && meta.schemaVersion === SHIGUANG_ORDER_SCHEMA_VERSION) {
      migratedAccounts.add(key);
      return { migratedCount: 0, failedCount: 0 };
    }
    const rawKeys = await idbReq(db.transaction(PROJECTS_STORE, "readonly").objectStore(PROJECTS_STORE).getAllKeys()).catch(() => []);
    const projectIds = (Array.isArray(rawKeys) ? rawKeys : []).filter((k): k is string => typeof k === "string");
    const persistedSet = getPersistedBlobSet(accountId);
    let migratedCount = 0;
    let failedCount = 0;

    for (const projectId of projectIds) {
      try {
        if (await idbReq(db.transaction(TOMBSTONES_STORE, "readonly").objectStore(TOMBSTONES_STORE).get(projectId))) continue;
        const [rawRecord, rawSummary] = await Promise.all([
          idbReq(db.transaction(PROJECTS_STORE, "readonly").objectStore(PROJECTS_STORE).get(projectId)),
          idbReq(db.transaction(SUMMARIES_STORE, "readonly").objectStore(SUMMARIES_STORE).get(projectId)),
        ]);
        if (!isProjectRecord(rawRecord)) continue;
        const o = rawRecord.orderState;
        if ((o.schemaVersion ?? 1) >= SHIGUANG_ORDER_SCHEMA_VERSION && isSummary(rawSummary)) continue;

        let cutoutVersions = o.cutoutVersions;
        let activeCutoutVersionId = o.activeCutoutVersionId;
        if (o.cutoutDataUrl && (!cutoutVersions || cutoutVersions.length === 0)) {
          const isRefined = (o.edgeRefine?.shrinkPx ?? 0) > 0 || (o.edgeRefine?.featherPx ?? 0) > 0;
          const legacy: ShiguangCutoutVersion = {
            id: "ver_legacy_1",
            // Refined legacy cutouts lost their un-feathered source; never fabricate rawCutoutUrl.
            rawCutoutUrl: isRefined ? "" : o.cutoutDataUrl,
            displayCutoutUrl: o.cutoutDataUrl,
            source: "legacy",
            label: o.cutoutSourceLabel || "历史人物版本",
            createdAt: rawRecord.updatedAt || Date.now(),
            figureSource: o.figureSource,
            mirror: Boolean(o.placement?.mirror),
            defaultEyesOut: o.eyesOut ?? null,
          };
          cutoutVersions = [legacy];
          activeCutoutVersionId = legacy.id;
        }
        const pendingBlobs = new Map<string, Blob>();
        const compactOrder = dehydrateOrderState(
          { ...o, schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION, orderRevision: o.orderRevision ?? 1, inputRevision: o.inputRevision ?? 1, cutoutVersions, activeCutoutVersionId },
          pendingBlobs,
          persistedSet,
        );
        await writePendingBlobs(db, pendingBlobs, persistedSet);
        const summary = buildSummaryFromRecord({ ...rawRecord, orderState: compactOrder });
        const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
        tx.objectStore(PROJECTS_STORE).put({ ...rawRecord, previewThumbUrl: summary.previewThumbUrl, orderState: compactOrder });
        tx.objectStore(SUMMARIES_STORE).put(summary);
        await waitTx(tx, "迁移历史制作记录失败");
        migratedCount += 1;
      } catch {
        failedCount += 1;
      }
    }

    if (failedCount === 0) {
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).put({ key: MIGRATION_V2_KEY, completed: true, schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION, completedAt: Date.now() } satisfies MigrationMetaRecord);
      await waitTx(tx, "写入迁移完成标记失败");
      migratedAccounts.add(key);
    }
    return { migratedCount, failedCount };
  })().finally(() => migrationPromisesByAccount.delete(key));

  migrationPromisesByAccount.set(key, task);
  return task;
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

export async function saveShiguangProject(
  accountId: string,
  order: ShiguangOrderState,
  previewThumbUrl: string,
  options?: { readonly protectedProjectIds?: ReadonlySet<string>; readonly protectedBlobIds?: ReadonlySet<string>; readonly allowSkipTrim?: boolean },
): Promise<SavedShiguangProjectSummary> {
  const now = Date.now();
  const styleId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
  const orderRevision = order.orderRevision ?? 1;
  const baseSummary: SavedShiguangProjectSummary = {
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
    orderRevision,
    lastExportedRevision: order.lastExportedRevision,
    lastExportedVersionId: order.lastExportedVersionId,
    activeCutoutVersionId: order.activeCutoutVersionId,
    hasMissingAssets: Boolean(order.missingAssetFields && order.missingAssetFields.length > 0),
    retentionProtected: isUnexported(order.lastExportedRevision, orderRevision),
  };
  if (typeof indexedDB === "undefined") return baseSummary;

  const db = await openShiguangDb(accountId);
  if (await isShiguangProjectTombstoned(accountId, order.projectId)) throw new ShiguangProjectDeletedError(order.projectId);

  const ownedOrder = await ensureOrderBlobFieldsOwned(order);
  const persistedSet = getPersistedBlobSet(accountId);
  const pendingBlobs = new Map<string, Blob>();
  const dehydrated = dehydrateOrderState(
    { ...ownedOrder, schemaVersion: ownedOrder.schemaVersion ?? SHIGUANG_ORDER_SCHEMA_VERSION, orderRevision, inputRevision: ownedOrder.inputRevision ?? 1, updatedAt: now },
    pendingBlobs,
    persistedSet,
  );
  // Write all blobs before metadata so a failed blob write never leaves dangling refs.
  await writePendingBlobs(db, pendingBlobs, persistedSet);

  let savedSummary = baseSummary;
  let tombstoned = false;
  let existingSummary: SavedShiguangProjectSummary | null = null;
  let pending = 2;
  const tx = db.transaction([TOMBSTONES_STORE, PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
  const commit = () => {
    pending -= 1;
    if (pending > 0) return;
    if (tombstoned) { tx.abort(); return; }
    const thumb = previewThumbUrl || (existingSummary && !isSampleThumb(existingSummary.previewThumbUrl) ? existingSummary.previewThumbUrl : `/shiguang/samples-thumb/${styleId || "01"}.webp`);
    savedSummary = { ...baseSummary, previewThumbUrl: thumb };
    tx.objectStore(PROJECTS_STORE).put({ projectId: order.projectId, title: order.title, styleId: styleId || "01", createdAt: order.createdAt, updatedAt: now, completedSteps: savedSummary.completedSteps, previewThumbUrl: thumb, orderState: dehydrated } satisfies StoredProjectRecord);
    tx.objectStore(SUMMARIES_STORE).put(savedSummary);
  };
  const tombReq = tx.objectStore(TOMBSTONES_STORE).get(order.projectId);
  tombReq.onsuccess = () => { tombstoned = Boolean(tombReq.result); commit(); };
  tombReq.onerror = () => commit();
  const sumReq = tx.objectStore(SUMMARIES_STORE).get(order.projectId);
  sumReq.onsuccess = () => { existingSummary = isSummary(sumReq.result) ? sumReq.result : null; commit(); };
  sumReq.onerror = () => commit();

  try {
    await waitTx(tx, "保存制作记录失败");
  } catch (err) {
    if (tombstoned) throw new ShiguangProjectDeletedError(order.projectId);
    throw err;
  }
  if (!options?.allowSkipTrim) await trimOverflowProjects(db, accountId, options?.protectedProjectIds, options?.protectedBlobIds);
  return savedSummary;
}

export async function listShiguangProjects(accountId: string): Promise<SavedShiguangProjectSummary[]> {
  if (typeof indexedDB === "undefined") return [];
  await ensureShiguangMigration(accountId);
  const db = await openShiguangDb(accountId);
  const raw = await idbReq(db.transaction(SUMMARIES_STORE, "readonly").objectStore(SUMMARIES_STORE).getAll());
  return (Array.isArray(raw) ? raw : []).filter(isSummary).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadShiguangProject(accountId: string, projectId: string): Promise<ShiguangOrderState | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openShiguangDb(accountId);
  const raw = await idbReq(db.transaction(PROJECTS_STORE, "readonly").objectStore(PROJECTS_STORE).get(projectId));
  if (!isProjectRecord(raw)) return null;
  const merged: ShiguangOrderState = { ...createInitialShiguangOrder(raw.styleId || "01", projectId), ...raw.orderState };
  return rehydrateOrderState(merged, await loadBlobsByIds(db, accountId, collectOrderBlobRefIds(merged)));
}

export async function duplicateShiguangProject(
  accountId: string,
  sourceProjectId: string,
): Promise<{ summary: SavedShiguangProjectSummary; order: ShiguangOrderState } | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openShiguangDb(accountId);
  const [rawRecord, rawSummary] = await Promise.all([
    idbReq(db.transaction(PROJECTS_STORE, "readonly").objectStore(PROJECTS_STORE).get(sourceProjectId)),
    idbReq(db.transaction(SUMMARIES_STORE, "readonly").objectStore(SUMMARIES_STORE).get(sourceProjectId)),
  ]);
  if (!isProjectRecord(rawRecord)) return null;
  const now = Date.now();
  const newProjectId = `sg_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const src = rawRecord.orderState;
  const cloned: ShiguangOrderState = {
    ...src,
    projectId: newProjectId,
    title: `${src.title || rawRecord.title} 副本`,
    createdAt: now,
    updatedAt: now,
    schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION,
    orderRevision: 1,
    inputRevision: 1,
    lastExportedRevision: undefined,
    lastExportedVersionId: undefined,
    auto: src.auto
      ? {
          ...src.auto,
          trace: src.auto.trace
            ? { ...src.auto.trace, figures: src.auto.trace.figures.filter((f) => !f.failed && f.issues !== undefined) }
            : undefined,
        }
      : undefined,
  };
  const srcSummary = isSummary(rawSummary) ? rawSummary : null;
  const thumb = srcSummary?.previewThumbUrl || rawRecord.previewThumbUrl || `/shiguang/samples-thumb/${rawRecord.styleId || "01"}.webp`;
  const summary = await saveShiguangProject(accountId, cloned, thumb);
  return { summary, order: (await loadShiguangProject(accountId, newProjectId)) ?? cloned };
}

export async function updateShiguangProjectOrderNo(
  accountId: string,
  projectId: string,
  orderNo: string,
): Promise<SavedShiguangProjectSummary | null> {
  if (typeof indexedDB === "undefined") return null;
  const trimmed = orderNo.trim().slice(0, 40);
  const db = await openShiguangDb(accountId);
  const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
  const projStore = tx.objectStore(PROJECTS_STORE);
  const sumStore = tx.objectStore(SUMMARIES_STORE);
  let rec: StoredProjectRecord | null = null;
  let sum: SavedShiguangProjectSummary | null = null;
  let updated: SavedShiguangProjectSummary | null = null;
  let pending = 2;
  const finish = () => {
    pending -= 1;
    if (pending > 0) return;
    if (rec) {
      const nextRev = (rec.orderState.orderRevision ?? 1) + 1;
      const nextRec: StoredProjectRecord = { ...rec, orderState: { ...rec.orderState, orderNo: trimmed, orderRevision: nextRev } };
      projStore.put(nextRec);
      const base = sum ?? buildSummaryFromRecord(nextRec);
      updated = { ...base, orderNo: trimmed, orderRevision: nextRev, retentionProtected: isUnexported(base.lastExportedRevision, nextRev) };
      sumStore.put(updated);
    } else if (sum) {
      const nextRev = (sum.orderRevision ?? 1) + 1;
      updated = { ...sum, orderNo: trimmed, orderRevision: nextRev, retentionProtected: isUnexported(sum.lastExportedRevision, nextRev) };
      sumStore.put(updated);
    }
  };
  const projReq = projStore.get(projectId);
  projReq.onsuccess = () => { rec = isProjectRecord(projReq.result) ? projReq.result : null; finish(); };
  projReq.onerror = () => finish();
  const sumReq = sumStore.get(projectId);
  sumReq.onsuccess = () => { sum = isSummary(sumReq.result) ? sumReq.result : null; finish(); };
  sumReq.onerror = () => finish();
  await waitTx(tx, "更新顾客编号失败");
  return updated;
}

export async function deleteShiguangProject(
  accountId: string,
  projectId: string,
  options?: { readonly protectedBlobIds?: ReadonlySet<string> },
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  const tx = db.transaction([TOMBSTONES_STORE, PROJECTS_STORE, SUMMARIES_STORE, JOBS_STORE], "readwrite");
  tx.objectStore(TOMBSTONES_STORE).put({ projectId, deletedAt: Date.now() });
  tx.objectStore(PROJECTS_STORE).delete(projectId);
  tx.objectStore(SUMMARIES_STORE).delete(projectId);
  const keysReq = tx.objectStore(JOBS_STORE).index("projectId").getAllKeys(projectId);
  keysReq.onsuccess = () => {
    const jobStore = tx.objectStore(JOBS_STORE);
    for (const jk of Array.isArray(keysReq.result) ? keysReq.result : []) jobStore.delete(jk);
  };
  await waitTx(tx, "删除制作记录失败");
  await gcBlobsOnDb(db, accountId, options?.protectedBlobIds).catch(() => undefined);
}

export async function putShiguangJob(accountId: string, job: ShiguangPersistedJob): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  if (await isShiguangProjectTombstoned(accountId, job.projectId)) throw new ShiguangProjectDeletedError(job.projectId);
  const unmanaged = new Map<string, Promise<string>>();
  for (const url of [...job.inputRefs, ...(job.rawResultUrl ? [job.rawResultUrl] : [])]) {
    if (url.startsWith("blob:") && !getManagedBlobEntry(url) && !unmanaged.has(url)) unmanaged.set(url, ensureOwnedManagedBlob(url));
  }
  const resolved = new Map<string, string>();
  await Promise.all(Array.from(unmanaged.entries()).map(async ([raw, p]) => { resolved.set(raw, await p); }));
  const persistedSet = getPersistedBlobSet(accountId);
  const pendingBlobs = new Map<string, Blob>();
  const cache = new Map<string, string>();
  const d = (url: string) => dehydrateField(resolved.get(url) ?? url, pendingBlobs, persistedSet, cache);
  const dehydratedJob: ShiguangPersistedJob = {
    ...job,
    inputRefs: job.inputRefs.map(d),
    rawResultUrl: job.rawResultUrl ? d(job.rawResultUrl) : job.rawResultUrl,
  };
  await writePendingBlobs(db, pendingBlobs, persistedSet);

  const tx = db.transaction([TOMBSTONES_STORE, JOBS_STORE], "readwrite");
  let tombstoned = false;
  tx.objectStore(TOMBSTONES_STORE).get(job.projectId).onsuccess = (ev) => {
    tombstoned = Boolean((ev.target as IDBRequest).result);
    if (tombstoned) { tx.abort(); return; }
    tx.objectStore(JOBS_STORE).put(dehydratedJob);
  };
  try {
    await waitTx(tx, "保存后台任务状态失败");
  } catch (err) {
    if (tombstoned) throw new ShiguangProjectDeletedError(job.projectId);
    throw err;
  }
}

export async function getShiguangJob(accountId: string, jobId: string): Promise<ShiguangPersistedJob | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openShiguangDb(accountId);
  const raw = await idbReq(db.transaction(JOBS_STORE, "readonly").objectStore(JOBS_STORE).get(jobId));
  if (!isJob(raw)) return null;
  return rehydrateJob(raw, await loadBlobsByIds(db, accountId, collectJobBlobRefIds(raw)));
}

export async function listShiguangJobs(accountId: string, projectId?: string): Promise<ShiguangPersistedJob[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openShiguangDb(accountId);
  const store = db.transaction(JOBS_STORE, "readonly").objectStore(JOBS_STORE);
  const raw = projectId ? await idbReq(store.index("projectId").getAll(projectId)) : await idbReq(store.getAll());
  const jobs = (Array.isArray(raw) ? raw : []).filter(isJob);
  const needed = new Set<string>();
  for (const j of jobs) for (const id of collectJobBlobRefIds(j)) needed.add(id);
  const blobs = await loadBlobsByIds(db, accountId, needed);
  return jobs.map((j) => rehydrateJob(j, blobs)).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteShiguangJob(accountId: string, jobId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  const tx = db.transaction(JOBS_STORE, "readwrite");
  tx.objectStore(JOBS_STORE).delete(jobId);
  await waitTx(tx, "删除后台任务记录失败");
}

export async function markInflightJobsInterrupted(accountId: string): Promise<ShiguangPersistedJob[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openShiguangDb(accountId);
  const raw = await idbReq(db.transaction(JOBS_STORE, "readonly").objectStore(JOBS_STORE).getAll());
  const now = Date.now();
  const updated = (Array.isArray(raw) ? raw : [])
    .filter(isJob)
    .filter((j) => j.status === "inflight" || j.status === "queued")
    .map<ShiguangPersistedJob>((j) => ({ ...j, status: "interrupted_unconfirmed", updatedAt: now }));
  if (updated.length === 0) return [];
  const tx = db.transaction(JOBS_STORE, "readwrite");
  const store = tx.objectStore(JOBS_STORE);
  for (const job of updated) store.put(job);
  await waitTx(tx, "更新未确认任务状态失败");
  const needed = new Set<string>();
  for (const j of updated) for (const id of collectJobBlobRefIds(j)) needed.add(id);
  const blobs = await loadBlobsByIds(db, accountId, needed);
  return updated.map((j) => rehydrateJob(j, blobs));
}

export async function saveShiguangShopRecipe(accountId: string, recipe: ShiguangShopRecipe): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  const tx = db.transaction(RECIPES_STORE, "readwrite");
  tx.objectStore(RECIPES_STORE).put(recipe);
  await waitTx(tx, "保存门店模板失败");
}

export async function listShiguangShopRecipes(accountId: string): Promise<ShiguangShopRecipe[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openShiguangDb(accountId);
  const raw = await idbReq(db.transaction(RECIPES_STORE, "readonly").objectStore(RECIPES_STORE).getAll());
  return (Array.isArray(raw) ? raw : []).filter(isRecipe).sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteShiguangShopRecipe(accountId: string, recipeId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  const tx = db.transaction(RECIPES_STORE, "readwrite");
  tx.objectStore(RECIPES_STORE).delete(recipeId);
  await waitTx(tx, "删除门店模板失败");
}

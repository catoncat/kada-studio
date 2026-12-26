import {
  collectJobBlobRefIds,
  dehydrateField,
  ensureUrlsOwned,
  getPersistedBlobSet,
  idbReq,
  isRecord,
  isShiguangProjectTombstoned,
  JOBS_STORE,
  loadBlobsByIds,
  openShiguangDb,
  rehydrateJobFields,
  ShiguangProjectDeletedError,
  TOMBSTONES_STORE,
  waitTx,
  writePendingBlobs,
} from "@/lib/shiguang-idb-blobs";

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

const ACTIVE_JOB_STATUSES: ReadonlySet<ShiguangJobStatus> = new Set([
  "queued", "inflight", "interrupted_unconfirmed", "postprocess_failed", "persist_failed",
]);

const isJob = (v: unknown): v is ShiguangPersistedJob =>
  isRecord(v) &&
  typeof v.jobId === "string" &&
  typeof v.projectId === "string" &&
  typeof v.kind === "string" &&
  typeof v.status === "string" &&
  Array.isArray(v.inputRefs);

export async function getActiveJobProjectIds(db: IDBDatabase): Promise<Set<string>> {
  const ids = new Set<string>();
  if (!db.objectStoreNames.contains(JOBS_STORE)) return ids;
  const raw = await idbReq(db.transaction(JOBS_STORE, "readonly").objectStore(JOBS_STORE).getAll()).catch(() => []);
  for (const job of Array.isArray(raw) ? raw : []) {
    if (isJob(job) && ACTIVE_JOB_STATUSES.has(job.status)) ids.add(job.projectId);
  }
  return ids;
}

export function deleteProjectJobsInTx(tx: IDBTransaction, projectId: string): void {
  tx.objectStore(JOBS_STORE).index("projectId").getAllKeys(projectId).onsuccess = (ev) => {
    const res = (ev.target as IDBRequest).result;
    const jobStore = tx.objectStore(JOBS_STORE);
    for (const jk of Array.isArray(res) ? res : []) jobStore.delete(jk);
  };
}

export async function putShiguangJob(accountId: string, job: ShiguangPersistedJob): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  if (await isShiguangProjectTombstoned(accountId, job.projectId)) throw new ShiguangProjectDeletedError(job.projectId);
  const resolved = await ensureUrlsOwned([...job.inputRefs, ...(job.rawResultUrl ? [job.rawResultUrl] : [])]);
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
  return rehydrateJobFields(raw, await loadBlobsByIds(db, accountId, collectJobBlobRefIds(raw)));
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
  return jobs.map((j) => rehydrateJobFields(j, blobs)).sort((a, b) => b.updatedAt - a.updatedAt);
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
  return updated.map((j) => rehydrateJobFields(j, blobs));
}

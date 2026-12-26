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
  withBlobGcMutex,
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
const TERMINAL_JOB_STATUSES: ReadonlySet<ShiguangJobStatus> = new Set(["completed", "failed", "cancelled"]);
const DEFAULT_TERMINAL_MAX_AGE_MS = 10 * 60 * 1000;
const DEFAULT_TERMINAL_KEEP_LATEST = 20;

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
  const resolved = await ensureUrlsOwned([...job.inputRefs, ...(job.rawResultUrl ? [job.rawResultUrl] : [])]);
  await withBlobGcMutex(accountId, async () => {
    const db = await openShiguangDb(accountId);
    if (await isShiguangProjectTombstoned(accountId, job.projectId)) throw new ShiguangProjectDeletedError(job.projectId);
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
  });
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
  const updated: ShiguangPersistedJob[] = [];
  for (const j of (Array.isArray(raw) ? raw : []).filter(isJob)) {
    if (j.status === "inflight") {
      updated.push({
        ...j,
        status: "interrupted_unconfirmed",
        errorMessage: "上次请求尚未收到结果，无法自动取回，重新生成可能产生新费用",
        updatedAt: now,
      });
    } else if (j.status === "queued") {
      updated.push({
        ...j,
        status: "cancelled",
        errorMessage: "页面刷新前尚未发出请求，未产生费用",
        updatedAt: now,
      });
    }
  }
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

export async function cleanupTerminalShiguangJobs(
  accountId: string,
  maxAgeMs = DEFAULT_TERMINAL_MAX_AGE_MS,
  keepLatest = DEFAULT_TERMINAL_KEEP_LATEST,
): Promise<number> {
  if (typeof indexedDB === "undefined") return 0;
  const db = await openShiguangDb(accountId);
  if (!db.objectStoreNames.contains(JOBS_STORE)) return 0;
  const now = Date.now();
  const tx = db.transaction(JOBS_STORE, "readwrite");
  const store = tx.objectStore(JOBS_STORE);
  let deletedCount = 0;

  const getAllReq = store.getAll();
  getAllReq.onsuccess = () => {
    const terminal = (Array.isArray(getAllReq.result) ? getAllReq.result : [])
      .filter(isJob)
      .filter((j) => TERMINAL_JOB_STATUSES.has(j.status))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const safeKeep = Math.max(0, keepLatest);
    for (let i = safeKeep; i < terminal.length; i += 1) {
      if (now - terminal[i].updatedAt >= maxAgeMs) {
        store.delete(terminal[i].jobId);
        deletedCount += 1;
      }
    }
  };
  getAllReq.onerror = () => {
    try { tx.abort(); } catch { /* ignore */ }
  };

  await waitTx(tx, "清理已完成任务记录失败");
  return deletedCount;
}

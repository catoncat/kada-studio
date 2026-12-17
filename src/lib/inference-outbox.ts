import type { InferenceReport } from "./inference-types";

interface Entry { key: string; report: InferenceReport }
const memories = new Map<string, Map<string, Entry>>();
const databases = new Map<string, Promise<IDBDatabase>>();
const loads = new Map<string, Promise<void>>();
const flushes = new Map<string, Promise<void>>();
function memory(accountId: string) {
  if (!memories.has(accountId)) memories.set(accountId, new Map());
  return memories.get(accountId)!;
}
function reportBatch(accountId: string) {
  const entries: Entry[] = [];
  for (const entry of memory(accountId).values()) {
    if (entries.length === 20 || new Blob([JSON.stringify([...entries, entry])]).size > 48_000) break;
    entries.push(entry);
  }
  return entries;
}
function open(accountId: string) {
  if (!databases.has(accountId)) databases.set(accountId, new Promise((resolve, reject) => {
    const request = indexedDB.open(`kada_inference_outbox:${accountId}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("reports", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
  return databases.get(accountId)!;
}
async function transact(accountId: string, operation: (store: IDBObjectStore) => void) {
  const database = await open(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction("reports", "readwrite");
    operation(tx.objectStore("reports"));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
function load(accountId: string) {
  if (!loads.has(accountId)) loads.set(accountId, transact(accountId, (store) => {
    const request = store.getAll();
    request.onsuccess = () => {
      for (const entry of request.result as Entry[]) if (!memory(accountId).has(entry.key)) memory(accountId).set(entry.key, entry);
    };
  }).catch(() => { /* Memory remains usable when persistent storage is unavailable. */ }));
  return loads.get(accountId)!;
}
export async function queueInferenceReport(accountId: string, report: InferenceReport) {
  await load(accountId);
  const key = report.kind === "attempt" ? `attempt:${report.id}` : `task:${report.id}:${report.updatedAt}`;
  const entry = { key, report: structuredClone(report) };
  memory(accountId).set(key, entry);
  await transact(accountId, (store) => store.put(entry)).catch(() => {
    console.warn("[kada-inference] 本地记录暂存失败，当前页面将继续尝试同步");
  });
}
export function flushInferenceReports(accountId: string): Promise<void> {
  const existing = flushes.get(accountId);
  if (existing) return existing;
  const pending = (async () => {
    await load(accountId);
    while (memory(accountId).size) {
      const entries = reportBatch(accountId);
      try {
        const response = await fetch("/api/inference/reports", { method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(5000),
          body: JSON.stringify({ accountId, reports: entries.map((entry) => entry.report) }), keepalive: true });
        if (!response.ok) return;
        const result = await response.json() as { accepted?: string[] };
        const accepted = entries.filter((entry) => result.accepted?.includes(entry.key));
        if (!accepted.length) return;
        // Delete durably before forgetting the memory copy. Replays are idempotent.
        await transact(accountId, (store) => { for (const entry of accepted) store.delete(entry.key); });
        for (const entry of accepted) memory(accountId).delete(entry.key);
      } catch { return; }
    }
  })().finally(() => { flushes.delete(accountId); });
  flushes.set(accountId, pending);
  return pending;
}
export function startInferenceReportSync(accountId: string) {
  const sync = () => { if (document.visibilityState !== "hidden") void flushInferenceReports(accountId); };
  const beacon = () => {
    const reports = reportBatch(accountId).map((entry) => entry.report);
    if (!reports.length) return;
    const body = JSON.stringify({ accountId, reports });
    if (new Blob([body]).size < 60_000) navigator.sendBeacon("/api/inference/reports", new Blob([body], { type: "application/json" }));
  };
  sync();
  const timer = window.setInterval(sync, 15_000);
  window.addEventListener("online", sync);
  window.addEventListener("pagehide", beacon);
  document.addEventListener("visibilitychange", sync);
  return () => {
    clearInterval(timer); window.removeEventListener("online", sync); window.removeEventListener("pagehide", beacon);
    document.removeEventListener("visibilitychange", sync);
  };
}

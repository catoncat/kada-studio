import type { GenerationJob } from "@/types/kada";
import { createTimeoutAbort } from "./abort-signal";
import { queueInferenceReport, flushInferenceReports } from "./inference-outbox";
import { safeText } from "./inference-types";

export async function synchronizeGenerationTasks(accountId: string, jobs: GenerationJob[]) {
  await Promise.all(jobs.map((job) => queueInferenceReport(accountId, {
    kind: "task", id: job.id, batchId: job.batchId || job.id, batchIndex: job.batchIndex,
    title: safeText(job.title, 180), sourceName: safeText(job.sourceName, 180), workspace: job.workspace,
    status: job.requiresConfirmation ? "uncertain" : job.status,
    // Give equal-millisecond status changes a deterministic order.
    updatedAt: job.updatedAt * 10 + ({ queued: 0, processing: 1, failed: 2, completed: 3 }[job.status]),
    error: safeText(job.error),
  })));
  void flushInferenceReports(accountId);
}
export async function readGenerationCallStates(jobs: GenerationJob[]) {
  const unfinished = jobs.filter((job) => job.status === "queued" || job.status === "processing");
  const states: Record<string, { started: boolean; traceId: string; status: string }> = {};
  for (let offset = 0; offset < unfinished.length; offset += 100) {
    const statusTimeout = createTimeoutAbort(5000);
    try {
      const response = await fetch("/api/inference/status", { method: "POST", headers: { "Content-Type": "application/json" },
        signal: statusTimeout.signal, body: JSON.stringify({ jobIds: unfinished.slice(offset, offset + 100).map((job) => job.id) }) });
      if (!response.ok) return undefined;
      Object.assign(states, (await response.json()).jobs);
    } catch { return undefined; } finally { statusTimeout.cleanup(); }
  }
  return states;
}

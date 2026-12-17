import { sanitizeUpstreamDetail } from "@/lib/upstream-errors";

export interface InferenceContext {
  jobId?: string; batchId?: string; batchIndex?: number;
  title?: string; sourceName?: string; workspace?: string; mode?: string;
}
export interface AttemptReport {
  kind: "attempt"; id: number; success: boolean; durationMs: number;
  upstreamStatus?: number; requestId?: string; inputTokens?: number;
  outputTokens?: number; totalTokens?: number; images?: number; error?: string;
}
export interface TaskReport {
  kind: "task"; id: string; batchId: string; batchIndex?: number;
  title: string; sourceName?: string; workspace: string;
  status: string; updatedAt: number; error?: string;
}
export type InferenceReport = AttemptReport | TaskReport;
export function safeCount(value: unknown, maximum = 2_147_483_647): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : undefined;
}
export function safeText(value: unknown, limit = 600): string {
  if (typeof value !== "string") return "";
  const redacted = value
    .replace(/("(?:api[_-]?key|authorization|password|secret|access[_-]?token)"\s*:\s*")[^"]*/gi, "$1[redacted]")
    .replace(/("(?:b64_json|base64|sourceDataUrl|referenceDataUrl)"\s*:\s*")[^"]*/gi, "$1[image]")
    .replace(/[A-Za-z0-9+/=_-]{256,}/g, "[encoded-data]")
    .replace(/([?&](?:token|key|secret|password|authorization|code|session)=)[^&\s]+/gi, "$1[redacted]");
  return sanitizeUpstreamDetail(redacted, limit);
}
export function cleanContext(input: unknown): InferenceContext {
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return { jobId: safeText(value.jobId, 100), batchId: safeText(value.batchId, 100),
    batchIndex: safeCount(value.batchIndex, 10000), title: safeText(value.title, 180),
    sourceName: safeText(value.sourceName, 180), workspace: safeText(value.workspace, 40), mode: safeText(value.mode, 60) };
}

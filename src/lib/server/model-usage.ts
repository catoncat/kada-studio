import { db } from "./database";
import type { ModelKind } from "./models";

interface UsageRecord {
  id: number;
  username: string;
  kind: ModelKind;
  modelId: string;
  modelName: string;
  startedAt: number;
  durationMs: number | null;
  status: "pending" | "success" | "failed";
  upstreamStatus: number | null;
  upstreamRequestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  imageCount: number | null;
  traceId: string | null;
  attemptNo: number;
  endpoint: string | null;
  error: string | null;
  contextJson: string | null;
  overdue: boolean;
}

export function readUsage(filters: { userId: string; from: number; until: number; before: number }) {
  const { userId, from, until, before } = filters;
  const where = "WHERE (? = '' OR user_id = ?) AND started_at >= ? AND started_at < ?";
  const values = [userId, userId, from, until] as const;
  const connection = db();
  const now = Date.now();
  const records = (connection.prepare(`
    SELECT id, username, kind, model_id AS modelId, model_name AS modelName, started_at AS startedAt,
      duration_ms AS durationMs, status, upstream_status AS upstreamStatus,
      upstream_request_id AS upstreamRequestId, input_tokens AS inputTokens, output_tokens AS outputTokens,
      total_tokens AS totalTokens, image_count AS imageCount, trace_id AS traceId,
      attempt_no AS attemptNo, endpoint, error_message AS error, context_json AS contextJson
    FROM usage ${where} AND id < ? ORDER BY id DESC LIMIT 51
  `).all(...values, before) as unknown as UsageRecord[]).map((row) => ({ ...row, overdue: row.status === "pending" && now - row.startedAt > 360_000 }));
  const totals = connection.prepare(`
    SELECT COUNT(*) AS requests, COUNT(CASE WHEN status = 'success' THEN 1 END) AS succeeded,
      COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
      SUM(total_tokens) AS tokens, COUNT(total_tokens) AS knownTokenRequests,
      COALESCE(SUM(image_count), 0) AS images
    FROM usage ${where} AND (trace_id IS NULL OR attempt_no > 0)
  `).get(...values) as { requests: number; succeeded: number; failed: number; tokens: number | null; knownTokenRequests: number; images: number };
  return {
    records: records.slice(0, 50),
    next: records.length > 50 ? records[49].id : null,
    totals,
  };
}

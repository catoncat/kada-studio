import type { Account } from "./accounts";
import { db } from "./database";
import type { ModelKind, UpstreamModel } from "./models";

function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export async function withUsage<T>(
  account: Account,
  model: UpstreamModel,
  run: (meter: {
    response: (response: Response, data?: unknown) => void;
    complete: (imageCount: number) => void;
  }) => Promise<T>,
): Promise<T> {
  const connection = db();
  const startedAt = Date.now();
  const { lastInsertRowid } = connection.prepare(`
    INSERT INTO usage (user_id, username, kind, model_id, model_name, started_at, status)
    VALUES (?, ?, ?, ?, ?, ?, 'pending')
  `).run(account.id, account.username, model.kind, model.modelId, model.name, startedAt);

  let status: "success" | "failed" = "failed";
  let upstreamStatus: number | null = null;
  let requestId: string | null = null;
  let input: number | null = null;
  let output: number | null = null;
  let total: number | null = null;
  let images: number | null = null;
  try {
    return await run({
      response(response, data) {
        upstreamStatus = response.status;
        const result = data as { id?: unknown; usage?: Record<string, unknown> } | null | undefined;
        requestId = (response.headers.get("x-request-id") || (typeof result?.id === "string" ? result.id : "")).slice(0, 200) || null;
        const usage = result?.usage;
        input = tokenCount(usage?.prompt_tokens ?? usage?.input_tokens);
        output = tokenCount(usage?.completion_tokens ?? usage?.output_tokens);
        total = tokenCount(usage?.total_tokens) ?? (input !== null && output !== null ? tokenCount(input + output) : null);
      },
      complete(imageCount) {
        status = "success";
        images = imageCount;
      },
    });
  } finally {
    connection.prepare(`
      UPDATE usage SET status = ?, duration_ms = ?, upstream_status = ?, upstream_request_id = ?,
        input_tokens = ?, output_tokens = ?, total_tokens = ?, image_count = ? WHERE id = ?
    `).run(status, Date.now() - startedAt, upstreamStatus, requestId, input, output, total, images, lastInsertRowid);
  }
}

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
}

export function readUsage(filters: { userId: string; from: number; until: number; before: number }) {
  const { userId, from, until, before } = filters;
  const where = "WHERE (? = '' OR user_id = ?) AND started_at >= ? AND started_at < ?";
  const values = [userId, userId, from, until] as const;
  const connection = db();
  const records = connection.prepare(`
    SELECT id, username, kind, model_id AS modelId, model_name AS modelName, started_at AS startedAt,
      duration_ms AS durationMs, status, upstream_status AS upstreamStatus,
      upstream_request_id AS upstreamRequestId, input_tokens AS inputTokens, output_tokens AS outputTokens,
      total_tokens AS totalTokens, image_count AS imageCount
    FROM usage ${where} AND id < ? ORDER BY id DESC LIMIT 51
  `).all(...values, before) as unknown as UsageRecord[];
  const totals = connection.prepare(`
    SELECT COUNT(*) AS requests, COUNT(CASE WHEN status = 'success' THEN 1 END) AS succeeded,
      COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
      SUM(total_tokens) AS tokens, COUNT(total_tokens) AS knownTokenRequests,
      COALESCE(SUM(image_count), 0) AS images
    FROM usage ${where}
  `).get(...values) as { requests: number; succeeded: number; failed: number; tokens: number | null; knownTokenRequests: number; images: number };
  return {
    records: records.slice(0, 50),
    next: records.length > 50 ? records[49].id : null,
    totals,
  };
}

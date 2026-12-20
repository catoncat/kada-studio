import { db, transaction } from "./database";
import type { Account } from "./accounts";
import { findModel } from "./models";
import { RequestInputError } from "./http";
import { reportServerError } from "./shipbox-errors";
import { safeCount, safeText, type AttemptReport, type InferenceContext } from "@/lib/inference-types";

export class InferenceSlotsFull extends Error {}
interface UsageRow {
  id: number; user_id: string; kind: "image" | "agent"; username: string;
  model_id: string; model_name: string; trace_id: string; attempt_no: number;
  parent_id: number | null; started_at: number; status: string; context_json: string | null;
}

export function isAllowedInferenceEndpoint(endpoint: string): boolean {
  return (
    ["/images/generations", "/images/edits", "/chat/completions"].includes(endpoint) ||
    /^\/v1beta\/models\/[a-zA-Z0-9._-]+:generateContent$/.test(endpoint)
  );
}

export function beginInferenceAttempt(account: Account, parentId: unknown, attemptKey: unknown, endpoint: unknown) {
  if (!Number.isSafeInteger(parentId) || typeof attemptKey !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(attemptKey)
    || !isAllowedInferenceEndpoint(String(endpoint))) {
    throw new RequestInputError("调用参数无效");
  }
  return transaction((connection) => {
    const root = connection.prepare("SELECT * FROM usage WHERE id = ? AND user_id = ? AND parent_id IS NULL")
      .get(Number(parentId), account.id) as unknown as UsageRow | undefined;
    if (!root) throw new RequestInputError("请求不存在");
    const model = findModel(root.kind, root.model_id);
    if (!model) throw new RequestInputError("该模型已停用，请重新选择");
    const existing = connection.prepare("SELECT id, attempt_no, status, lease_until FROM usage WHERE user_id = ? AND attempt_key = ?")
      .get(account.id, attemptKey) as { id: number; attempt_no: number; status: string; lease_until: number | null } | undefined;
    if (existing) {
      if (existing.status !== "pending" || !existing.lease_until || existing.lease_until <= Date.now()) throw new RequestInputError("本次调用已结束或过期，请核对结果后重新发起");
      return { id: existing.id, attempt: existing.attempt_no, traceId: root.trace_id, model };
    }
    const now = Date.now();
    const configured = Number(process.env.KADA_UPSTREAM_CONCURRENCY || 6);
    const limit = Number.isInteger(configured) && configured > 0 ? Math.min(configured, 24) : 6;
    const occupied = connection.prepare("SELECT COUNT(*) AS count FROM usage WHERE kind = ? AND status = 'pending' AND lease_until > ?")
      .get(root.kind, now) as { count: number };
    if (occupied.count >= limit) throw new InferenceSlotsFull();
    const lease = now + (root.kind === "image" ? 390_000 : 75_000);
    let id = root.id;
    let attempt = 1;
    if (root.attempt_no === 0 && root.status === "pending") {
      connection.prepare("UPDATE usage SET attempt_no = 1, attempt_key = ?, endpoint = ?, lease_until = ?, started_at = ? WHERE id = ?")
        .run(attemptKey, String(endpoint), lease, now, id);
    } else {
      const latest = connection.prepare("SELECT MAX(attempt_no) AS count FROM usage WHERE id = ? OR parent_id = ?")
        .get(root.id, root.id) as { count: number };
      attempt = latest.count + 1;
      id = Number(connection.prepare(`INSERT INTO usage
        (user_id, username, kind, model_id, model_name, started_at, status, trace_id, parent_id, attempt_no, attempt_key, endpoint, lease_until, context_json)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`)
        .run(account.id, account.username, root.kind, model.modelId, model.name, now, root.trace_id, root.id,
          attempt, attemptKey, String(endpoint), lease, root.context_json).lastInsertRowid);
    }
    return { id, attempt, traceId: root.trace_id, model };
  });
}

export function saveInferenceReports(account: Account, inputs: unknown[], legacy = false) {
  if (inputs.length > 20) throw new RequestInputError("记录数量过多");
  const failures: { message: string; traceId: string; status?: number }[] = [];
  const accepted = transaction((connection) => inputs.map((raw) => {
    if (!raw || typeof raw !== "object") throw new RequestInputError("记录格式无效");
    const input = raw as Record<string, unknown>;
    if (input.kind === "task") {
      const id = safeText(input.id, 100), batchId = safeText(input.batchId, 100);
      const updatedAt = safeCount(input.updatedAt, Number.MAX_SAFE_INTEGER);
      const status = String(input.status);
      if (!id || !batchId || updatedAt === undefined || !["queued", "processing", "completed", "failed", "uncertain"].includes(status)) {
        throw new RequestInputError("任务记录格式无效");
      }
      connection.prepare(`INSERT INTO generation_tasks
        (user_id, task_id, batch_id, batch_index, title, source_name, workspace, status, error_message, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, task_id) DO UPDATE SET
        batch_id=excluded.batch_id, batch_index=excluded.batch_index, title=excluded.title,
        source_name=excluded.source_name, workspace=excluded.workspace, status=excluded.status,
        error_message=excluded.error_message, updated_at=excluded.updated_at
        WHERE excluded.updated_at > generation_tasks.updated_at`)
        .run(account.id, id, batchId, safeCount(input.batchIndex, 10000) ?? null, safeText(input.title, 180),
          safeText(input.sourceName, 180), safeText(input.workspace, 40), status, safeText(input.error), updatedAt);
      return `task:${id}:${updatedAt}`;
    }
    if (!Number.isSafeInteger(input.id) || typeof input.success !== "boolean") throw new RequestInputError("调用记录格式无效");
    const row = connection.prepare("SELECT * FROM usage WHERE id = ? AND user_id = ?").get(Number(input.id), account.id) as unknown as UsageRow | undefined;
    if (!row) throw new RequestInputError("请求不存在或属于其他账号");
    const incoming = input as unknown as AttemptReport;
    const inputTokens = safeCount(incoming.inputTokens), outputTokens = safeCount(incoming.outputTokens);
    const total = safeCount(incoming.totalTokens) ?? (inputTokens !== undefined && outputTokens !== undefined ? safeCount(inputTokens + outputTokens) : undefined);
    const upstreamStatus = safeCount(incoming.upstreamStatus, 599);
    const error = incoming.success ? "" : safeText(incoming.error) || (upstreamStatus ? `HTTP ${upstreamStatus}` : "未收到完整结果");
    const changed = connection.prepare(`UPDATE usage SET status = ?, duration_ms = ?, upstream_status = ?,
      upstream_request_id = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?, image_count = ?,
      error_message = ?, reported_at = ?, lease_until = NULL, attempt_no = MAX(attempt_no, ?) WHERE id = ? AND status = 'pending'`)
      .run(incoming.success ? "success" : "failed", safeCount(incoming.durationMs, 86_400_000) ?? Math.max(0, Date.now() - row.started_at),
        upstreamStatus !== undefined && upstreamStatus >= 100 ? upstreamStatus : null, safeText(incoming.requestId, 200) || null,
        inputTokens ?? null, outputTokens ?? null, total ?? null,
        incoming.success ? Math.min(safeCount(incoming.images) ?? 0, row.kind === "image" ? 1 : 0) : 0,
        error || null, Date.now(), legacy ? 1 : 0, row.id).changes;
    if (changed && !incoming.success) {
      const context = JSON.parse(row.context_json || "{}") as InferenceContext;
      failures.push({ message: `${row.model_id} ${row.trace_id || row.id} #${row.attempt_no} ${context.title || ""}: ${error}`, traceId: row.trace_id || String(row.id), status: upstreamStatus });
    }
    return `attempt:${row.id}`;
  }));
  for (const failure of failures) {
    console.warn("[kada-inference] browser-reported failure", failure.traceId, failure.message);
    reportServerError({ route: "/api/inference", method: "CLIENT", status: failure.status,
      kind: failure.status ? "http_5xx" : "network_fail", errorName: "DirectInferenceError", error: new Error(failure.message),
      requestId: failure.traceId, actorRole: account.role });
  }
  return accepted;
}
export function readBatchTasks(userId = "") {
  return db().prepare(`SELECT user_id AS userId, task_id AS taskId, batch_id AS batchId, title,
    source_name AS sourceName, workspace, status, error_message AS error, updated_at AS updatedAt
    FROM generation_tasks WHERE (? = '' OR user_id = ?)
    ORDER BY CASE WHEN status IN ('queued', 'processing', 'uncertain') THEN 0 ELSE 1 END, updated_at DESC LIMIT 100`).all(userId, userId) as unknown as {
      userId: string; taskId: string; batchId: string; title: string; sourceName: string; workspace: string;
      status: string; error: string; updatedAt: number;
    }[];
}

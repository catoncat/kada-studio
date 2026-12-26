import { db } from "./database";
import { WORKSPACE_FOLDER_NAME } from "@/types/kada";
import { AI_FEATURES, type AiFeature } from "./ai-usage";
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
  /** 服务器代为调用的 AI 功能；空表示生图或助手。 */
  feature: AiFeature | null;
  costMicroCny: number | null;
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
      attempt_no AS attemptNo, endpoint, error_message AS error, context_json AS contextJson,
      feature, cost_micro_cny AS costMicroCny
    FROM usage ${where} AND id < ? ORDER BY id DESC LIMIT 51
  `).all(...values, before) as unknown as UsageRecord[]).map((row) => ({ ...row, overdue: row.status === "pending" && now - row.startedAt > 360_000 }));
  const totals = connection.prepare(`
    SELECT COUNT(*) AS requests, COUNT(CASE WHEN status = 'success' THEN 1 END) AS succeeded,
      COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
      COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending,
      SUM(total_tokens) AS tokens, COUNT(total_tokens) AS knownTokenRequests,
      COALESCE(SUM(image_count), 0) AS images
    FROM usage ${where}
  `).get(...values) as { requests: number; succeeded: number; failed: number; pending: number; tokens: number | null; knownTokenRequests: number; images: number };
  return {
    records: records.slice(0, 50),
    next: records.length > 50 ? records[49].id : null,
    totals,
  };
}

/** AI 消耗分两块：自有服务是服务器代为调用的识别、选墙和检查，按 Token 计价；图片应用是各工作区的生图，没有单价，只记张数。 */
export function readAiSpend(from: number) {
  const connection = db();
  const services = connection.prepare(`
    SELECT feature, GROUP_CONCAT(DISTINCT model_name) AS models, COUNT(*) AS calls,
      COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
      COALESCE(SUM(input_tokens), 0) AS inputTokens, COALESCE(SUM(output_tokens), 0) AS outputTokens,
      COALESCE(SUM(cost_micro_cny), 0) AS costMicroCny
    FROM usage WHERE started_at >= ? AND feature IS NOT NULL GROUP BY feature ORDER BY costMicroCny DESC
  `).all(from) as unknown as {
    feature: AiFeature; models: string; calls: number; failed: number; inputTokens: number; outputTokens: number; costMicroCny: number;
  }[];
  const apps = connection.prepare(`
    SELECT kind, COALESCE(json_extract(context_json, '$.workspace'), '') AS workspace, GROUP_CONCAT(DISTINCT model_name) AS models,
      COUNT(*) AS calls, COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed, COALESCE(SUM(image_count), 0) AS images
    FROM usage WHERE started_at >= ? AND feature IS NULL AND (trace_id IS NULL OR attempt_no > 0)
    GROUP BY kind, workspace ORDER BY images DESC, calls DESC
  `).all(from) as unknown as {
    kind: ModelKind; workspace: string; models: string; calls: number; failed: number; images: number;
  }[];
  const names: Readonly<Record<string, string>> = WORKSPACE_FOLDER_NAME;
  return {
    services: services.map((row) => ({ ...row, label: AI_FEATURES[row.feature] ?? row.feature })),
    apps: apps.map((row) => ({ ...row, label: row.kind === "agent" ? "提示词助手" : names[row.workspace] ?? "未标注应用" })),
  };
}

import { NextRequest } from "next/server";
import { db } from "@/lib/server/database";
import { RequestInputError } from "@/lib/server/http";
import { authorizeInference, inferenceInput, inferenceJson as json, inferenceError } from "@/lib/server/inference-http";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  try {
    const account = await authorizeInference(req);
    if (!account) return json({ error: "请先登录" }, 401);
    const input = await inferenceInput(req);
    if (!Array.isArray(input.jobIds) || input.jobIds.length > 100 || input.jobIds.some((id) => typeof id !== "string" || id.length > 100)) {
      throw new RequestInputError("任务编号无效");
    }
    if (!input.jobIds.length) return json({ jobs: {} });
    const rows = db().prepare(`SELECT json_extract(context_json, '$.jobId') AS jobId, trace_id AS traceId,
      attempt_no AS attempt, status, upstream_status AS upstreamStatus FROM usage WHERE user_id = ?
      AND json_extract(context_json, '$.jobId') IN (${input.jobIds.map(() => "?").join(",")}) ORDER BY id DESC`)
      .all(account.id, ...input.jobIds as string[]) as unknown as { jobId: string; traceId: string; attempt: number; status: string; upstreamStatus: number | null }[];
    const jobs: Record<string, { started: boolean; traceId: string; status: string; upstreamStatus: number | null }> = {};
    for (const row of rows) if (!jobs[row.jobId]) {
      jobs[row.jobId] = { started: row.attempt > 0, traceId: row.traceId, status: row.status, upstreamStatus: row.upstreamStatus };
    }
    return json({ jobs });
  } catch (error) { return inferenceError(error, "/api/inference/status"); }
}

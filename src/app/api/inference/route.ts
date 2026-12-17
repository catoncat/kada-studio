import { NextRequest, NextResponse } from "next/server";
import { getAccount } from "@/lib/server/accounts";
import { db } from "@/lib/server/database";
import { findModel } from "@/lib/server/models";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

function json(value: unknown) {
  return NextResponse.json(value, { headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" } });
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

async function authorize(req: NextRequest) {
  // Disallow cross-origin credential delivery even for a signed-in browser.
  if (req.headers.get("sec-fetch-site") === "cross-site") return undefined;
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (origin && new URL(origin).host !== host) return undefined;
  return getAccount();
}

export async function POST(req: NextRequest) {
  try {
    const account = await authorize(req);
    if (!account) return apiError("请先登录", 401);
    const input = await jsonObject(req);
    if (input.kind !== "image" && input.kind !== "agent") throw new RequestInputError("模型类型无效");
    const model = findModel(input.kind, typeof input.modelId === "string" ? input.modelId : "");
    if (!model) return input.kind === "agent" ? json({ model: null }) : apiError("该模型不可用，请重新选择", 400);
    const { lastInsertRowid } = db().prepare(`
      INSERT INTO usage (user_id, username, kind, model_id, model_name, started_at, status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending')
    `).run(account.id, account.username, model.kind, model.modelId, model.name, Date.now());
    return json({ id: Number(lastInsertRowid), model: {
      modelId: model.modelId, baseUrl: model.baseUrl, apiKey: model.apiKey, outputSizes: model.outputSizes,
    } });
  } catch (error) {
    return apiError(error instanceof RequestInputError ? error.message : "暂时无法读取模型配置", error instanceof RequestInputError ? 400 : 503);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const account = await authorize(req);
    if (!account) return apiError("请先登录", 401);
    const input = await jsonObject(req);
    if (!Number.isSafeInteger(input.id) || typeof input.success !== "boolean") throw new RequestInputError("记录格式无效");
    const upstreamStatus = count(input.upstreamStatus);
    const images = count(input.images);
    const tokens = [count(input.inputTokens), count(input.outputTokens), count(input.totalTokens)];
    const requestId = typeof input.requestId === "string" ? input.requestId.slice(0, 200) : null;
    const result = db().prepare(`
      UPDATE usage SET status = ?, duration_ms = MAX(0, ? - started_at), upstream_status = ?,
        upstream_request_id = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?, image_count = ?
      WHERE id = ? AND user_id = ? AND status = 'pending'
    `).run(input.success ? "success" : "failed", Date.now(),
      upstreamStatus !== null && upstreamStatus >= 100 && upstreamStatus <= 599 ? upstreamStatus : null,
      requestId, ...tokens, input.success && images !== null ? Math.min(images, 1) : 0,
      Number(input.id), account.id);
    return json({ success: Boolean(result.changes) });
  } catch (error) {
    return apiError(error instanceof RequestInputError ? error.message : "暂时无法保存使用记录", error instanceof RequestInputError ? 400 : 503);
  }
}

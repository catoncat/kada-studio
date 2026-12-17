import { NextRequest, NextResponse } from "next/server";
import { getAccount } from "./accounts";
import { RequestInputError } from "./http";
import { createRequestId, reportServerError } from "./shipbox-errors";

export async function authorizeInference(req: NextRequest) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return undefined;
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  try { if (origin && new URL(origin).host !== host) return undefined; } catch { return undefined; }
  return getAccount();
}
export function inferenceJson(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" } });
}
export async function inferenceInput(req: NextRequest) {
  if (Number(req.headers.get("content-length")) > 64_000) throw new RequestInputError("记录过大");
  const text = await req.text();
  if (new TextEncoder().encode(text).length > 64_000) throw new RequestInputError("记录过大");
  let value;
  try { value = JSON.parse(text); } catch { throw new RequestInputError("记录格式无效"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RequestInputError("记录格式无效");
  return value as Record<string, unknown>;
}
export function inferenceError(error: unknown, route: string) {
  if (error instanceof RequestInputError) return inferenceJson({ error: error.message }, 400);
  const requestId = createRequestId();
  reportServerError({ route, method: "POST", status: 503, error, requestId });
  return inferenceJson({ error: "暂时无法保存请求记录", requestId }, 503);
}

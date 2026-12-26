import { NextRequest } from "next/server";
import { authorizeInference, inferenceJson } from "@/lib/server/inference-http";
import { executeProxyGenerate, type ProxyGenerateRequest } from "@/lib/server/proxy-generate";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 360;

const MAX_BODY_BYTES = 25 * 1024 * 1024;

class BodyTooLargeError extends Error {}

async function readBodyWithLimit(req: NextRequest, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new BodyTooLargeError("请求体超过 25 MB 上限");
  }
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLargeError("请求体超过 25 MB 上限");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

export async function POST(req: NextRequest) {
  try {
    const account = await authorizeInference(req);
    if (!account) return inferenceJson({ error: "请先登录" }, 401);

    let rawText: string;
    try {
      rawText = await readBodyWithLimit(req, MAX_BODY_BYTES);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        return inferenceJson({ error: error.message, code: "PAYLOAD_TOO_LARGE" }, 413);
      }
      throw error;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawText);
    } catch {
      return inferenceJson({ error: "请求格式无效" }, 400);
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return inferenceJson({ error: "请求格式无效" }, 400);
    }

    const result = await executeProxyGenerate(
      account,
      payload as ProxyGenerateRequest,
      req.signal,
    );

    if (result.ok) {
      return inferenceJson({
        resultUrl: result.resultUrl,
        model: result.model,
        finalPrompt: result.finalPrompt,
        requestId: result.requestId,
      });
    }

    return inferenceJson(
      {
        error: result.error,
        ...(result.code ? { code: result.code } : {}),
        ...(result.requestId ? { requestId: result.requestId } : {}),
        ...(result.resultUnknown ? { resultUnknown: true } : {}),
        ...(result.retryAfterMs !== undefined ? { retryAfterMs: result.retryAfterMs } : {}),
      },
      result.status,
    );
  } catch (error) {
    const requestId = createRequestId();
    reportServerError({
      route: "/api/proxy/generate",
      method: "POST",
      status: 500,
      error,
      requestId,
    });
    return inferenceJson({ error: "生图服务暂时异常，请稍后重试", requestId }, 500);
  }
}

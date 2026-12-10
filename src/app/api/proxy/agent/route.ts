import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getAccount } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import { withUsage } from "@/lib/server/model-usage";
import { findModel } from "@/lib/server/models";
import {
  buildAgentLocalFallback,
  compileAgentMessages,
  extractTextFromChoiceContent,
  parseAgentJsonResponse,
  type CompileAgentRequest,
} from "@/lib/prompt-compiler";

class InvalidStaticAssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidStaticAssetError";
  }
}

async function resolveStaticAssetToDataUrl(urlOrData?: string): Promise<string> {
  const trimmed = (urlOrData || "").trim();
  if (!trimmed) return "";
  if (
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://")
  ) {
    return trimmed;
  }

  if (
    trimmed.startsWith("/preset-assets/") ||
    trimmed.startsWith("/test-samples/")
  ) {
    const cleanPath = trimmed.split("?")[0];
    const publicDir = path.resolve(process.cwd(), "public");
    const allowedRoots = [
      path.join(publicDir, "preset-assets") + path.sep,
      path.join(publicDir, "test-samples") + path.sep,
    ];
    const absPath = path.resolve(publicDir, "." + cleanPath);
    if (!allowedRoots.some((root) => absPath.startsWith(root))) {
      throw new InvalidStaticAssetError("非法的本地静态资源路径");
    }
    const buf = await fs.readFile(absPath);
    const ext = path.extname(absPath).toLowerCase();
    const mime =
      ext === ".webp"
        ? "image/webp"
        : ext === ".png"
          ? "image/png"
          : ext === ".gif"
            ? "image/gif"
            : "image/jpeg";
    return `data:${mime};base64,${buf.toString("base64")}`;
  }

  return "";
}

export async function POST(req: NextRequest) {
  try {
    const account = await getAccount();
    if (!account) return apiError("请先登录", 401);

    const input = await jsonObject(req) as unknown as CompileAgentRequest;
    const model = findModel("agent");
    const originalImageDataUrls = await resolveImages(input.originalImageDataUrls);
    const referenceImageDataUrls = await resolveImages(input.referenceImageDataUrls);
    const resolved = { ...input, originalImageDataUrls, referenceImageDataUrls };
    req.signal.throwIfAborted();

    if (model) {
      const compiled = compileAgentMessages(resolved);
      const result = await withUsage(account, model, async (meter) => {
        try {
          const response = await fetch(`${model.baseUrl}/chat/completions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${model.apiKey}` },
            redirect: "error",
            signal: AbortSignal.any([req.signal, AbortSignal.timeout(45_000)]),
            body: JSON.stringify({ model: model.modelId, messages: compiled.messages }),
          });
          meter.response(response);
          const data = await response.json().catch(() => null);
          meter.response(response, data);
          if (!response.ok) return null;
          const text = extractTextFromChoiceContent(data?.choices?.[0]?.message?.content).trim();
          if (!text) return null;
          const parsed = parseAgentJsonResponse(text);
          meter.complete(0);
          return parsed || { response: text.slice(0, 500), optimizedPrompt: text.slice(0, 420) };
        } catch (error) {
          if (req.signal.aborted) throw error;
          return null;
        }
      });
      if (result) return NextResponse.json({
        success: true, ...result, model: model.modelId, routeUsed: "proxy", usedFallback: false,
      });
    }

    req.signal.throwIfAborted();
    const fallback = buildAgentLocalFallback(resolved);
    return NextResponse.json({
      success: true, ...fallback, model: "local-compiler", routeUsed: "local-fallback", usedFallback: true,
    });
  } catch (error) {
    if (req.signal.aborted) {
      return NextResponse.json({ success: false, code: "ABORTED", error: "请求已取消" }, { status: 499 });
    }
    if (error instanceof InvalidStaticAssetError || error instanceof RequestInputError) return apiError(error.message, 400);
    const requestId = createRequestId();
    console.error("[kada-proxy:agent] request failed", requestId);
    reportServerError({ route: "/api/proxy/agent", method: "POST", status: 502, error, requestId });
    return apiError("助手请求失败，请稍后重试", 502, requestId);
  }
}

async function resolveImages(input: string[] | undefined) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.some((value) => typeof value !== "string")) {
    throw new InvalidStaticAssetError("图片素材格式无效");
  }
  return (await Promise.all(input.slice(0, 6).map(resolveStaticAssetToDataUrl))).filter(Boolean);
}

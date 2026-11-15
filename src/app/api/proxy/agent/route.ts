import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_KADA_SETTINGS,
  FALLBACK_UPSTREAM_ENDPOINT,
} from "@/types/kada";
import {
  extractProvidedAccessCode,
  getServerBuiltinModelPolicy,
  verifyServerAccessCode,
  type AccessGateResult,
} from "@/lib/access-gate";
import {
  buildAgentLocalFallback,
  compileAgentMessages,
  extractAvailableModelIds,
  extractTextFromChoiceContent,
  parseAgentJsonResponse,
  resolveModelId,
  type CompileAgentRequest,
} from "@/lib/prompt-compiler";

interface ProxyAgentRequestBody extends CompileAgentRequest {
  apiKey?: string;
  endpoint?: string;
  accessCode?: string;
  modelId?: string;
  fallbackModels?: string[];
  probeModel?: string;
}

class InvalidStaticAssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidStaticAssetError";
  }
}

function createCombinedSignal(
  reqSignal: AbortSignal,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void } {
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  const signal =
    typeof AbortSignal.any === "function"
      ? AbortSignal.any([reqSignal, timeoutController.signal])
      : timeoutController.signal;

  if (typeof AbortSignal.any !== "function") {
    if (reqSignal.aborted) {
      timeoutController.abort();
    } else {
      reqSignal.addEventListener("abort", () => timeoutController.abort(), {
        once: true,
      });
    }
  }

  return {
    signal,
    cleanup: () => clearTimeout(timer),
  };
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

interface CachedModelsEntry {
  ids: string[];
  expiresAt: number;
}

const gatewayModelsCache = new Map<string, CachedModelsEntry>();
const GATEWAY_MODELS_TTL_MS = 60_000;

function makeModelsCacheKey(baseUrl: string, effectiveKey: string): string {
  const suffix = effectiveKey.slice(-12);
  return `${baseUrl}::${effectiveKey.length}:${suffix}`;
}

function hasAuthoritativeModelList(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const obj = data as { data?: unknown; models?: unknown };
  return Array.isArray(obj.data) || Array.isArray(obj.models);
}

function setCachedGatewayModels(
  baseUrl: string,
  effectiveKey: string,
  ids: string[]
): void {
  if (!baseUrl || !effectiveKey) return;
  gatewayModelsCache.set(makeModelsCacheKey(baseUrl, effectiveKey), {
    ids,
    expiresAt: Date.now() + GATEWAY_MODELS_TTL_MS,
  });
}

async function getAuthorizedGatewayModelSet(options: {
  baseUrl: string;
  effectiveKey: string;
  reqSignal: AbortSignal;
}): Promise<Set<string> | null> {
  const { baseUrl, effectiveKey, reqSignal } = options;
  if (!baseUrl || !effectiveKey) return null;
  const cacheKey = makeModelsCacheKey(baseUrl, effectiveKey);
  const hit = gatewayModelsCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return new Set(hit.ids);
  }

  const { signal, cleanup } = createCombinedSignal(reqSignal, 6_000);
  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${effectiveKey}` },
      signal,
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    if (!hasAuthoritativeModelList(data)) return null;
    const ids = extractAvailableModelIds(data);
    setCachedGatewayModels(baseUrl, effectiveKey, ids);
    return new Set(ids);
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

async function handleGatewayPing(options: {
  baseUrl: string;
  publicEndpoint?: string;
  effectiveKey: string;
  hasCallerKey: boolean;
  accessGate: AccessGateResult;
  probeModel: string;
  isUntrustedCustomWithoutKey: boolean;
  reqSignal: AbortSignal;
}) {
  const {
    baseUrl,
    publicEndpoint,
    effectiveKey,
    hasCallerKey,
    accessGate,
    probeModel,
    isUntrustedCustomWithoutKey,
    reqSignal,
  } = options;

  const policy = getServerBuiltinModelPolicy({
    hasCallerKey,
    accessGateRequired: accessGate.required,
  });
  const policyPayload = {
    allowedBuiltinModelIds: policy.enforceAllowlist
      ? policy.allowedBuiltinModelIds
      : undefined,
    serverDefaultImageModel:
      !hasCallerKey && policy.serverDefaultImageModel
        ? policy.serverDefaultImageModel
        : undefined,
    serverDefaultTextModel:
      !hasCallerKey && policy.serverDefaultTextModel
        ? policy.serverDefaultTextModel
        : undefined,
  };

  if (isUntrustedCustomWithoutKey) {
    return NextResponse.json(
      {
        ok: false,
        accessCodeRequired: accessGate.required,
        accessCodeVerified: accessGate.verified,
        upstreamLatencyMs: 0,
        endpoint: publicEndpoint,
        ...policyPayload,
        message: "使用自定义网关地址需填写对应 API Key",
      },
      { status: 400 }
    );
  }

  if (!hasCallerKey && accessGate.required && !accessGate.verified) {
    return NextResponse.json({
      ok: false,
      accessCodeRequired: true,
      accessCodeVerified: false,
      upstreamLatencyMs: 0,
      endpoint: publicEndpoint,
      ...policyPayload,
      message: "需输入访问口令解锁内置额度（或自填 BYOK Key）",
    });
  }

  if (!effectiveKey) {
    return NextResponse.json({
      ok: false,
      accessCodeRequired: accessGate.required,
      accessCodeVerified: accessGate.verified,
      upstreamLatencyMs: 0,
      endpoint: publicEndpoint,
      ...policyPayload,
      message: "未配置 API Key（本地无损调色/擦脸/切图仍可离线运行）",
    });
  }

  const startedAt = Date.now();
  const { signal, cleanup } = createCombinedSignal(reqSignal, 10_000);

  try {
    const modelsRes = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${effectiveKey}` },
      signal,
    });

    if (modelsRes.ok) {
      const data = (await modelsRes.json().catch(() => ({}))) as {
        data?: unknown[];
      };
      const ms = Math.max(1, Date.now() - startedAt);
      const availableModelIds = extractAvailableModelIds(data);
      if (hasAuthoritativeModelList(data)) {
        setCachedGatewayModels(baseUrl, effectiveKey, availableModelIds);
      }
      const modelCount = Array.isArray(data.data)
        ? data.data.length
        : availableModelIds.length || undefined;
      return NextResponse.json({
        ok: true,
        accessCodeRequired: accessGate.required,
        accessCodeVerified: accessGate.verified,
        upstreamLatencyMs: ms,
        endpoint: publicEndpoint,
        ...policyPayload,
        modelCount,
        availableModelIds,
        message: `同源代理连通正常 (${ms}ms${
          typeof modelCount === "number" ? ` · ${modelCount} 模型` : ""
        })`,
      });
    }

    if (modelsRes.status === 404 || modelsRes.status === 405) {
      const chatRes = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${effectiveKey}`,
        },
        signal,
        body: JSON.stringify({
          model: probeModel,
          max_tokens: 1,
          messages: [{ role: "user", content: "ping" }],
        }),
      });
      const ms = Math.max(1, Date.now() - startedAt);
      return NextResponse.json({
        ok: chatRes.ok,
        accessCodeRequired: accessGate.required,
        accessCodeVerified: accessGate.verified,
        upstreamLatencyMs: ms,
        endpoint: publicEndpoint,
        ...policyPayload,
        message: chatRes.ok
          ? `同源代理连通正常 (${ms}ms)`
          : `上游网关返回 HTTP ${chatRes.status}`,
      });
    }

    const ms = Math.max(1, Date.now() - startedAt);
    return NextResponse.json({
      ok: false,
      accessCodeRequired: accessGate.required,
      accessCodeVerified: accessGate.verified,
      upstreamLatencyMs: ms,
      endpoint: publicEndpoint,
      ...policyPayload,
      message:
        modelsRes.status === 401 || modelsRes.status === 403
          ? `API Key 鉴权失败 (HTTP ${modelsRes.status})`
          : `上游网关异常 (HTTP ${modelsRes.status})`,
    });
  } catch (err) {
    return NextResponse.json({
      ok: false,
      accessCodeRequired: accessGate.required,
      accessCodeVerified: accessGate.verified,
      upstreamLatencyMs: Math.max(1, Date.now() - startedAt),
      endpoint: publicEndpoint,
      ...policyPayload,
      message: err instanceof Error ? err.message : "上游网关连接超时",
    });
  } finally {
    cleanup();
  }
}

export async function POST(req: NextRequest) {
  try {
    if (req.signal.aborted) {
      return NextResponse.json(
        { success: false, code: "ABORTED", error: "请求已取消" },
        { status: 499 }
      );
    }

    const body = (await req.json()) as ProxyAgentRequestBody;
    const {
      apiKey,
      endpoint,
      accessCode,
      modelId,
      fallbackModels = [],
      probeModel,
      ...agentInput
    } = body;

    const serverDefaultBaseUrl = (
      process.env.OPENAI_BASE_URL ||
      DEFAULT_KADA_SETTINGS.endpoint ||
      FALLBACK_UPSTREAM_ENDPOINT
    ).replace(/\/+$/, "");

    const customEndpoint = (endpoint || "").trim().replace(/\/+$/, "");
    const callerKey = (apiKey || "").trim();
    const providedCode = extractProvidedAccessCode(req, accessCode);
    const accessGate = verifyServerAccessCode(providedCode);

    const isUntrustedCustomWithoutKey =
      Boolean(customEndpoint) &&
      customEndpoint !== serverDefaultBaseUrl &&
      (!DEFAULT_KADA_SETTINGS.endpoint ||
        customEndpoint !== DEFAULT_KADA_SETTINGS.endpoint) &&
      !callerKey;

    const baseUrl = callerKey
      ? customEndpoint || serverDefaultBaseUrl
      : serverDefaultBaseUrl;

    const effectiveKey = isUntrustedCustomWithoutKey
      ? ""
      : callerKey || process.env.OPENAI_API_KEY || "";

    if (agentInput.mode === "ping") {
      return await handleGatewayPing({
        baseUrl: customEndpoint || serverDefaultBaseUrl,
        publicEndpoint: customEndpoint || undefined,
        effectiveKey,
        hasCallerKey: Boolean(callerKey),
        accessGate,
        probeModel: resolveModelId(
          probeModel || process.env.OPENAI_AGENT_MODEL || "gpt-4o-mini"
        ),
        isUntrustedCustomWithoutKey,
        reqSignal: req.signal,
      });
    }

    if (!callerKey && accessGate.required && !accessGate.verified) {
      return NextResponse.json(
        {
          success: false,
          code: "ACCESS_CODE_REQUIRED",
          error: "需输入访问口令解锁内置额度，或填入自有 API Key",
        },
        { status: 401 }
      );
    }

    const resolvedOriginals: string[] = [];
    for (const u of (agentInput.originalImageDataUrls || []).slice(0, 6)) {
      if (req.signal.aborted) {
        return NextResponse.json(
          { success: false, code: "ABORTED", error: "请求已取消" },
          { status: 499 }
        );
      }
      const resolved = await resolveStaticAssetToDataUrl(u);
      if (resolved) resolvedOriginals.push(resolved);
    }

    const resolvedRefs: string[] = [];
    for (const u of (agentInput.referenceImageDataUrls || []).slice(0, 6)) {
      if (req.signal.aborted) {
        return NextResponse.json(
          { success: false, code: "ABORTED", error: "请求已取消" },
          { status: 499 }
        );
      }
      const resolved = await resolveStaticAssetToDataUrl(u);
      if (resolved) resolvedRefs.push(resolved);
    }

    const resolvedAgentReq: CompileAgentRequest = {
      ...agentInput,
      originalImageDataUrls: resolvedOriginals,
      referenceImageDataUrls: resolvedRefs,
    };

    const compiled = compileAgentMessages(resolvedAgentReq);

    const rawCandidates = Array.from(
      new Set(
        [
          modelId?.trim(),
          process.env.OPENAI_AGENT_MODEL?.trim(),
          ...fallbackModels.map((m) => m?.trim()),
          "gpt-4o-mini",
          "gpt-4o",
          "gemini-2.5-flash",
        ]
          .filter((m): m is string => Boolean(m))
          .map((m) => resolveModelId(m))
      )
    );

    if (effectiveKey) {
      const authorizedSet = await getAuthorizedGatewayModelSet({
        baseUrl,
        effectiveKey,
        reqSignal: req.signal,
      });
      const candidateModels = authorizedSet
        ? rawCandidates.filter((m) => authorizedSet.has(m))
        : rawCandidates;

      const reqId = Math.random().toString(36).slice(2, 8);
      for (let i = 0; i < Math.min(candidateModels.length, 3); i++) {
        if (req.signal.aborted) {
          return NextResponse.json(
            { success: false, code: "ABORTED", error: "请求已取消" },
            { status: 499 }
          );
        }

        const currentModel = candidateModels[i];
        const startedAt = Date.now();
        const { signal, cleanup } = createCombinedSignal(req.signal, 45_000);
        try {
          const res = await fetch(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${effectiveKey}`,
            },
            signal,
            body: JSON.stringify({
              model: currentModel,
              messages: compiled.messages,
            }),
          });

          if (req.signal.aborted) {
            return NextResponse.json(
              { success: false, code: "ABORTED", error: "请求已取消" },
              { status: 499 }
            );
          }

          if (res.ok) {
            const data = (await res.json().catch(() => ({}))) as {
              choices?: Array<{ message?: { content?: unknown } }>;
            };
            const rawText = extractTextFromChoiceContent(
              data?.choices?.[0]?.message?.content
            );
            const parsed = parseAgentJsonResponse(rawText);
            if (parsed) {
              console.info(
                `[kada-proxy:agent:${reqId}] ok model=${currentModel} ms=${Date.now() - startedAt}`
              );
              return NextResponse.json({
                success: true,
                response: parsed.response,
                optimizedPrompt: parsed.optimizedPrompt,
                model: currentModel,
                routeUsed: "proxy",
                usedFallback: i > 0,
              });
            }
            if (rawText.trim()) {
              return NextResponse.json({
                success: true,
                response: rawText.trim().slice(0, 500),
                optimizedPrompt: rawText.trim().slice(0, 420),
                model: currentModel,
                routeUsed: "proxy",
                usedFallback: i > 0,
              });
            }
          } else {
            const errPreview = (await res.text().catch(() => "")).slice(0, 160);
            console.warn(
              `[kada-proxy:agent:${reqId}] model=${currentModel} status=${res.status} ms=${Date.now() - startedAt} body=${errPreview}`
            );
          }
        } catch (upstreamErr) {
          if (req.signal.aborted) {
            return NextResponse.json(
              { success: false, code: "ABORTED", error: "请求已取消" },
              { status: 499 }
            );
          }
          console.warn(
            `[kada-proxy:agent:${reqId}] model=${currentModel} exception:`,
            upstreamErr
          );
        } finally {
          cleanup();
        }
      }
    }

    if (req.signal.aborted) {
      return NextResponse.json(
        { success: false, code: "ABORTED", error: "请求已取消" },
        { status: 499 }
      );
    }

    const fallback = buildAgentLocalFallback(resolvedAgentReq);
    return NextResponse.json({
      success: true,
      response: fallback.response,
      optimizedPrompt: fallback.optimizedPrompt,
      model: "local-compiler",
      routeUsed: "local-fallback",
      usedFallback: true,
    });
  } catch (err) {
    if (
      req.signal.aborted ||
      (err instanceof Error && err.name === "AbortError")
    ) {
      return NextResponse.json(
        { success: false, code: "ABORTED", error: "请求已取消" },
        { status: 499 }
      );
    }
    console.error("[kada-proxy:agent] exception:", err);
    if (err instanceof InvalidStaticAssetError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Agent 代理服务异常",
      },
      { status: 500 }
    );
  }
}

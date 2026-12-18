import { sessionFetch } from "@/lib/authenticated-fetch";
import { flushInferenceReports, queueInferenceReport } from "./inference-outbox";
import { safeCount, safeText, type AttemptReport, type InferenceContext } from "./inference-types";
import { sleepWithAbort, UpstreamTimeoutError } from "./upstream-errors";

export interface DirectModel { modelId: string; baseUrl: string; fallbackBaseUrls?: string[]; apiKey: string; outputSizes?: string[] }
export interface DirectSession {
  id: number; traceId: string; model: DirectModel;
  fetch: (url: string, init: RequestInit, timeoutMs: number) => Promise<Response>;
  elapsedMs: () => number;
  meter: { response: (response: Response, data?: unknown) => void; complete: (images: number) => void; failure: (error: unknown) => void };
  finish: () => Promise<void>;
}

const GATEWAY_PROBE_TIMEOUT_MS = 4_000;
const GATEWAY_CACHE_TTL_MS = 5 * 60_000;
const GATEWAY_FAILURE_COOLDOWN_MS = 60_000;
const gatewayBaseUrlCache = new Map<string, { baseUrl: string; expiresAt: number }>();
const gatewayProbeInFlight = new Map<string, Promise<string>>();
const gatewayFailureUntil = new Map<string, number>();

function gatewayCandidates(model: DirectModel): string[] {
  const primary = model.baseUrl.replace(/\/+$/, "");
  const fallbacks = (model.fallbackBaseUrls ?? []).filter(Boolean).map((url) => url.replace(/\/+$/, ""));
  return Array.from(new Set([primary, ...fallbacks]));
}

async function probeGateway(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/models`, {
      method: "GET", credentials: "omit", redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(GATEWAY_PROBE_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

// A transport failure may already have reached the gateway, so the current request is never
// resent. Rotating the cached line only steers later tasks/retries away without extra billing.
function markGatewayUnavailable(model: DirectModel, baseUrl: string) {
  const candidates = gatewayCandidates(model);
  if (candidates.length < 2) return;
  const normalized = baseUrl.replace(/\/+$/, "");
  const now = Date.now();
  gatewayFailureUntil.set(normalized, now + GATEWAY_FAILURE_COOLDOWN_MS);
  const others = candidates.filter((candidate) => candidate !== normalized);
  const next = others.find((candidate) => (gatewayFailureUntil.get(candidate) ?? 0) <= now)
    ?? others.sort((a, b) => (gatewayFailureUntil.get(a) ?? 0) - (gatewayFailureUntil.get(b) ?? 0))[0]
    ?? normalized;
  gatewayBaseUrlCache.set(candidates.join("\n"), { baseUrl: next, expiresAt: now + GATEWAY_FAILURE_COOLDOWN_MS });
}

async function resolveGatewayBaseUrl(model: DirectModel, signal?: AbortSignal): Promise<string> {
  const candidates = gatewayCandidates(model);
  if (candidates.length < 2) return candidates[0];
  const cacheKey = candidates.join("\n");
  const now = Date.now();
  const cached = gatewayBaseUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > now && (gatewayFailureUntil.get(cached.baseUrl) ?? 0) <= now) return cached.baseUrl;
  let pending = gatewayProbeInFlight.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const startedAt = Date.now();
      const available = candidates.filter((candidate) => (gatewayFailureUntil.get(candidate) ?? 0) <= startedAt);
      const ordered = available.length
        ? available
        : [...candidates].sort((a, b) => (gatewayFailureUntil.get(a) ?? 0) - (gatewayFailureUntil.get(b) ?? 0));
      let selected = ordered[0];
      for (const candidate of ordered) {
        if (await probeGateway(candidate)) { selected = candidate; break; }
      }
      gatewayBaseUrlCache.set(cacheKey, { baseUrl: selected, expiresAt: Date.now() + GATEWAY_CACHE_TTL_MS });
      return selected;
    })().finally(() => gatewayProbeInFlight.delete(cacheKey));
    gatewayProbeInFlight.set(cacheKey, pending);
  }
  const selected = await pending;
  signal?.throwIfAborted();
  return selected;
}

export async function openDirectSession(kind: "image" | "agent", modelId = "", signal?: AbortSignal,
  context?: InferenceContext, onStatusChange?: (status: string) => void): Promise<DirectSession | null> {
  const response = await sessionFetch("/api/inference", {
    method: "POST", signal, cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, modelId, context }),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "无法连接模型"), { requestId: data.requestId });
  if (!data.model) return null;
  const model = data.model as DirectModel;
  let report: AttemptReport | undefined = { kind: "attempt", id: data.id, success: false, durationMs: 0 };
  let started = performance.now();
  let inTransport = false;
  let elapsed = 0;
  let timeoutSignal: AbortSignal | undefined;
  const meter = {
    response(upstream: Response, payload?: unknown) {
      if (!report) return;
      inTransport = arguments.length < 2;
      report.durationMs = Math.round(performance.now() - started);
      report.upstreamStatus = upstream.status;
      const result = payload as { id?: unknown; error?: { message?: unknown } | string; usage?: Record<string, unknown> } | null;
      report.requestId = upstream.headers.get("x-request-id") || upstream.headers.get("request-id") || (typeof result?.id === "string" ? result.id : "");
      if (!upstream.ok) report.error = safeText(typeof result?.error === "string" ? result.error : result?.error?.message) || `HTTP ${upstream.status}`;
      const usage = result?.usage;
      if (usage) {
        report.inputTokens = safeCount(usage.prompt_tokens ?? usage.input_tokens);
        report.outputTokens = safeCount(usage.completion_tokens ?? usage.output_tokens);
        report.totalTokens = safeCount(usage.total_tokens) ?? (report.inputTokens !== undefined && report.outputTokens !== undefined
          ? safeCount(report.inputTokens + report.outputTokens) : undefined);
      }
    },
    complete(images: number) { if (report) { report.success = true; report.images = images; report.error = undefined; } },
    failure(error: unknown) {
      if (!report) return;
      if (inTransport) report.durationMs = Math.round(performance.now() - started);
      inTransport = false;
      report.error ||= safeText(timeoutSignal?.aborted ? "上游请求超时" : error instanceof Error ? error.message : String(error));
    },
  };
  async function seal() {
    if (!report) return;
    const finished = report;
    report = undefined;
    elapsed += finished.durationMs;
    await queueInferenceReport(data.accountId, finished);
    void flushInferenceReports(data.accountId);
  }
  return {
    id: data.id, traceId: data.traceId, model, meter,
    elapsedMs: () => elapsed + (report?.durationMs || 0),
    async fetch(url, init, timeoutMs) {
      if (report && (report.id !== data.id || report.upstreamStatus !== undefined || report.error)) await seal();
      const endpoint = ["/images/generations", "/images/edits", "/chat/completions"].find((path) => new URL(url).pathname.endsWith(path));
      if (!endpoint) throw new Error("不支持的模型接口");
      const attemptKey = crypto.randomUUID();
      let retries = 0;
      let queuedRounds = 0;
      for (;;) {
        signal?.throwIfAborted();
        let authorization: Response;
        try {
          authorization = await sessionFetch("/api/inference/attempt", {
            method: "POST", headers: { "Content-Type": "application/json" },
            signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(10_000)]),
            body: JSON.stringify({ parentId: data.id, attemptKey, endpoint }),
          });
        } catch (error) {
          if (signal?.aborted || retries++ >= 1) throw error;
          await sleepWithAbort(1000, signal || new AbortController().signal); continue;
        }
        const next = await authorization.json().catch(() => ({} as { error?: string; retryAfterMs?: number; model?: DirectModel; id?: number }));
        if (authorization.status === 429) {
          const retryAfter = typeof next.retryAfterMs === "number" && Number.isFinite(next.retryAfterMs)
            ? Math.min(5_000, Math.max(400, next.retryAfterMs)) : 1_500;
          const delay = Math.min(8_000, retryAfter * Math.pow(1.6, Math.min(queuedRounds++, 5))) + Math.random() * 250;
          onStatusChange?.("排队等待空闲生图通道");
          await sleepWithAbort(delay, signal || new AbortController().signal); continue;
        }
        if (!authorization.ok) {
          if (authorization.status >= 500 && retries++ < 1) { await sleepWithAbort(1000, signal || new AbortController().signal); continue; }
          throw Object.assign(new Error(next.error || "暂时无法发起模型请求"), { requestId: data.traceId });
        }
        Object.assign(model, next.model);
        report = { kind: "attempt", id: Number(next.id ?? data.id), success: false, durationMs: 0 };
        break;
      }
      const targetBaseUrl = await resolveGatewayBaseUrl(model, signal);
      signal?.throwIfAborted();
      onStatusChange?.("正在生成");
      started = performance.now(); inTransport = true;
      timeoutSignal = AbortSignal.timeout(timeoutMs);
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${model.apiKey}`);
      try {
        const upstream = await fetch(targetBaseUrl + endpoint, { ...init, headers, credentials: "omit", redirect: "error",
          signal: AbortSignal.any([...(signal ? [signal] : []), timeoutSignal]) });
        if (upstream.status === 429) markGatewayUnavailable(model, targetBaseUrl);
        return upstream;
      } catch (error) {
        if (!signal?.aborted) markGatewayUnavailable(model, targetBaseUrl);
        meter.failure(error);
        if (timeoutSignal.aborted && !signal?.aborted) throw new UpstreamTimeoutError();
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { resultUnknown: !signal?.aborted });
      }
    },
    async finish() { await seal(); model.apiKey = ""; },
  };
}

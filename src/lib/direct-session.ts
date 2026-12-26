import { sessionFetch } from "@/lib/authenticated-fetch";
import { combineAbortSignals, createTimeoutAbort, throwIfSignalAborted, type ManagedAbortSignal } from "./abort-signal";
import { flushInferenceReports, queueInferenceReport } from "./inference-outbox";
import { safeCount, safeText, type AttemptReport, type InferenceContext } from "./inference-types";
import { sleepWithAbort, UpstreamTimeoutError } from "./upstream-errors";

export interface DirectModel { modelId: string; baseUrl: string; fallbackBaseUrls?: string[]; apiKey: string; outputSizes?: string[] }
export class ProxyRequiredError extends Error {
  readonly modelId: string;
  constructor(modelId: string) {
    super("该模型需要通过服务端代发");
    this.name = "ProxyRequiredError";
    this.modelId = modelId;
  }
}

export interface DirectSession {
  id: number; traceId: string; model: DirectModel;
  fetch: (url: string, init: RequestInit, timeoutMs: number) => Promise<Response>;
  elapsedMs: () => number;
  meter: { response: (response: Response, data?: unknown) => void; complete: (images: number) => void; failure: (error: unknown) => void };
  finish: () => Promise<void>;
}

const GATEWAY_PROBE_TIMEOUT_MS = 6_000;
const GATEWAY_CACHE_TTL_MS = 5 * 60_000;
const GATEWAY_FAILURE_COOLDOWN_MS = 60_000;
const INFERENCE_OPEN_TIMEOUT_MS = 15_000;
const DIRECT_MAX_QUEUE_ROUNDS = 20;
interface GatewaySelection { baseUrl: string; reachable: boolean; unreachableHosts: string[] }

const gatewayBaseUrlCache = new Map<string, { baseUrl: string; expiresAt: number }>();
const gatewayProbeInFlight = new Map<string, Promise<GatewaySelection>>();
const gatewayFailureUntil = new Map<string, number>();

function gatewayCandidates(model: DirectModel): string[] {
  const primary = model.baseUrl.replace(/\/+$/, "");
  const fallbacks = (model.fallbackBaseUrls ?? []).filter(Boolean).map((url) => url.replace(/\/+$/, ""));
  return Array.from(new Set([primary, ...fallbacks]));
}
function gatewayHost(baseUrl: string): string {
  try { return new URL(baseUrl).host; } catch { return baseUrl; }
}

function createAttemptKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

async function probeGateway(baseUrl: string, apiKey?: string): Promise<boolean> {
  const probeTimeout = createTimeoutAbort(GATEWAY_PROBE_TIMEOUT_MS);
  try {
    const token = apiKey?.trim();
    const response = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: probeTimeout.signal,
    });
    await response.body?.cancel().catch(() => undefined);
    return response.status < 500;
  } catch {
    return false;
  } finally {
    probeTimeout.cleanup();
  }
}

// A transport failure may already have reached the gateway, so the current request is never
// resent. Dropping the cached choice only steers later tasks to re-probe the reachable line;
// never rotate to an untested host, which could send a whole batch at a dead/poisoned line.
function markGatewayUnavailable(model: DirectModel, baseUrl: string) {
  const candidates = gatewayCandidates(model);
  if (candidates.length < 2) return;
  const normalized = baseUrl.replace(/\/+$/, "");
  gatewayFailureUntil.set(normalized, Date.now() + GATEWAY_FAILURE_COOLDOWN_MS);
  const cacheKey = candidates.join("\n");
  if (gatewayBaseUrlCache.get(cacheKey)?.baseUrl === normalized) gatewayBaseUrlCache.delete(cacheKey);
}

async function resolveGatewayBaseUrl(model: DirectModel, signal?: AbortSignal): Promise<GatewaySelection> {
  const candidates = gatewayCandidates(model);
  if (candidates.length < 2) return { baseUrl: candidates[0], reachable: true, unreachableHosts: [] };
  const cacheKey = candidates.join("\n");
  const now = Date.now();
  const cached = gatewayBaseUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > now && (gatewayFailureUntil.get(cached.baseUrl) ?? 0) <= now) {
    return { baseUrl: cached.baseUrl, reachable: true, unreachableHosts: [] };
  }
  let pending = gatewayProbeInFlight.get(cacheKey);
  if (!pending) {
    const rank = new Map(candidates.map((candidate, index) => [candidate, index]));
    const ordered = [...candidates].sort((a, b) => {
      const score = (candidate: string) => {
        const failed = (gatewayFailureUntil.get(candidate) ?? 0) > now;
        const tier = candidate === cached?.baseUrl ? 0 : failed ? 2 : 1;
        return tier * 10 + (rank.get(candidate) ?? 0);
      };
      return score(a) - score(b);
    });
    pending = (async () => {
      // Probe all lines together so a poisoned or timed-out primary cannot hold up the reachable mirror.
      const results = await Promise.all(ordered.map((candidate) => probeGateway(candidate, model.apiKey)));
      const probedAt = Date.now();
      const selectedIndex = results.findIndex(Boolean);
      const unreachableHosts = ordered.filter((_, index) => !results[index]).map(gatewayHost);
      if (selectedIndex >= 0) {
        const baseUrl = ordered[selectedIndex];
        gatewayBaseUrlCache.set(cacheKey, { baseUrl, expiresAt: probedAt + GATEWAY_CACHE_TTL_MS });
        return { baseUrl, reachable: true, unreachableHosts };
      }
      return { baseUrl: cached?.baseUrl ?? ordered[0], reachable: false, unreachableHosts };
    })().finally(() => gatewayProbeInFlight.delete(cacheKey));
    gatewayProbeInFlight.set(cacheKey, pending);
  }
  const selection = await pending;
  throwIfSignalAborted(signal);
  return selection;
}


export async function openDirectSession(kind: "image" | "agent", modelId = "", signal?: AbortSignal,
  context?: InferenceContext, onStatusChange?: (status: string) => void,
  spec?: {
    resolution?: string;
    ratio?: string;
    mode?: string;
    excludeModelIds?: string[];
    failedModel?: { modelId: string; upstreamStatus?: number; error?: string };
  }): Promise<DirectSession | null> {
  const openAbort = combineAbortSignals([signal], INFERENCE_OPEN_TIMEOUT_MS);
  let response: Response;
  try {
    response = await sessionFetch("/api/inference", {
      method: "POST", signal: openAbort.signal, cache: "no-store", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        modelId,
        resolution: spec?.resolution,
        ratio: spec?.ratio,
        mode: spec?.mode ?? context?.mode,
        excludeModelIds: spec?.excludeModelIds,
        failedModel: spec?.failedModel,
        context,
      }),
    });
  } catch (error) {
    if (openAbort.timedOut() && !signal?.aborted) {
      throw new Error("连接生图服务超时，请检查网络后重试");
    }
    throw error;
  } finally {
    openAbort.cleanup();
  }
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "无法连接模型"), { requestId: data.requestId, code: data.code });
  if (data.proxyRequired === true) {
    throw new ProxyRequiredError(typeof data.modelId === "string" && data.modelId ? data.modelId : modelId);
  }
  if (!data.model) return null;
  const model = data.model as DirectModel;
  const untracked = data.personal === true;
  let report: AttemptReport | undefined = untracked ? undefined : { kind: "attempt", id: data.id, success: false, durationMs: 0 };
  let started = performance.now();
  let inTransport = false;
  let elapsed = 0;
  let activeUpstreamAbort: ManagedAbortSignal | undefined;
  const meter = {
    response(upstream: Response, payload?: unknown) {
      if (!report) return;
      inTransport = arguments.length < 2;
      report.durationMs = Math.round(performance.now() - started);
      report.upstreamStatus = upstream.status;
      const result = payload as {
        id?: unknown;
        error?: { message?: unknown } | string;
        message?: unknown;
        usage?: Record<string, unknown>;
        usageMetadata?: Record<string, unknown>;
      } | null;
      report.requestId = upstream.headers.get("x-request-id") || upstream.headers.get("request-id") || (typeof result?.id === "string" ? result.id : "");
      if (!upstream.ok) {
        const errorDetail = typeof result?.error === "string"
          ? result.error
          : (result?.error?.message ?? result?.message);
        report.error = safeText(errorDetail) || `HTTP ${upstream.status}`;
      }
      const usage = result?.usage;
      const geminiUsage = result?.usageMetadata;
      if (usage) {
        report.inputTokens = safeCount(usage.prompt_tokens ?? usage.input_tokens);
        report.outputTokens = safeCount(usage.completion_tokens ?? usage.output_tokens);
        report.totalTokens = safeCount(usage.total_tokens) ?? (report.inputTokens !== undefined && report.outputTokens !== undefined
          ? safeCount(report.inputTokens + report.outputTokens) : undefined);
      } else if (geminiUsage) {
        report.inputTokens = safeCount(geminiUsage.promptTokenCount);
        report.outputTokens = safeCount(geminiUsage.candidatesTokenCount);
        report.totalTokens = safeCount(geminiUsage.totalTokenCount) ?? (report.inputTokens !== undefined && report.outputTokens !== undefined
          ? safeCount(report.inputTokens + report.outputTokens) : undefined);
      }
    },
    complete(images: number) { if (report) { report.success = true; report.images = images; report.error = undefined; } },
    failure(error: unknown) {
      if (!report) return;
      if (inTransport) report.durationMs = Math.round(performance.now() - started);
      inTransport = false;
      report.error ||= safeText(activeUpstreamAbort?.timedOut() ? "上游请求超时" : error instanceof Error ? error.message : String(error));
    },
  };
  async function seal(awaitFlush = false) {
    activeUpstreamAbort?.cleanup();
    activeUpstreamAbort = undefined;
    if (!report) return;
    const finished = report;
    report = undefined;
    elapsed += finished.durationMs;
    await queueInferenceReport(data.accountId, finished);
    const flushing = flushInferenceReports(data.accountId);
    if (awaitFlush) {
      await Promise.race([
        flushing,
        new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
      ]);
    }
  }
  return {
    id: data.id, traceId: data.traceId, model, meter,
    elapsedMs: () => elapsed + (report?.durationMs || 0),
    async fetch(url, init, timeoutMs) {
      if (report && (report.id !== data.id || report.upstreamStatus !== undefined || report.error)) await seal();
      const pathname = new URL(url).pathname;
      const openaiEndpoint = ["/images/generations", "/images/edits", "/chat/completions"].find((path) => pathname.endsWith(path));
      const geminiMatch = !openaiEndpoint ? pathname.match(/\/v1beta\/models\/[a-zA-Z0-9._-]+:generateContent$/) : null;
      const endpoint = openaiEndpoint ?? geminiMatch?.[0];
      if (!endpoint) throw new Error("不支持的模型接口");
      const attemptKey = createAttemptKey();
      let retries = 0;
      let queuedRounds = 0;
      while (!untracked) {
        throwIfSignalAborted(signal);
        let authorization: Response;
        const attemptAbort = combineAbortSignals([signal], 10_000);
        try {
          authorization = await sessionFetch("/api/inference/attempt", {
            method: "POST", headers: { "Content-Type": "application/json" },
            signal: attemptAbort.signal,
            body: JSON.stringify({ parentId: data.id, attemptKey, endpoint }),
          });
        } catch (error) {
          if (signal?.aborted || retries++ >= 1) throw error;
          await sleepWithAbort(1000, signal || new AbortController().signal); continue;
        } finally {
          attemptAbort.cleanup();
        }
        const next = await authorization.json().catch(() => ({} as { error?: string; retryAfterMs?: number; model?: DirectModel; id?: number }));
        if (authorization.status === 429) {
          if (queuedRounds >= DIRECT_MAX_QUEUE_ROUNDS) {
            throw Object.assign(new Error(next.error || "当前生图通道持续繁忙，请稍后再试"), { requestId: data.traceId });
          }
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
      let selection = await resolveGatewayBaseUrl(model, signal);
      if (spec?.mode === "shiguang-cutout" && !selection.reachable) {
        onStatusChange?.("正在重新连接生图线路");
        await sleepWithAbort(1_500, signal ?? new AbortController().signal);
        selection = await resolveGatewayBaseUrl(model, signal);
        if (!selection.reachable) {
          throw new Error("生图线路暂时不可用，本次未提交。请检查网络，稍后再生成。");
        }
      }
      const { baseUrl: targetBaseUrl, unreachableHosts } = selection;
      throwIfSignalAborted(signal);
      onStatusChange?.("正在生成");
      started = performance.now(); inTransport = true;
      activeUpstreamAbort?.cleanup();
      const upstreamAbort = combineAbortSignals([signal], timeoutMs);
      activeUpstreamAbort = upstreamAbort;
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${model.apiKey}`);
      try {
        const normalizedBase = targetBaseUrl.replace(/\/+$/, "");
        const upstreamUrl = endpoint.startsWith("/v1beta/")
          ? `${normalizedBase.replace(/\/v1(?:beta)?$/i, "")}${endpoint}`
          : `${normalizedBase}${endpoint}`;
        const upstream = await fetch(upstreamUrl, { ...init, headers, credentials: "omit", redirect: "error",
          signal: upstreamAbort.signal });
        if (upstream.status === 429) markGatewayUnavailable(model, targetBaseUrl);
        return upstream;
      } catch (error) {
        if (!signal?.aborted) markGatewayUnavailable(model, targetBaseUrl);
        meter.failure(error);
        const didTimeout = upstreamAbort.timedOut();
        upstreamAbort.cleanup();
        if (activeUpstreamAbort === upstreamAbort) activeUpstreamAbort = undefined;
        if (didTimeout && !signal?.aborted) throw new UpstreamTimeoutError();
        const host = gatewayHost(targetBaseUrl);
        const detail = error instanceof Error && error.message.trim() ? error.message.trim() : "网络请求失败";
        const reason = error instanceof TypeError ? `网络连接中断或线路不可达（${detail}）` : detail;
        const backup = unreachableHosts.filter((candidate) => candidate !== host);
        const backupNote = backup.length ? `；备用线路 ${backup.join("、")} 也未连通` : "";
        throw Object.assign(new Error(`无法连接生图线路 ${host}：${reason}${backupNote}`), {
          cause: error,
          resultUnknown: !signal?.aborted,
        });
      }
    },
    async finish() { await seal(true); model.apiKey = ""; },
  };
}

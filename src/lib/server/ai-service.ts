import { createHash } from "node:crypto";
import { getAiGatewayConfig } from "@/lib/server/ai-gateway";
import { recordAiUsage, type AiFeature } from "@/lib/server/ai-usage";

const DEFAULT_FAST_MODEL = "auto/deepseek-v4.1-flash";
const DEFAULT_FALLBACK_MODELS: readonly string[] = ["google/models/gemini-flash-lite-latest"];
const DEFAULT_TIMEOUT_MS = 4_500;
const MAX_CACHE_ENTRIES = 500;

export interface AiJsonTaskOptions<T> {
  readonly taskName: AiFeature;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  /** 随文字一起给模型看的图片（data URL）。 */
  readonly images?: readonly string[];
  readonly parse: (raw: unknown) => T | null;
  readonly model?: string;
  /** 只对首选模型生效，备用模型用自己的默认值。 */
  readonly reasoningEffort?: "none" | "low" | "medium" | "high";
  readonly fallbackModels?: readonly string[];
  readonly timeoutMs?: number;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly cacheKey?: string;
}

export type AiTaskResult<T> =
  | {
      readonly ok: true;
      readonly data: T;
      readonly model: string;
      readonly cached: boolean;
      readonly latencyMs: number;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly latencyMs: number;
    };

export interface AiDecisionResult<D extends string> {
  readonly decision: D;
  readonly confidence: number;
  readonly reason: string;
}

interface CacheEntry {
  readonly data: unknown;
  readonly model: string;
}

const taskCache = new Map<string, CacheEntry>();

function readCache(key: string): CacheEntry | null {
  const hit = taskCache.get(key);
  if (!hit) return null;
  taskCache.delete(key);
  taskCache.set(key, hit);
  return hit;
}

function writeCache(key: string, entry: CacheEntry): void {
  if (taskCache.has(key)) taskCache.delete(key);
  while (taskCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = taskCache.keys().next().value;
    if (oldest === undefined) break;
    taskCache.delete(oldest);
  }
  taskCache.set(key, entry);
}

function resolveCandidateModels(primary?: string, fallbacks?: readonly string[]): string[] {
  const envPrimary = (process.env.KADA_AI_FAST_MODEL ?? "").trim();
  const ordered = [
    (primary ?? "").trim() || envPrimary || DEFAULT_FAST_MODEL,
    ...(fallbacks ?? DEFAULT_FALLBACK_MODELS),
  ]
    .map((m) => m.trim())
    .filter(Boolean);
  return Array.from(new Set(ordered));
}

function extractMessageText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return "";
  const msg = (choices[0] as { message?: { content?: unknown } })?.message;
  const content = msg?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
        ? (part as { text: string }).text
        : ""))
      .filter(Boolean)
      .join("\n")
      .trim();
  }
  return "";
}

function parseJsonObject(rawText: string): unknown | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function computeCacheKey(options: AiJsonTaskOptions<unknown>, models: readonly string[]): string {
  if (options.cacheKey) return `${options.taskName}|${models[0] ?? ""}|${options.cacheKey}`;
  const digest = createHash("sha256")
    .update([options.systemPrompt, options.userPrompt, ...(options.images ?? [])].join("\0"))
    .digest("hex");
  return `${options.taskName}|${models[0] ?? ""}|${digest}`;
}

/**
 * Reusable server-side JSON AI runner backed by the same gateway & key as Jev/Magpie.
 * Fail-open by design: never throws unhandled exceptions; supports LRU caching and fallback models.
 */
export async function runAiJsonTask<T>(options: AiJsonTaskOptions<T>): Promise<AiTaskResult<T>> {
  const t0 = performance.now();
  const cfg = getAiGatewayConfig();
  if (!cfg) {
    return { ok: false, reason: "ai_gateway_unconfigured", latencyMs: 0 };
  }

  const models = resolveCandidateModels(options.model, options.fallbackModels);
  const key = computeCacheKey(options as AiJsonTaskOptions<unknown>, models);
  const cached = readCache(key);
  if (cached) {
    return {
      ok: true,
      data: cached.data as T,
      model: cached.model,
      cached: true,
      latencyMs: 0,
    };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTokens = options.maxTokens ?? 360;
  const temperature = options.temperature ?? 0.1;
  let lastReason = "unknown_error";

  for (const model of models) {
    const call = { feature: options.taskName, modelId: model, startedAt: Date.now() };
    try {
      const response = await fetch(cfg.chatCompletionsUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          ...(options.reasoningEffort && model === models[0] ? { reasoning_effort: options.reasoningEffort } : {}),
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: options.systemPrompt },
            {
              role: "user",
              content: options.images?.length
                ? [
                    { type: "text", text: options.userPrompt },
                    ...options.images.map((url) => ({ type: "image_url", image_url: { url } })),
                  ]
                : options.userPrompt,
            },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        lastReason = `http_${response.status}`;
        await recordAiUsage({ ...call, upstreamStatus: response.status, error: lastReason });
        continue;
      }

      const payload: unknown = await response.json().catch(() => null);
      const rawText = extractMessageText(payload);
      const jsonValue = rawText ? parseJsonObject(rawText) : null;
      const parsed = jsonValue !== null ? options.parse(jsonValue) : null;
      const failure = !rawText ? "empty_response" : parsed === null ? "invalid_schema" : undefined;
      // 结果用不上也照样扣费，所以先记账。
      const { usage, id: responseId } = (payload ?? {}) as { readonly usage?: unknown; readonly id?: unknown };
      await recordAiUsage({ ...call, upstreamStatus: response.status, usage, responseId, error: failure });
      if (parsed === null) {
        lastReason = failure ?? "invalid_schema";
        continue;
      }

      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      writeCache(key, { data: parsed, model });
      return { ok: true, data: parsed, model, cached: false, latencyMs };
    } catch (error) {
      lastReason =
        error instanceof Error && error.name === "TimeoutError"
          ? "timeout"
          : error instanceof Error
            ? error.message.slice(0, 80)
            : "fetch_error";
      await recordAiUsage({ ...call, error: lastReason });
    }
  }

  return {
    ok: false,
    reason: lastReason,
    latencyMs: Math.max(1, Math.round(performance.now() - t0)),
  };
}

/**
 * Convenience helper for structured enum/boolean business decisions in any KADA server feature.
 */
export async function runAiDecision<const D extends string>(options: {
  readonly taskName: AiFeature;
  readonly instruction: string;
  readonly choices: readonly D[];
  readonly context: string;
  readonly model?: string;
  readonly timeoutMs?: number;
}): Promise<AiTaskResult<AiDecisionResult<D>>> {
  const allowed = new Set<string>(options.choices);
  const systemPrompt = [
    options.instruction,
    `可选决策值仅限：${options.choices.join(" | ")}`,
    '严格只返回一个 JSON 对象：{"decision":"<选项>","confidence":0.0,"reason":"简短中文依据"}',
  ].join("\n");

  return runAiJsonTask<AiDecisionResult<D>>({
    taskName: options.taskName,
    systemPrompt,
    userPrompt: options.context,
    model: options.model,
    timeoutMs: options.timeoutMs,
    maxTokens: 180,
    temperature: 0,
    parse: (raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const obj = raw as Record<string, unknown>;
      const decision = typeof obj.decision === "string" ? obj.decision.trim() : "";
      if (!allowed.has(decision)) return null;
      const rawConfidence = typeof obj.confidence === "number" && Number.isFinite(obj.confidence)
        ? obj.confidence
        : 0.5;
      const confidence = Math.round(Math.min(1, Math.max(0, rawConfidence)) * 1000) / 1000;
      const reason = typeof obj.reason === "string" ? obj.reason.trim().slice(0, 160) : "";
      return { decision: decision as D, confidence, reason };
    },
  });
}

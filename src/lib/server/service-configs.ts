import type {
  BillingOwner,
  ManagedServiceConfig,
  ReasoningEffortOption,
  ServiceKey,
} from "@/types/billing";
import { getAiGatewayConfig, normalizeGatewayOrigin } from "./ai-gateway";
import { db } from "./database";
import {
  decryptSecret,
  encryptSecret,
  ModelInputError,
  parseApiKey,
  parseBaseUrl,
  parseBillingOwner,
  parseYuanToMicroCny,
} from "./models";

export const SERVICE_KEYS: readonly ServiceKey[] = ["jev", "multimodal"];

export function isServiceKey(value: unknown): value is ServiceKey {
  return value === "jev" || value === "multimodal";
}

export const DEFAULT_SERVICE_SPECS: Readonly<
  Record<
    ServiceKey,
    {
      readonly modelId: string;
      readonly fallbackModels: readonly string[];
      readonly reasoningEffort: ReasoningEffortOption;
      readonly priceInputPerMMicroCny: number | null;
      readonly priceOutputPerMMicroCny: number | null;
      readonly pricePerCallMicroCny: number | null;
    }
  >
> = {
  jev: {
    modelId: "typesafe/jev-latest",
    fallbackModels: [],
    reasoningEffort: "",
    priceInputPerMMicroCny: 280_000,
    priceOutputPerMMicroCny: null,
    pricePerCallMicroCny: null,
  },
  multimodal: {
    modelId: "auto/deepseek-v4.1-flash",
    fallbackModels: ["google/models/gemini-flash-lite-latest"],
    reasoningEffort: "none",
    priceInputPerMMicroCny: 1_000_500,
    priceOutputPerMMicroCny: 4_002_000,
    pricePerCallMicroCny: null,
  },
};

export interface RuntimeServiceConfig {
  readonly serviceKey: ServiceKey;
  readonly source: "db" | "env";
  readonly originBaseUrl: string;
  readonly chatCompletionsUrl: string;
  readonly systemOneUrl: string;
  readonly apiKey: string;
  readonly modelId: string;
  readonly fallbackModels: string[];
  readonly reasoningEffort: ReasoningEffortOption;
  readonly billingOwner: BillingOwner;
  readonly priceInputPerMMicroCny: number | null;
  readonly priceOutputPerMMicroCny: number | null;
  readonly pricePerCallMicroCny: number | null;
}

export interface ServiceTestResult {
  readonly ok: boolean;
  readonly status: number | null;
  readonly latencyMs: number;
  readonly model: string;
  readonly message: string;
}

interface ServiceConfigRow {
  serviceKey: ServiceKey;
  enabled: number;
  baseUrl: string;
  encryptedKey: string;
  modelId: string;
  fallbackModelsJson: string;
  extraJson: string;
  billingOwner: BillingOwner;
  priceInputPerMMicroCny: number | null;
  priceOutputPerMMicroCny: number | null;
  pricePerCallMicroCny: number | null;
  updatedAt: number;
}

const SERVICE_COLUMNS = `service_key AS serviceKey, enabled, base_url AS baseUrl,
  encrypted_key AS encryptedKey, model_id AS modelId,
  fallback_models_json AS fallbackModelsJson, extra_json AS extraJson,
  billing_owner AS billingOwner,
  price_input_per_m_micro_cny AS priceInputPerMMicroCny,
  price_output_per_m_micro_cny AS priceOutputPerMMicroCny,
  price_per_call_micro_cny AS pricePerCallMicroCny,
  updated_at AS updatedAt`;

const VALID_REASONING_EFFORTS: readonly ReasoningEffortOption[] = ["", "none", "low", "medium", "high"];
const MAX_FALLBACK_MODELS = 5;
const MAX_PRICE_MICRO_CNY = 100_000 * 1_000_000;
const TEST_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAXklEQVR4nO3PMQ0AMAzAsEIf9ILYYVWKESTzjhsd8KsBrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BbQEfPgFpLSbCLgAAAABJRU5ErkJggg==";

function parseStoredFallbackModels(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    ).slice(0, MAX_FALLBACK_MODELS);
  } catch {
    return [];
  }
}

function parseStoredReasoningEffort(raw: string, fallback: ReasoningEffortOption): ReasoningEffortOption {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
    const effort = (parsed as Record<string, unknown>).reasoningEffort;
    if (typeof effort === "string" && (VALID_REASONING_EFFORTS as readonly string[]).includes(effort)) {
      return effort as ReasoningEffortOption;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function parseModelId(value: unknown): string {
  const result = typeof value === "string" ? value.trim() : "";
  if (!result || result.length > 200) throw new ModelInputError("请填写有效的模型 ID");
  return result;
}

function parseFallbackModels(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  let items: string[];
  if (Array.isArray(value)) {
    items = value.map((item) => {
      if (typeof item !== "string") throw new ModelInputError("备用模型格式无效");
      return item.trim();
    });
  } else if (typeof value === "string") {
    items = value.split(/[,\r\n]+/).map((item) => item.trim());
  } else {
    throw new ModelInputError("备用模型格式无效");
  }
  const deduped = Array.from(new Set(items.filter(Boolean)));
  if (deduped.length > MAX_FALLBACK_MODELS) {
    throw new ModelInputError(`备用模型最多填写 ${MAX_FALLBACK_MODELS} 个`);
  }
  for (const model of deduped) {
    if (model.length > 200) throw new ModelInputError("备用模型 ID 过长");
  }
  return deduped;
}

function parseReasoningEffort(value: unknown): ReasoningEffortOption {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value === "string" && (VALID_REASONING_EFFORTS as readonly string[]).includes(value)) {
    return value as ReasoningEffortOption;
  }
  throw new ModelInputError("请选择有效的思考档位");
}

function parseServicePriceField(
  input: Record<string, unknown>,
  yuanKey: string,
  microKey: string,
  label: string,
): { provided: boolean; value: number | null } {
  if (Object.prototype.hasOwnProperty.call(input, yuanKey) && input[yuanKey] !== undefined) {
    return { provided: true, value: parseYuanToMicroCny(input[yuanKey], label) };
  }
  if (Object.prototype.hasOwnProperty.call(input, microKey) && input[microKey] !== undefined) {
    const raw = input[microKey];
    if (raw === null || raw === "") return { provided: true, value: null };
    if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0 || raw > MAX_PRICE_MICRO_CNY) {
      throw new ModelInputError(`请填写有效的${label}`);
    }
    return { provided: true, value: raw };
  }
  return { provided: false, value: null };
}

function nullableMicro(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function rowToManaged(row: ServiceConfigRow): ManagedServiceConfig {
  const spec = DEFAULT_SERVICE_SPECS[row.serviceKey];
  return {
    serviceKey: row.serviceKey,
    enabled: row.enabled === 1,
    source: "db",
    baseUrl: row.baseUrl,
    hasApiKey: Boolean(row.encryptedKey),
    modelId: row.modelId,
    fallbackModels: parseStoredFallbackModels(row.fallbackModelsJson),
    reasoningEffort: parseStoredReasoningEffort(row.extraJson, spec.reasoningEffort),
    billingOwner: row.billingOwner === "customer" ? "customer" : "provider",
    priceInputPerMMicroCny: nullableMicro(row.priceInputPerMMicroCny),
    priceOutputPerMMicroCny: nullableMicro(row.priceOutputPerMMicroCny),
    pricePerCallMicroCny: nullableMicro(row.pricePerCallMicroCny),
    updatedAt: row.updatedAt,
  };
}

function envToManaged(key: ServiceKey): ManagedServiceConfig {
  const spec = DEFAULT_SERVICE_SPECS[key];
  const envCfg = getAiGatewayConfig();
  return {
    serviceKey: key,
    enabled: Boolean(envCfg),
    source: envCfg ? "env" : "unconfigured",
    baseUrl: envCfg?.originBaseUrl ?? "",
    hasApiKey: Boolean(envCfg),
    modelId: spec.modelId,
    fallbackModels: [...spec.fallbackModels],
    reasoningEffort: spec.reasoningEffort,
    billingOwner: "provider",
    priceInputPerMMicroCny: spec.priceInputPerMMicroCny,
    priceOutputPerMMicroCny: spec.priceOutputPerMMicroCny,
    pricePerCallMicroCny: spec.pricePerCallMicroCny,
    updatedAt: null,
  };
}

export function getManagedServiceConfigs(): Record<ServiceKey, ManagedServiceConfig> {
  const rows = db()
    .prepare(`SELECT ${SERVICE_COLUMNS} FROM service_configs`)
    .all() as unknown as ServiceConfigRow[];
  const byKey = new Map<ServiceKey, ServiceConfigRow>();
  for (const row of rows) {
    if (isServiceKey(row.serviceKey)) byKey.set(row.serviceKey, row);
  }
  return {
    jev: byKey.has("jev") ? rowToManaged(byKey.get("jev")!) : envToManaged("jev"),
    multimodal: byKey.has("multimodal") ? rowToManaged(byKey.get("multimodal")!) : envToManaged("multimodal"),
  };
}

export function resolveRuntimeServiceConfig(key: ServiceKey): RuntimeServiceConfig | null {
  const row = db()
    .prepare(`SELECT ${SERVICE_COLUMNS} FROM service_configs WHERE service_key = ?`)
    .get(key) as ServiceConfigRow | undefined;

  if (row) {
    if (row.enabled === 0) return null;
    const originBaseUrl = normalizeGatewayOrigin(row.baseUrl);
    if (!originBaseUrl || !row.encryptedKey) return null;
    let apiKey: string;
    try {
      apiKey = decryptSecret(row.encryptedKey);
    } catch (error) {
      console.warn(`[service-configs] decrypt failed for ${key}: ${error instanceof Error ? error.name : "error"}`);
      return null;
    }
    const spec = DEFAULT_SERVICE_SPECS[key];
    return {
      serviceKey: key,
      source: "db",
      originBaseUrl,
      chatCompletionsUrl: `${originBaseUrl}/v1/chat/completions`,
      systemOneUrl: `${originBaseUrl}/v1/systemone`,
      apiKey,
      modelId: row.modelId.trim() || spec.modelId,
      fallbackModels: parseStoredFallbackModels(row.fallbackModelsJson),
      reasoningEffort: parseStoredReasoningEffort(row.extraJson, spec.reasoningEffort),
      billingOwner: row.billingOwner === "customer" ? "customer" : "provider",
      priceInputPerMMicroCny: nullableMicro(row.priceInputPerMMicroCny),
      priceOutputPerMMicroCny: nullableMicro(row.priceOutputPerMMicroCny),
      pricePerCallMicroCny: nullableMicro(row.pricePerCallMicroCny),
    };
  }

  const envCfg = getAiGatewayConfig();
  if (!envCfg) return null;
  const spec = DEFAULT_SERVICE_SPECS[key];
  return {
    serviceKey: key,
    source: "env",
    originBaseUrl: envCfg.originBaseUrl,
    chatCompletionsUrl: envCfg.chatCompletionsUrl,
    systemOneUrl: envCfg.systemOneUrl,
    apiKey: envCfg.apiKey,
    modelId: spec.modelId,
    fallbackModels: [...spec.fallbackModels],
    reasoningEffort: spec.reasoningEffort,
    billingOwner: "provider",
    priceInputPerMMicroCny: spec.priceInputPerMMicroCny,
    priceOutputPerMMicroCny: spec.priceOutputPerMMicroCny,
    pricePerCallMicroCny: spec.pricePerCallMicroCny,
  };
}

export function saveServiceConfig(key: ServiceKey, input: Record<string, unknown>): ManagedServiceConfig {
  if (typeof input.enabled !== "boolean") throw new ModelInputError("请选择启用状态");
  const rawBaseUrl = parseBaseUrl(input.baseUrl);
  const originBaseUrl = normalizeGatewayOrigin(rawBaseUrl);
  if (!originBaseUrl) throw new ModelInputError("请填写有效的上游 Base URL");
  const modelId = parseModelId(input.modelId);
  const fallbackModels = parseFallbackModels(input.fallbackModels);
  const reasoningEffort = parseReasoningEffort(input.reasoningEffort);
  const billingOwner = parseBillingOwner(input.billingOwner);
  const priceIn = parseServicePriceField(input, "priceInputPerMYuan", "priceInputPerMMicroCny", "输入单价");
  const priceOut = parseServicePriceField(input, "priceOutputPerMYuan", "priceOutputPerMMicroCny", "输出单价");
  const priceCall = parseServicePriceField(input, "pricePerCallYuan", "pricePerCallMicroCny", "单次调用价格");

  const connection = db();
  const existing = connection
    .prepare(`SELECT ${SERVICE_COLUMNS} FROM service_configs WHERE service_key = ?`)
    .get(key) as ServiceConfigRow | undefined;

  const hasNewKey = typeof input.apiKey === "string" && Boolean(input.apiKey.trim());
  let encryptedKey: string;
  if (hasNewKey) {
    encryptedKey = encryptSecret(parseApiKey(input.apiKey));
  } else if (existing && normalizeGatewayOrigin(existing.baseUrl) === originBaseUrl && existing.encryptedKey) {
    encryptedKey = existing.encryptedKey;
  } else if (existing) {
    throw new ModelInputError("更换上游地址时，请填写新地址对应的 API Key");
  } else {
    throw new ModelInputError("请填写 API Key");
  }

  const now = Date.now();
  const finalPriceIn = priceIn.provided ? priceIn.value : existing ? nullableMicro(existing.priceInputPerMMicroCny) : null;
  const finalPriceOut = priceOut.provided ? priceOut.value : existing ? nullableMicro(existing.priceOutputPerMMicroCny) : null;
  const finalPriceCall = priceCall.provided ? priceCall.value : existing ? nullableMicro(existing.pricePerCallMicroCny) : null;

  connection
    .prepare(`
      INSERT INTO service_configs (
        service_key, enabled, base_url, encrypted_key, model_id,
        fallback_models_json, extra_json, billing_owner,
        price_input_per_m_micro_cny, price_output_per_m_micro_cny, price_per_call_micro_cny,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(service_key) DO UPDATE SET
        enabled = excluded.enabled,
        base_url = excluded.base_url,
        encrypted_key = excluded.encrypted_key,
        model_id = excluded.model_id,
        fallback_models_json = excluded.fallback_models_json,
        extra_json = excluded.extra_json,
        billing_owner = excluded.billing_owner,
        price_input_per_m_micro_cny = excluded.price_input_per_m_micro_cny,
        price_output_per_m_micro_cny = excluded.price_output_per_m_micro_cny,
        price_per_call_micro_cny = excluded.price_per_call_micro_cny,
        updated_at = excluded.updated_at
    `)
    .run(
      key,
      Number(input.enabled),
      originBaseUrl,
      encryptedKey,
      modelId,
      JSON.stringify(fallbackModels),
      JSON.stringify({ reasoningEffort }),
      billingOwner,
      finalPriceIn,
      finalPriceOut,
      finalPriceCall,
      now,
    );

  return {
    serviceKey: key,
    enabled: input.enabled,
    source: "db",
    baseUrl: originBaseUrl,
    hasApiKey: true,
    modelId,
    fallbackModels,
    reasoningEffort,
    billingOwner,
    priceInputPerMMicroCny: finalPriceIn,
    priceOutputPerMMicroCny: finalPriceOut,
    pricePerCallMicroCny: finalPriceCall,
    updatedAt: now,
  };
}

function sanitizeMessage(text: string, apiKey: string): string {
  let clean = text.replace(/\s+/g, " ").trim();
  if (apiKey && clean.includes(apiKey)) clean = clean.split(apiKey).join("[REDACTED]");
  return clean.slice(0, 200);
}

function resolveTestTarget(key: ServiceKey, input?: Record<string, unknown>): {
  ok: true;
  originBaseUrl: string;
  apiKey: string;
  model: string;
} | {
  ok: false;
  model: string;
  message: string;
} {
  const spec = DEFAULT_SERVICE_SPECS[key];
  const hasBaseUrl = Boolean(input && typeof input.baseUrl === "string" && input.baseUrl.trim());
  if (hasBaseUrl && input) {
    const originBaseUrl = normalizeGatewayOrigin(parseBaseUrl(input.baseUrl));
    const model = typeof input.modelId === "string" && input.modelId.trim()
      ? input.modelId.trim().slice(0, 200)
      : spec.modelId;
    const rawKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    if (rawKey) {
      return { ok: true, originBaseUrl, apiKey: parseApiKey(rawKey), model };
    }
    const existing = db()
      .prepare("SELECT base_url AS baseUrl, encrypted_key AS encryptedKey FROM service_configs WHERE service_key = ?")
      .get(key) as { baseUrl: string; encryptedKey: string } | undefined;
    if (existing && normalizeGatewayOrigin(existing.baseUrl) === originBaseUrl && existing.encryptedKey) {
      return { ok: true, originBaseUrl, apiKey: decryptSecret(existing.encryptedKey), model };
    }
    const envCfg = getAiGatewayConfig();
    if (envCfg && normalizeGatewayOrigin(envCfg.originBaseUrl) === originBaseUrl) {
      return { ok: true, originBaseUrl, apiKey: envCfg.apiKey, model };
    }
    return { ok: false, model, message: "请填写该地址对应的 API Key 后再测试" };
  }

  const runtime = resolveRuntimeServiceConfig(key);
  if (!runtime) {
    return { ok: false, model: spec.modelId, message: "服务未配置或已停用" };
  }
  const overrideModel = input && typeof input.modelId === "string" && input.modelId.trim()
    ? input.modelId.trim().slice(0, 200)
    : runtime.modelId;
  return { ok: true, originBaseUrl: runtime.originBaseUrl, apiKey: runtime.apiKey, model: overrideModel };
}

export async function testServiceConfig(
  key: ServiceKey,
  input?: Record<string, unknown>,
): Promise<ServiceTestResult> {
  const target = resolveTestTarget(key, input);
  if (!target.ok) {
    return { ok: false, status: null, latencyMs: 0, model: target.model, message: target.message };
  }

  const { originBaseUrl, apiKey, model } = target;
  const endpoint = key === "jev" ? `${originBaseUrl}/v1/systemone` : `${originBaseUrl}/v1/chat/completions`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    ...(key === "jev" ? { "TypeSafe-Danger-Zone-Images": "true" } : {}),
  };
  const body = key === "jev"
    ? {
        model,
        state: {
          criteria: { task: "Connectivity check." },
          photos: { sample: "asample" },
        },
        assets: {
          asample: { type: "image", format: "png", data_base64: TEST_PNG_BASE64 },
        },
        questions: {
          ok: {
            type: "noul",
            instructions: "Is photos.sample a valid image?",
            criteria: { true: "valid image", false: "not an image" },
          },
        },
      }
    : {
        model,
        max_tokens: 16,
        messages: [{ role: "user", content: "Reply OK" }],
      };

  const t0 = performance.now();
  const timeoutMs = key === "jev" ? 10_000 : 15_000;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return {
        ok: false,
        status: res.status,
        latencyMs,
        model,
        message: sanitizeMessage(`HTTP ${res.status}${detail ? `: ${detail}` : ""}`, apiKey),
      };
    }
    const payload: unknown = await res.json().catch(() => null);
    const obj = payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null;
    if (key === "jev") {
      if (!obj || !obj.answers || typeof obj.answers !== "object" || Array.isArray(obj.answers)) {
        return {
          ok: false,
          status: res.status,
          latencyMs,
          model,
          message: "上游已响应，但返回格式不符合 SystemOne 协议",
        };
      }
    } else if (!obj || !Array.isArray(obj.choices)) {
      return {
        ok: false,
        status: res.status,
        latencyMs,
        model,
        message: "上游已响应，但返回格式不符合 OpenAI Chat Completions 协议",
      };
    }
    const reportedModel = obj && typeof obj.model === "string" && obj.model.trim() ? obj.model.trim() : model;
    return {
      ok: true,
      status: res.status,
      latencyMs,
      model: reportedModel,
      message: "连接成功",
    };
  } catch (error) {
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    const message = error instanceof Error && error.name === "TimeoutError"
      ? `请求超时（${timeoutMs / 1000} 秒）`
      : sanitizeMessage(error instanceof Error ? error.message : "连接失败", apiKey);
    return { ok: false, status: null, latencyMs, model, message };
  }
}

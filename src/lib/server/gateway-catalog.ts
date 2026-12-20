import { isOpenAiImagesModel } from "@/lib/prompt-compiler";
import { gatewayFallbackBaseUrls } from "@/lib/server/gateway-mirrors";
import type { GatewayModel } from "@/types/gateway";

type RecordValue = Record<string, unknown>;

function object(value: unknown): RecordValue {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
}

function label(value: unknown, limit: number) {
  return typeof value === "string" && value.trim().length <= limit ? value.trim() || undefined : undefined;
}

function positiveInt(...values: unknown[]) {
  return values.find((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0);
}

function labels(...values: unknown[]) {
  for (const value of values) {
    if (!Array.isArray(value)) continue;
    const items = value.flatMap((item) => label(item, 60) ?? []).slice(0, 16);
    if (items.length) return Array.from(new Set(items));
  }
}

function readModel(value: unknown): GatewayModel | undefined {
  const row = object(value);
  const id = label(row.id, 200);
  if (!id) return;
  const architecture = object(row.architecture);
  const limits = object(row.limits);
  const provider = object(row.top_provider);
  const inputModalities = labels(row.input_modalities, architecture.input_modalities);
  const outputModalities = labels(row.output_modalities, architecture.output_modalities);
  const endpoints = labels(row.supported_endpoint_types, row.endpoints);
  const producesImage = outputModalities?.some((item) => item.toLowerCase() === "image");
  const takesImage = inputModalities?.some((item) => item.toLowerCase() === "image");
  const producesText = outputModalities?.some((item) => item.toLowerCase() === "text");
  const listsImageEndpoint = endpoints?.some((item) => /^(image-generation|images?\/generations)$/i.test(item));
  const suggestedUse = producesImage || (outputModalities === undefined && (listsImageEndpoint || isOpenAiImagesModel(id)))
    ? "image"
    : takesImage && producesText ? "agent" : undefined;

  return {
    id,
    name: label(row.display_name, 100) || label(row.name, 100),
    suggestedUse,
    contextWindow: positiveInt(row.context_window, row.context_length, row.max_context_length, limits.context_window, provider.context_length),
    maxInputTokens: positiveInt(row.max_input_tokens, limits.max_input_tokens),
    maxOutputTokens: positiveInt(row.max_output_tokens, row.max_completion_tokens, limits.max_output_tokens, provider.max_completion_tokens),
    inputModalities,
    outputModalities,
    sizes: labels(row.supported_sizes, row.image_sizes, limits.image_sizes),
    endpoints,
    parameters: labels(row.supported_parameters),
  };
}

export class GatewayCatalogError extends Error {}

export async function fetchGatewayCatalog(baseUrl: string, apiKey: string, signal: AbortSignal) {
  let lastError = new GatewayCatalogError("无法读取网关模型目录，请检查地址和网络后重试。");
  for (const candidate of [baseUrl, ...gatewayFallbackBaseUrls(baseUrl)]) {
    let response: Response;
    try {
      response = await fetch(`${candidate}/models`, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      });
    } catch {
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      lastError = new GatewayCatalogError(response.status === 401 || response.status === 403
        ? "网关拒绝了目录访问，请核对 API Key 或权限。"
        : `网关未返回模型目录（HTTP ${response.status}）。`);
      if (response.status !== 401 && response.status !== 403) continue;
      throw lastError;
    }

    const payload = object(await response.json().catch(() => null));
    if (!Array.isArray(payload.data)) {
      lastError = new GatewayCatalogError("网关没有返回 OpenAI 兼容的模型列表。");
      continue;
    }

    const models = new Map<string, GatewayModel>();
    for (const value of payload.data) {
      const model = readModel(value);
      if (model && !models.has(model.id)) models.set(model.id, model);
    }
    return Array.from(models.values());
  }
  throw lastError;
}

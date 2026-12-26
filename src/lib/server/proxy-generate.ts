import type { Account } from "./accounts";
import { db, transaction } from "./database";
import { gatewayFallbackBaseUrls } from "./gateway-mirrors";
import {
  computeUsageCost,
  getModelBillingMeta,
  type ModelBillingMeta,
} from "./inference-records";
import { recordConnectionHealth, resolveImageModel, type UpstreamModel } from "./models";
import { recordImageModelFailure, recordImageModelSuccess } from "./model-health";
import { createRequestId, reportServerError } from "./shipbox-errors";
import {
  detectImageMimeFromBytes,
  imageInputToBlob,
  normalizeBase64ImageDataUrl,
  readDataUrlDimensions,
} from "@/lib/direct-assets";
import {
  UNSUPPORTED_INPUT_FIDELITY_RE,
  UNSUPPORTED_QUALITY_RE,
  buildChatCompletionBody,
  buildGeminiGenerateContentBody,
  buildOpenAiImagesRequest,
  geminiGenerateContentEndpoint,
  isGeminiImageModel,
  shouldFallbackGeminiNativeToChat,
  type GptImageQualityFlags,
} from "@/lib/direct-requests";
import type { ImageCall } from "@/lib/direct-generate";
import {
  imageRatio,
  imageSizesForModel,
  nearestGeminiAspectRatio,
  parseImageSize,
  pickAutoSizeForDimensions,
  pickCutoutSizeForDimensions,
  pickSizeForTier,
  sizesForRatio,
} from "@/lib/image-output";
import { cleanContext, safeCount, safeText, type InferenceContext } from "@/lib/inference-types";
import {
  compileGenerationMessages,
  extractGeminiNativeImageResult,
  extractImageFromCompletion,
  extractImageFromOpenAiImagesResponse,
  extractTextFromChoiceContent,
  extractUpstreamErrorMessage,
  isOpenAiImagesModel,
  shouldRerouteChatErrorToImagesApi,
  type CompileGenerationRequest,
  type CompiledGenerationPayload,
} from "@/lib/prompt-compiler";
import {
  formatUpstreamFailureResponse,
  isContentPolicyError,
  isDefinitivePoolExhaustedError,
  isModelPoolUnavailableError,
  sanitizeUpstreamDetail,
  sleepWithAbort,
  UpstreamTimeoutError,
  type UpstreamEndpointKind,
} from "@/lib/upstream-errors";
import { isAutoImageModelId } from "@/lib/model-routing";

const IMAGE_GENERATION_TIMEOUT_MS = 300_000;
const REMOTE_IMAGE_TIMEOUT_MS = 45_000;
const MAX_REMOTE_IMAGE_BYTES = 25 * 1024 * 1024;
const IMAGE_LEASE_MS = 390_000;
const MAX_REFERENCE_IMAGES = 6;
const MAX_UPSTREAM_ATTEMPTS = 3;
const MAX_AUTO_MODEL_FAILOVERS = 2;

class ProxyRequestInputError extends Error {}
class ProxyImageOutputError extends Error {}

export type ProxyGenerateRequest = CompileGenerationRequest & {
  context?: InferenceContext;
};

export type ProxyGenerateResult =
  | {
      ok: true;
      resultUrl: string;
      model: string;
      finalPrompt: string;
      requestId: string;
    }
  | {
      ok: false;
      status: number;
      error: string;
      code?: string;
      requestId?: string;
      resultUnknown?: boolean;
      retryAfterMs?: number;
    };

interface UpstreamTelemetry {
  upstreamStatus?: number;
  upstreamRequestId?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  endpointPath: string;
}

type ProxyAttemptOutcome =
  | {
      ok: true;
      resultUrl: string;
      endpoint: UpstreamEndpointKind;
      endpointPath: string;
      attempts?: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
      rawErrorText: string;
      endpoint: UpstreamEndpointKind;
      endpointPath: string;
      retryable: boolean;
      resultUnknown?: boolean;
      attempts?: number;
    };

function buildUpstreamUrl(baseUrl: string, endpointPath: string): string {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  return endpointPath.startsWith("/v1beta/")
    ? `${normalizedBase.replace(/\/v1(?:beta)?$/i, "")}${endpointPath}`
    : `${normalizedBase}${endpointPath}`;
}

function defaultEndpointPath(modelId: string, hasInputs: boolean): string {
  if (isOpenAiImagesModel(modelId)) {
    return hasInputs ? "/images/edits" : "/images/generations";
  }
  if (isGeminiImageModel(modelId)) {
    return geminiGenerateContentEndpoint(modelId);
  }
  return "/chat/completions";
}

function redactSecret(text: string, secret: string): string {
  const trimmedSecret = secret.trim();
  if (!trimmedSecret) return text;
  return text.split(trimmedSecret).join("[redacted]");
}

function resolveEffectiveGenerationMode(
  requestedMode: unknown,
  hasSource: boolean,
  refCount: number,
): string {
  const rawMode = typeof requestedMode === "string" ? requestedMode.trim() : "";
  let effectiveMode =
    rawMode || (hasSource ? (refCount > 0 ? "image" : "text-edit") : "text-to-image");
  if (hasSource && effectiveMode === "text-to-image") {
    effectiveMode = refCount > 0 ? "image" : "text-edit";
  }
  if (effectiveMode === "text-edit" && !hasSource) {
    throw new ProxyRequestInputError("文字改图模式缺少待改底图，请先上传或选择原图");
  }
  return effectiveMode;
}

function validateImageInputString(value: unknown, label: string): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") {
    throw new ProxyRequestInputError(`${label}格式无效`);
  }
  const trimmed = value.trim();
  if (!trimmed) return "";
  const normalized = normalizeBase64ImageDataUrl(trimmed);
  if (!normalized) {
    throw new ProxyRequestInputError(`${label}尚未加载完成，请重新选择`);
  }
  return normalized;
}

function resolveOutput(
  input: CompileGenerationRequest,
  model: UpstreamModel,
  referenceImageDataUrl?: string,
) {
  if (input.mode === "region-crop-edit") {
    return { ratio: "auto", size: undefined };
  }
  if (input.mode === "shiguang-cutout") {
    const requestedRatio = (input.ratio || "auto").trim();
    const tier =
      input.resolution === "1K" || input.resolution === "2K" || input.resolution === "4K"
        ? input.resolution
        : "4K";
    const allowed = model.outputSizes?.length
      ? model.outputSizes
      : imageSizesForModel(model.modelId);
    const refDims = readDataUrlDimensions(referenceImageDataUrl);
    const parsedRatio = /^(\d+):(\d+)$/.exec(requestedRatio);
    const targetW = parsedRatio ? Number(parsedRatio[1]) : refDims?.width;
    const targetH = parsedRatio ? Number(parsedRatio[2]) : refDims?.height;

    if (allowed.length) {
      const picked =
        targetW && targetH
          ? pickCutoutSizeForDimensions(allowed, targetW, targetH, tier)
          : pickSizeForTier(sizesForRatio(allowed, "3:4"), tier) ??
            pickSizeForTier(sizesForRatio(allowed, "2:3"), tier) ??
            pickSizeForTier(allowed, tier);
      const pixels = parseImageSize(picked);
      return {
        ratio: pixels
          ? imageRatio(pixels.width, pixels.height)
          : requestedRatio === "auto"
            ? "2:3"
            : requestedRatio,
        size: picked,
      };
    }
    return {
      ratio:
        requestedRatio !== "auto"
          ? requestedRatio
          : refDims
            ? nearestGeminiAspectRatio(refDims.width, refDims.height)
            : "2:3",
      size: undefined,
    };
  }
  const ratio = input.ratio || "auto";
  const allowed = model.outputSizes ?? [];
  const tier =
    input.resolution === "1K" || input.resolution === "2K" || input.resolution === "4K"
      ? input.resolution
      : "4K";
  if (!allowed.length) {
    const sourceDims =
      ratio === "auto" && isGeminiImageModel(model.modelId)
        ? readDataUrlDimensions(referenceImageDataUrl)
        : undefined;
    return {
      ratio: sourceDims ? nearestGeminiAspectRatio(sourceDims.width, sourceDims.height) : ratio,
      size: undefined,
    };
  }
  const parsedInput = parseImageSize(input.size);
  const validInputSize = parsedInput && allowed.includes(parsedInput.size) ? parsedInput.size : undefined;
  if (!validInputSize && ratio === "auto") {
    const refDims = readDataUrlDimensions(referenceImageDataUrl);
    const autoSize = refDims
      ? pickAutoSizeForDimensions(allowed, refDims.width, refDims.height, tier)
      : pickSizeForTier(sizesForRatio(allowed, "1:1"), tier) ?? pickSizeForTier(allowed, tier);
    const pixels = parseImageSize(autoSize);
    return {
      ratio: pixels ? imageRatio(pixels.width, pixels.height) : ratio,
      size: autoSize,
    };
  }
  const size = validInputSize ?? pickSizeForTier(sizesForRatio(allowed, ratio), tier);
  if (!size || !allowed.includes(size)) {
    throw new ProxyRequestInputError("当前模型没有此输出规格，请重新选择画幅和尺寸");
  }
  const pixels = parseImageSize(size)!;
  const exactRatio = imageRatio(pixels.width, pixels.height);
  if (ratio !== "auto" && ratio !== exactRatio) {
    throw new ProxyRequestInputError(`画幅 ${ratio} 与尺寸 ${size} 不匹配，请重新选择`);
  }
  return { ratio: exactRatio, size };
}

function validateOutputDimensions(resultUrl: string, requestedSize?: string) {
  let dimensions: ReturnType<typeof imageInputToBlob>["dimensions"];
  try {
    ({ dimensions } = imageInputToBlob(resultUrl));
  } catch (error) {
    throw new ProxyImageOutputError(
      error instanceof Error && error.message !== "图片尚未加载完成，请重新选择"
        ? `上游返回的图片无效：${error.message}`
        : "上游返回的图片数据无效，请重试",
    );
  }
  if (requestedSize && `${dimensions.width}x${dimensions.height}` !== requestedSize) {
    throw new ProxyImageOutputError(
      `所选尺寸为 ${requestedSize}，上游实际返回 ${dimensions.width}x${dimensions.height}，未将该图存为成片。`,
    );
  }
}

export async function inlineRemoteImageAsDataUrlNode(
  value: string,
  signal: AbortSignal,
): Promise<string> {
  if (/^data:/i.test(value.trim())) {
    return normalizeBase64ImageDataUrl(value) ?? value;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("上游返回的图片地址无效");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("上游图片需通过 HTTPS 下载");
  }
  const response = await fetch(url, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(REMOTE_IMAGE_TIMEOUT_MS)]),
  });
  if (!response.ok) {
    throw new Error(`下载上游图片失败（HTTP ${response.status}）`);
  }
  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REMOTE_IMAGE_BYTES) {
    throw new Error("上游返回图片体积过大");
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength === 0) {
    throw new Error("上游返回图片内容为空");
  }
  if (buffer.byteLength > MAX_REMOTE_IMAGE_BYTES) {
    throw new Error("上游返回图片体积过大");
  }
  const sniffed = detectImageMimeFromBytes(buffer);
  if (!sniffed && !contentType.startsWith("image/")) {
    throw new Error("上游图片响应类型无效");
  }
  const mime = sniffed ?? (contentType === "image/jpg" ? "image/jpeg" : contentType);
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

function recordUpstreamTelemetry(
  telemetry: UpstreamTelemetry,
  response: Response,
  payload: unknown,
  endpointPath: string,
) {
  telemetry.endpointPath = endpointPath;
  telemetry.upstreamStatus = response.status;
  const result = payload as {
    id?: unknown;
    usage?: Record<string, unknown>;
    usageMetadata?: Record<string, unknown>;
  } | null;
  const reqId =
    response.headers.get("x-request-id") ||
    response.headers.get("request-id") ||
    (typeof result?.id === "string" ? result.id : "");
  if (reqId) {
    telemetry.upstreamRequestId = safeText(reqId, 200) || undefined;
  }

  const usage = result?.usage;
  const geminiUsage = result?.usageMetadata;
  if (usage) {
    const inputTokens = safeCount(usage.prompt_tokens ?? usage.input_tokens);
    const outputTokens = safeCount(usage.completion_tokens ?? usage.output_tokens);
    const totalTokens =
      safeCount(usage.total_tokens) ??
      (inputTokens !== undefined && outputTokens !== undefined
        ? safeCount(inputTokens + outputTokens)
        : undefined);
    if (inputTokens !== undefined) telemetry.inputTokens = inputTokens;
    if (outputTokens !== undefined) telemetry.outputTokens = outputTokens;
    if (totalTokens !== undefined) telemetry.totalTokens = totalTokens;
  } else if (geminiUsage) {
    const inputTokens = safeCount(geminiUsage.promptTokenCount);
    const outputTokens = safeCount(geminiUsage.candidatesTokenCount);
    const totalTokens =
      safeCount(geminiUsage.totalTokenCount) ??
      (inputTokens !== undefined && outputTokens !== undefined
        ? safeCount(inputTokens + outputTokens)
        : undefined);
    if (inputTokens !== undefined) telemetry.inputTokens = inputTokens;
    if (outputTokens !== undefined) telemetry.outputTokens = outputTokens;
    if (totalTokens !== undefined) telemetry.totalTokens = totalTokens;
  }
}

async function readUpstreamJson(
  response: Response,
  telemetry: UpstreamTelemetry,
  endpointPath: string,
): Promise<{ rawText: string; data: unknown }> {
  const rawText = await response.text();
  let data: unknown;
  try {
    data = JSON.parse(rawText);
  } catch {
    data = null;
  }
  recordUpstreamTelemetry(telemetry, response, data, endpointPath);
  return { rawText, data };
}

function isRetryableProxyStatus(status: number, mode: string): boolean {
  if (status === 504 || status === 524) return false;
  if (mode === "shiguang-cutout" && status >= 500) return false;
  return status === 429 || status === 503;
}

function isPreConnectNetworkError(error: unknown, reqSignal: AbortSignal): boolean {
  if (reqSignal.aborted || error instanceof UpstreamTimeoutError) return false;
  if (!(error instanceof Error)) return false;
  const cause = (error as Error & { cause?: unknown }).cause;
  const causeCode =
    cause && typeof cause === "object" && "code" in cause && typeof (cause as { code?: unknown }).code === "string"
      ? (cause as { code: string }).code
      : "";
  const combined = `${error.name} ${error.message} ${causeCode}`;
  return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT/i.test(combined);
}

function failureFromResponse(
  response: Response,
  rawText: string,
  endpoint: UpstreamEndpointKind,
  endpointPath: string,
  mode: string,
): ProxyAttemptOutcome {
  return {
    ok: false,
    status: response.status,
    error: `上游模型请求失败（HTTP ${response.status}）`,
    rawErrorText: extractUpstreamErrorMessage(rawText, response.status),
    endpoint,
    endpointPath,
    retryable: isRetryableProxyStatus(response.status, mode),
    resultUnknown:
      response.status === 504 ||
      response.status === 524 ||
      (mode === "shiguang-cutout" && response.status >= 500),
  };
}

interface ProxyCallContext {
  model: UpstreamModel;
  baseUrl: string;
  resolvedSource: string;
  resolvedRefs: string[];
  compiled: CompiledGenerationPayload;
  compileInput: CompileGenerationRequest;
  reqSignal: AbortSignal;
  telemetry: UpstreamTelemetry;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  reqSignal: AbortSignal,
): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(IMAGE_GENERATION_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([reqSignal, timeoutSignal]),
    });
  } catch (error) {
    if (timeoutSignal.aborted && !reqSignal.aborted) {
      throw new UpstreamTimeoutError();
    }
    throw error;
  }
}

function asOpenAiImagesCall(ctx: ProxyCallContext): ImageCall {
  return {
    model: {
      modelId: ctx.model.modelId,
      baseUrl: ctx.baseUrl,
      apiKey: ctx.model.apiKey,
      outputSizes: ctx.model.outputSizes,
    },
    resolvedSource: ctx.resolvedSource,
    resolvedRefs: ctx.resolvedRefs,
    compiled: ctx.compiled,
    compileInput: ctx.compileInput,
    reqSignal: ctx.reqSignal,
  } as ImageCall;
}

async function callOpenAiImages(ctx: ProxyCallContext): Promise<ProxyAttemptOutcome> {
  const { model, baseUrl, compileInput, reqSignal, telemetry } = ctx;
  const isGptImageModel = /(?:^|\/)gpt-image-/i.test(model.modelId);
  let upstreamAccepted = false;

  try {
    let qualityFlags: GptImageQualityFlags = {
      quality: isGptImageModel,
      inputFidelity: isGptImageModel,
    };
    let request = buildOpenAiImagesRequest(asOpenAiImagesCall(ctx), qualityFlags);
    let upstreamRes = await fetchWithTimeout(
      buildUpstreamUrl(baseUrl, request.endpoint),
      {
        method: "POST",
        headers: request.headers,
        body: request.body,
      },
      reqSignal,
    );
    upstreamAccepted = upstreamRes.ok;
    let { rawText, data } = await readUpstreamJson(upstreamRes, telemetry, request.endpoint);

    while (
      !upstreamRes.ok &&
      isGptImageModel &&
      (upstreamRes.status === 400 || upstreamRes.status === 422) &&
      (qualityFlags.quality || qualityFlags.inputFidelity)
    ) {
      const dropInputFidelity =
        qualityFlags.inputFidelity && UNSUPPORTED_INPUT_FIDELITY_RE.test(rawText);
      const dropQuality = qualityFlags.quality && UNSUPPORTED_QUALITY_RE.test(rawText);
      if (!dropInputFidelity && !dropQuality) break;
      qualityFlags = {
        quality: qualityFlags.quality && !dropQuality,
        inputFidelity: qualityFlags.inputFidelity && !dropInputFidelity,
      };
      request = buildOpenAiImagesRequest(asOpenAiImagesCall(ctx), qualityFlags);
      upstreamRes = await fetchWithTimeout(
        buildUpstreamUrl(baseUrl, request.endpoint),
        {
          method: "POST",
          headers: request.headers,
          body: request.body,
        },
        reqSignal,
      );
      upstreamAccepted = upstreamRes.ok;
      ({ rawText, data } = await readUpstreamJson(upstreamRes, telemetry, request.endpoint));
    }

    if (!upstreamRes.ok) {
      return failureFromResponse(upstreamRes, rawText, "images", request.endpoint, compileInput.mode || "image");
    }

    const extracted = extractImageFromOpenAiImagesResponse(data);
    if (!extracted) {
      return {
        ok: false,
        status: 502,
        error: "Images API 未返回有效图像数据",
        rawErrorText: extractUpstreamErrorMessage(rawText, upstreamRes.status),
        endpoint: "images",
        endpointPath: request.endpoint,
        retryable: false,
      };
    }

    const resultUrl = await inlineRemoteImageAsDataUrlNode(extracted, reqSignal);
    validateOutputDimensions(
      resultUrl,
      compileInput.mode === "shiguang-cutout" ? undefined : compileInput.size,
    );
    return { ok: true, resultUrl, endpoint: "images", endpointPath: request.endpoint };
  } catch (error) {
    if (compileInput.mode === "shiguang-cutout" && upstreamAccepted && error instanceof Error) {
      throw Object.assign(error, { resultUnknown: true });
    }
    throw error;
  }
}

async function callChatCompletions(ctx: ProxyCallContext): Promise<ProxyAttemptOutcome> {
  const { model, baseUrl, compiled, compileInput, reqSignal, telemetry } = ctx;
  const endpointPath = "/chat/completions";
  const upstreamRes = await fetchWithTimeout(
    buildUpstreamUrl(baseUrl, endpointPath),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${model.apiKey}`,
      },
      body: JSON.stringify(buildChatCompletionBody(model.modelId, compiled.messages, compileInput)),
    },
    reqSignal,
  );
  const { rawText, data } = await readUpstreamJson(upstreamRes, telemetry, endpointPath);
  if (!upstreamRes.ok) {
    return failureFromResponse(upstreamRes, rawText, "chat", endpointPath, compileInput.mode || "image");
  }
  const extracted = extractImageFromCompletion(data);
  if (!extracted) {
    const response = data as { choices?: { message?: { content?: unknown } }[] } | null;
    const detail =
      extractTextFromChoiceContent(response?.choices?.[0]?.message?.content) ||
      extractUpstreamErrorMessage(rawText, upstreamRes.status);
    return {
      ok: false,
      status: 502,
      error: "模型未返回图像数据",
      rawErrorText: detail,
      endpoint: "chat",
      endpointPath,
      retryable: false,
    };
  }
  const resultUrl = await inlineRemoteImageAsDataUrlNode(extracted, reqSignal);
  validateOutputDimensions(
    resultUrl,
    compileInput.mode === "shiguang-cutout" ? undefined : compileInput.size,
  );
  return { ok: true, resultUrl, endpoint: "chat", endpointPath };
}

async function callGeminiNative(ctx: ProxyCallContext): Promise<ProxyAttemptOutcome> {
  const { model, baseUrl, compiled, compileInput, reqSignal, telemetry } = ctx;
  const endpointPath = geminiGenerateContentEndpoint(model.modelId);
  const upstreamRes = await fetchWithTimeout(
    buildUpstreamUrl(baseUrl, endpointPath),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${model.apiKey}`,
      },
      body: JSON.stringify(buildGeminiGenerateContentBody(model.modelId, compiled.messages, compileInput)),
    },
    reqSignal,
  );
  const { rawText, data } = await readUpstreamJson(upstreamRes, telemetry, endpointPath);
  if (!upstreamRes.ok) {
    return failureFromResponse(upstreamRes, rawText, "gemini", endpointPath, compileInput.mode || "image");
  }
  const extracted = extractGeminiNativeImageResult(data);
  if (!extracted.image) {
    const reasonDetail = extracted.detail || extractUpstreamErrorMessage(rawText, upstreamRes.status);
    const blocked =
      isContentPolicyError(extracted.blockReason) ||
      isContentPolicyError(extracted.finishReason) ||
      isContentPolicyError(reasonDetail);
    return {
      ok: false,
      status: blocked ? 422 : 502,
      error: blocked ? "触发上游内容安全审核" : "模型未返回图像数据",
      rawErrorText: reasonDetail,
      endpoint: "gemini",
      endpointPath,
      retryable: false,
    };
  }
  const resultUrl = await inlineRemoteImageAsDataUrlNode(extracted.image, reqSignal);
  validateOutputDimensions(
    resultUrl,
    compileInput.mode === "shiguang-cutout" ? undefined : compileInput.size,
  );
  return { ok: true, resultUrl, endpoint: "gemini", endpointPath };
}

async function runSingleProtocolAttempt(ctx: ProxyCallContext): Promise<ProxyAttemptOutcome> {
  if (isOpenAiImagesModel(ctx.model.modelId)) {
    return callOpenAiImages(ctx);
  }
  if (isGeminiImageModel(ctx.model.modelId)) {
    const nativeRes = await callGeminiNative(ctx);
    if (
      !nativeRes.ok &&
      !ctx.reqSignal.aborted &&
      shouldFallbackGeminiNativeToChat(nativeRes.status, nativeRes.rawErrorText)
    ) {
      return callChatCompletions(ctx);
    }
    return nativeRes;
  }
  const chatRes = await callChatCompletions(ctx);
  if (
    !chatRes.ok &&
    !ctx.reqSignal.aborted &&
    shouldRerouteChatErrorToImagesApi(chatRes.status, chatRes.rawErrorText)
  ) {
    return callOpenAiImages(ctx);
  }
  return chatRes;
}

function allocateProxyUsageSlot(params: {
  account: Account;
  model: UpstreamModel;
  billingMeta: ModelBillingMeta;
  traceId: string;
  endpointPath: string;
  contextJson: string;
  startedAt: number;
}): number | null {
  return transaction((connection) => {
    const now = params.startedAt;
    const configured = Number(process.env.KADA_UPSTREAM_CONCURRENCY || 6);
    const globalLimit = Number.isInteger(configured) && configured > 0 ? Math.min(configured, 24) : 6;
    const connectionLimit = params.model.connections.find((c) => c.id === params.model.connectionId)?.maxConcurrency ?? globalLimit;
    const occupied = connection
      .prepare("SELECT COUNT(*) AS count FROM usage WHERE connection_id = ? AND status = 'pending' AND lease_until > ?")
      .get(params.model.connectionId, now) as { count: number };
    if (occupied.count >= connectionLimit) return null;

    const inserted = connection
      .prepare(
        `INSERT INTO usage
          (user_id, username, kind, model_id, model_name, started_at, status, trace_id, attempt_no, endpoint, lease_until, context_json, billing_owner, service_category, delivery_mode, connection_id)
         VALUES (?, ?, 'image', ?, ?, ?, 'pending', ?, 1, ?, ?, ?, ?, 'image', 'proxy', ?)`,
      )
      .run(
        params.account.id,
        params.account.username,
        params.model.modelId,
        params.model.name,
        now,
        params.traceId,
        params.endpointPath,
        now + IMAGE_LEASE_MS,
        params.contextJson,
        params.billingMeta.billingOwner,
        params.model.connectionId,
      );
    return Number(inserted.lastInsertRowid);
  });
}

function settleProxyUsage(params: {
  usageId: number;
  modelId: string;
  startedAt: number;
  billingMeta: ModelBillingMeta;
  telemetry: UpstreamTelemetry;
  success: boolean;
  errorMessage: string;
  connectionId?: string;
}) {
  const imageCount = params.success ? 1 : 0;
  const { costMicroCny, unitPriceSnapshot } = computeUsageCost(params.billingMeta, {
    success: params.success,
    imageCount,
    inputTokens: params.telemetry.inputTokens,
    outputTokens: params.telemetry.outputTokens,
  });
  const now = Date.now();
  const durationMs = Math.max(0, now - params.startedAt);
  const changed = db()
    .prepare(
      `UPDATE usage SET
        status = ?,
        duration_ms = ?,
        upstream_status = ?,
        upstream_request_id = ?,
        input_tokens = ?,
        output_tokens = ?,
        total_tokens = ?,
        image_count = ?,
        error_message = ?,
        reported_at = ?,
        lease_until = NULL,
        cost_micro_cny = ?,
        unit_price_snapshot = ?,
        endpoint = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .run(
      params.success ? "success" : "failed",
      durationMs,
      params.telemetry.upstreamStatus ?? null,
      params.telemetry.upstreamRequestId ?? null,
      params.telemetry.inputTokens ?? null,
      params.telemetry.outputTokens ?? null,
      params.telemetry.totalTokens ?? null,
      imageCount,
      params.success ? null : safeText(params.errorMessage, 600) || "未收到完整结果",
      now,
      costMicroCny,
      unitPriceSnapshot,
      params.telemetry.endpointPath,
      params.usageId,
    ).changes;
  if (changed) {
    if (params.connectionId) {
      recordConnectionHealth(params.connectionId, {
        ok: params.success,
        latencyMs: durationMs,
        status: params.telemetry.upstreamStatus,
        error: params.errorMessage,
      });
    }
    if (params.success) recordImageModelSuccess(params.modelId);
    else recordImageModelFailure(params.modelId, params.telemetry.upstreamStatus, params.errorMessage);
  }
}

export async function executeProxyGenerate(
  account: Account,
  input: ProxyGenerateRequest,
  reqSignal: AbortSignal,
): Promise<ProxyGenerateResult> {
  const traceId = createRequestId();
  let model: UpstreamModel | undefined;
  let usageId: number | null = null;
  let billingMeta: ModelBillingMeta | undefined;
  let startedAt = Date.now();
  let succeeded = false;
  let settlementError = "";
  let telemetry: UpstreamTelemetry = { endpointPath: "/chat/completions" };

  try {
    const requestedModelId = typeof input.modelId === "string" ? input.modelId : "";
    const resolution = typeof input.resolution === "string" ? input.resolution : undefined;
    const ratio = typeof input.ratio === "string" ? input.ratio : undefined;
    const rawRefs = Array.isArray(input.referenceDataUrls)
      ? input.referenceDataUrls
      : input.referenceDataUrl
        ? [input.referenceDataUrl]
        : [];
    if (rawRefs.length > MAX_REFERENCE_IMAGES) {
      throw new ProxyRequestInputError(`参考图最多支持 ${MAX_REFERENCE_IMAGES} 张`);
    }
    const resolvedSource = validateImageInputString(input.sourceDataUrl, "原图");
    const resolvedRefs = rawRefs
      .map((item, idx) => validateImageInputString(item, `参考图 ${idx + 1}`))
      .filter(Boolean);
    const mode = resolveEffectiveGenerationMode(input.mode, Boolean(resolvedSource), resolvedRefs.length);

    const allowAutoFailover = isAutoImageModelId(requestedModelId);
    const triedModelIds: string[] = [];
    const context = cleanContext({ ...input.context, mode });

    model = resolveImageModel(requestedModelId, { resolution, ratio, mode });
    if (!model) {
      return { ok: false, status: 400, error: "该模型不可用，请重新选择", requestId: traceId };
    }

    for (let failoverIndex = 0; failoverIndex <= (allowAutoFailover ? MAX_AUTO_MODEL_FAILOVERS : 0); failoverIndex++) {
      const output = resolveOutput({ ...input, mode }, model, resolvedSource || resolvedRefs[0]);
      const compileInput: CompileGenerationRequest = {
        ...input,
        ...output,
        sourceDataUrl: resolvedSource,
        referenceDataUrl: undefined,
        referenceDataUrls: resolvedRefs,
        mode,
        modelId: model.modelId,
      };
      const compiled = compileGenerationMessages(compileInput);
      billingMeta = getModelBillingMeta("image", model.modelId);
      const initialEndpoint = defaultEndpointPath(
        model.modelId,
        Boolean(resolvedSource || resolvedRefs.length > 0),
      );
      telemetry = { endpointPath: initialEndpoint };
      startedAt = Date.now();
      settlementError = "";

      usageId = allocateProxyUsageSlot({
        account,
        model,
        billingMeta,
        traceId,
        endpointPath: initialEndpoint,
        contextJson: JSON.stringify(context),
        startedAt,
      });
      if (usageId === null) {
        return {
          ok: false,
          status: 429,
          code: "SLOTS_FULL",
          error: "等待其他任务完成",
          retryAfterMs: 1500,
          requestId: traceId,
        };
      }

      const baseUrls = Array.from(
        new Set([model.baseUrl.replace(/\/+$/, ""), ...gatewayFallbackBaseUrls(model.baseUrl)]),
      );
      const retryBudgetMs = mode === "special-layout" ? 160_000 : 135_000;
      const canAttemptFailover = allowAutoFailover && failoverIndex < MAX_AUTO_MODEL_FAILOVERS;
      let lastAttempt: ProxyAttemptOutcome | null = null;
      let finalResultUrl = "";

      for (let attemptIndex = 1; attemptIndex <= MAX_UPSTREAM_ATTEMPTS; attemptIndex++) {
        const baseUrl = baseUrls[(attemptIndex - 1) % baseUrls.length];
        try {
          const result = await runSingleProtocolAttempt({
            model,
            baseUrl,
            resolvedSource,
            resolvedRefs,
            compiled,
            compileInput,
            reqSignal,
            telemetry,
          });
          if (result.ok) {
            finalResultUrl = result.resultUrl;
            lastAttempt = { ...result, attempts: attemptIndex };
            break;
          }
          lastAttempt = { ...result, attempts: attemptIndex };
          const elapsedMs = Date.now() - startedAt;
          const poolExhausted =
            isDefinitivePoolExhaustedError(result.status, result.rawErrorText) ||
            (canAttemptFailover && isModelPoolUnavailableError(result.status, result.rawErrorText));
          const canRetry =
            !poolExhausted &&
            attemptIndex < MAX_UPSTREAM_ATTEMPTS &&
            result.retryable &&
            !reqSignal.aborted &&
            elapsedMs < retryBudgetMs;
          if (!canRetry) break;
          await sleepWithAbort(1500 * attemptIndex, reqSignal);
        } catch (error) {
          const elapsedMs = Date.now() - startedAt;
          const hasResultUnknown = Boolean(
            error && typeof error === "object" && "resultUnknown" in error && error.resultUnknown,
          );
          const canRetry =
            attemptIndex < MAX_UPSTREAM_ATTEMPTS &&
            !hasResultUnknown &&
            isPreConnectNetworkError(error, reqSignal) &&
            elapsedMs < retryBudgetMs;
          if (!canRetry) throw error;
          await sleepWithAbort(1500 * attemptIndex, reqSignal);
        }
      }

      if (!lastAttempt || !lastAttempt.ok) {
        const status = lastAttempt?.status ?? 502;
        const baseError = lastAttempt?.error ?? "上游模型请求失败";
        const rawErrorText = redactSecret(lastAttempt?.rawErrorText ?? "", model.apiKey);
        const formatted = formatUpstreamFailureResponse({
          upstreamStatus: status,
          baseError,
          rawErrorText,
          modelId: model.modelId,
          mode,
          endpoint: lastAttempt?.endpoint,
          attempts: lastAttempt?.attempts ?? MAX_UPSTREAM_ATTEMPTS,
        });
        settlementError = safeText(rawErrorText || baseError, 600);
        const shouldFailover =
          canAttemptFailover &&
          !reqSignal.aborted &&
          !lastAttempt?.resultUnknown &&
          !(mode === "shiguang-cutout" && status >= 500) &&
          isModelPoolUnavailableError(status, rawErrorText);
        if (shouldFailover) {
          const failedModelId = model.modelId;
          settleProxyUsage({
            usageId,
            modelId: failedModelId,
            connectionId: model?.connectionId,
            startedAt,
            billingMeta,
            telemetry,
            success: false,
            errorMessage: settlementError,
          });
          usageId = null;
          model.apiKey = "";
          triedModelIds.push(failedModelId);
          const nextModel = resolveImageModel(requestedModelId, {
            resolution,
            ratio,
            mode,
            excludeModelIds: triedModelIds,
          });
          if (nextModel) {
            model = nextModel;
            continue;
          }
        }
        if (!reqSignal.aborted) {
          reportServerError({
            route: "/api/proxy/generate",
            method: "POST",
            status: formatted.httpStatus,
            kind: "http_5xx",
            errorName: "ProxyImageUpstreamError",
            error: new Error(redactSecret(formatted.telemetryMessage, model.apiKey)),
            requestId: traceId,
            actorRole: account.role,
          });
        }
        const poolHint =
          !allowAutoFailover && isModelPoolUnavailableError(status, rawErrorText)
            ? "（当前所选模型上游通道暂时无可用资源，可在偏好设置切为「自动匹配」或其他可用模型后重试）"
            : "";
        return {
          ok: false,
          status: formatted.httpStatus,
          error: `${formatted.userMessage}${poolHint}`,
          requestId: traceId,
          code: lastAttempt?.resultUnknown ? "RESULT_UNKNOWN" : undefined,
          resultUnknown: Boolean(lastAttempt?.resultUnknown),
        };
      }

      succeeded = true;
      return {
        ok: true,
        resultUrl: finalResultUrl,
        model: model.modelId,
        finalPrompt: compiled.finalPrompt,
        requestId: traceId,
      };
    }
    return { ok: false, status: 502, error: "上游模型请求失败", requestId: traceId };
  } catch (error) {
    if (error instanceof ProxyRequestInputError || error instanceof ProxyImageOutputError) {
      settlementError = safeText(error.message, 600);
      return {
        ok: false,
        status: error instanceof ProxyRequestInputError ? 400 : 502,
        error: error.message,
        requestId: traceId,
      };
    }
    const aborted = reqSignal.aborted || (error instanceof Error && error.name === "AbortError");
    if (aborted) {
      settlementError = "生图请求已取消";
      return {
        ok: false,
        status: 499,
        code: "ABORTED",
        error: "生图请求已取消",
        requestId: traceId,
      };
    }
    const isTimeout = error instanceof UpstreamTimeoutError;
    const rawMessage = error instanceof Error ? error.message : String(error);
    const sanitizedMessage = sanitizeUpstreamDetail(
      redactSecret(rawMessage, model?.apiKey ?? ""),
      300,
    );
    const resultUnknown =
      isTimeout ||
      Boolean(error && typeof error === "object" && "resultUnknown" in error && error.resultUnknown) ||
      (usageId !== null && error instanceof TypeError);
    settlementError = isTimeout ? "上游生图请求超时" : sanitizedMessage || "上游请求异常";

    if (usageId !== null) {
      reportServerError({
        route: "/api/proxy/generate",
        method: "POST",
        status: isTimeout ? 504 : 502,
        kind: isTimeout ? "http_5xx" : "network_fail",
        errorName: error instanceof Error ? error.name : "ProxyGenerateError",
        error: new Error(settlementError),
        requestId: traceId,
        actorRole: account.role,
      });
    }
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      error: isTimeout
        ? "生成等待时间过长，暂未收到结果"
        : sanitizedMessage || "生图服务暂时异常，请稍后重试",
      code: resultUnknown ? "RESULT_UNKNOWN" : undefined,
      resultUnknown,
      requestId: traceId,
    };
  } finally {
    if (usageId !== null && billingMeta) {
      try {
        settleProxyUsage({
          usageId,
          modelId: model?.modelId ?? "",
          connectionId: model?.connectionId,
          startedAt,
          billingMeta,
          telemetry,
          success: succeeded,
          errorMessage: settlementError,
        });
      } catch (settleError) {
        console.warn(
          "[proxy-generate] failed to settle usage row",
          traceId,
          settleError instanceof Error ? settleError.message : "unknown",
        );
      }
    }
    if (model) model.apiKey = "";
  }
}

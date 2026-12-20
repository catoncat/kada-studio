import type { InferenceContext } from "@/lib/inference-types";
import { UNSUPPORTED_INPUT_FIDELITY_RE, UNSUPPORTED_QUALITY_RE, buildOpenAiImagesRequest, buildChatCompletionBody, isGeminiImageModel, type GptImageQualityFlags } from "@/lib/direct-requests";
import {
  imageRatio,
  nearestGeminiAspectRatio,
  parseImageSize,
  pickAutoSizeForDimensions,
  pickSizeForTier,
  sizesForRatio,
} from "@/lib/image-output";
import { openDirectSession, type DirectSession, type DirectModel as UpstreamModel } from "@/lib/direct-session";
class RequestInputError extends Error {}
import {
  imageInputToBlob,
  inlineRemoteImageAsDataUrl,
  readDataUrlDimensions,
} from "@/lib/direct-assets";
import {
  formatUpstreamFailureResponse,
  isRetryableNetworkError,
  isRetryableUpstreamStatus,
  sanitizeUpstreamDetail,
  sleepWithAbort,
  UpstreamTimeoutError,
  type UpstreamAttemptResult,
  type UpstreamEndpointKind,
} from "@/lib/upstream-errors";
import {
  compileGenerationMessages,
  extractImageFromCompletion,
  extractImageFromOpenAiImagesResponse,
  extractTextFromChoiceContent,
  extractUpstreamErrorMessage,
  isOpenAiImagesModel,
  shouldRerouteChatErrorToImagesApi,
  type CompileGenerationRequest,
  type CompiledGenerationPayload,
} from "@/lib/prompt-compiler";

class ImageOutputError extends Error {}

// 4K GPT-image generations regularly finish after 180s; keep the browser budget
// below the 390s server lease but long enough for the gateway to finish.
const IMAGE_GENERATION_TIMEOUT_MS = 300_000;

export interface ImageCall {
  account: DirectSession;
  model: UpstreamModel;
  resolvedSource: string;
  resolvedRefs: string[];
  compiled: CompiledGenerationPayload;
  compileInput: CompileGenerationRequest;
  reqSignal: AbortSignal;
  onStatusChange?: (status: string) => void;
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
    throw new RequestInputError("文字改图模式缺少待改底图，请先上传或选择原图");
  }
  return effectiveMode;
}

function validateOutput(resultUrl: string, requestedSize?: string) {
  const { blob, dimensions } = imageInputToBlob(resultUrl);
  if (requestedSize && `${dimensions.width}x${dimensions.height}` !== requestedSize) {
    throw new ImageOutputError(`所选尺寸为 ${requestedSize}，上游实际返回 ${dimensions.width}x${dimensions.height}，未将该图存为成片。`);
  }
  return { blob, mime: blob.type };
}

function resolveOutput(
  input: CompileGenerationRequest,
  model: UpstreamModel,
  referenceImageDataUrl?: string,
) {
  if (input.mode === "region-crop-edit" || input.mode === "shiguang-cutout") {
    return { ratio: input.mode === "shiguang-cutout" ? "2:3" : "auto", size: undefined };
  }
  const ratio = input.ratio || "auto";
  const allowed = model.outputSizes ?? [];
  const tier =
    input.resolution === "1K" || input.resolution === "2K" || input.resolution === "4K"
      ? input.resolution
      : "4K";
  if (!allowed.length) {
    const sourceDims = ratio === "auto" && isGeminiImageModel(model.modelId)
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
    throw new RequestInputError("当前模型没有此输出规格，请重新选择画幅和尺寸");
  }
  const pixels = parseImageSize(size)!;
  const exactRatio = imageRatio(pixels.width, pixels.height);
  if (ratio !== "auto" && ratio !== exactRatio) {
    throw new RequestInputError(`画幅 ${ratio} 与尺寸 ${size} 不匹配，请重新选择`);
  }
  return { ratio: exactRatio, size };
}

async function callOpenAiImagesUpstream(options: ImageCall): Promise<UpstreamAttemptResult> {
  const { account, model, compileInput, reqSignal } = options;
  const { modelId, baseUrl } = model;
  const timeoutMs = IMAGE_GENERATION_TIMEOUT_MS;
  const signal = reqSignal;
  const isGptImageModel = /(?:^|\/)gpt-image-/i.test(modelId);

  try {
    const meter = account.meter;
    {
      let qualityFlags: GptImageQualityFlags = {
        quality: isGptImageModel,
        inputFidelity: isGptImageModel,
      };
      let request = buildOpenAiImagesRequest(options, qualityFlags);
      let upstreamRes = await account.fetch(`${baseUrl}${request.endpoint}`, {
        method: "POST",
        headers: request.headers,
        body: request.body,
        signal,
        redirect: "error",
      }, timeoutMs);
      let { rawText, data } = await readUpstreamResponse(upstreamRes, meter);

      while (
        !upstreamRes.ok &&
        isGptImageModel &&
        (upstreamRes.status === 400 || upstreamRes.status === 422) &&
        (qualityFlags.quality || qualityFlags.inputFidelity)
      ) {
        const dropInputFidelity =
          qualityFlags.inputFidelity && UNSUPPORTED_INPUT_FIDELITY_RE.test(rawText);
        const dropQuality =
          qualityFlags.quality && UNSUPPORTED_QUALITY_RE.test(rawText);
        if (!dropInputFidelity && !dropQuality) break;
        qualityFlags = {
          quality: qualityFlags.quality && !dropQuality,
          inputFidelity: qualityFlags.inputFidelity && !dropInputFidelity,
        };
        request = buildOpenAiImagesRequest(options, qualityFlags);
        upstreamRes = await account.fetch(`${baseUrl}${request.endpoint}`, {
          method: "POST",
          headers: request.headers,
          body: request.body,
          signal,
          redirect: "error",
        }, timeoutMs);
        ({ rawText, data } = await readUpstreamResponse(upstreamRes, meter));
      }

      if (!upstreamRes.ok) return upstreamFailure(upstreamRes, rawText, "images");

      const extracted = extractImageFromOpenAiImagesResponse(data);
      if (!extracted) {
        return {
          ok: false,
          status: 502,
          error: "Images API 未返回有效图像数据",
          rawErrorText: extractUpstreamErrorMessage(rawText, upstreamRes.status),
          endpoint: "images",
          retryable: false,
        };
      }
      const resultUrl = await inlineRemoteImageAsDataUrl(extracted, signal);
      const validated = validateOutput(resultUrl, compileInput.size);
      meter.complete(1);
      return {
        ok: true,
        resultUrl,
        imageBlob: validated.blob,
        imageMime: validated.mime,
        endpoint: "images",
      };
    }
  } catch (error) {
    account.meter.failure(error);
    if (error instanceof Error && error.name === "TimeoutError" && !reqSignal.aborted) throw new UpstreamTimeoutError();
    throw error;
  }
}

async function readUpstreamResponse(
  response: Response,
  meter: { response: (response: Response, data?: unknown) => void },
) {
  meter.response(response);
  const rawText = await response.text();
  let data: unknown;
  try {
    data = JSON.parse(rawText);
  } catch {
    data = null;
  }
  meter.response(response, data);
  return { rawText, data };
}

function upstreamFailure(
  response: Response,
  rawText: string,
  endpoint: UpstreamEndpointKind,
): UpstreamAttemptResult {
  return {
    ok: false,
    status: response.status,
    error: `上游模型请求失败（HTTP ${response.status}）`,
    rawErrorText: extractUpstreamErrorMessage(rawText, response.status),
    endpoint,
    retryable: isRetryableUpstreamStatus(response.status) && response.status !== 504 && response.status !== 524,
  };
}

async function callChatCompletionsUpstream(options: ImageCall): Promise<UpstreamAttemptResult> {
  const { account, model, compiled, compileInput, reqSignal } = options;
  const timeoutMs = IMAGE_GENERATION_TIMEOUT_MS;
  const signal = reqSignal;
  try {
    const meter = account.meter;
    {
      const upstreamRes = await account.fetch(`${model.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${model.apiKey}` },
        signal,
        redirect: "error",
        body: JSON.stringify(buildChatCompletionBody(model.modelId, compiled.messages, compileInput)),
      }, timeoutMs);
      const { rawText, data } = await readUpstreamResponse(upstreamRes, meter);
      if (!upstreamRes.ok) return upstreamFailure(upstreamRes, rawText, "chat");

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
          retryable: false,
        };
      }
      const resultUrl = await inlineRemoteImageAsDataUrl(extracted, signal);
      const validated = validateOutput(resultUrl, compileInput.size);
      meter.complete(1);
      return {
        ok: true,
        resultUrl,
        imageBlob: validated.blob,
        imageMime: validated.mime,
        endpoint: "chat",
      };
    }
  } catch (error) {
    account.meter.failure(error);
    if (error instanceof Error && error.name === "TimeoutError" && !reqSignal.aborted) throw new UpstreamTimeoutError();
    throw error;
  }
}

async function runSingleProtocolAttempt(options: ImageCall): Promise<UpstreamAttemptResult> {
  if (isOpenAiImagesModel(options.model.modelId)) return callOpenAiImagesUpstream(options);
  const chat = await callChatCompletionsUpstream(options);
  if (!chat.ok && !options.reqSignal.aborted && shouldRerouteChatErrorToImagesApi(chat.status, chat.rawErrorText)) {
    return callOpenAiImagesUpstream(options);
  }
  return chat;
}

async function executeWithDualProtocol(options: ImageCall): Promise<UpstreamAttemptResult> {
  const maxAttempts = 3;
  // Retry explicit transient failures; a lost connection or gateway timeout may already have incurred a charge.
  const retryBudgetMs = options.compileInput.mode === "special-layout" ? 160_000 : 135_000;
  let lastAttempt: UpstreamAttemptResult | null = null;

  for (let attemptIndex = 1; attemptIndex <= maxAttempts; attemptIndex++) {
    options.onStatusChange?.(attemptIndex === 1 ? "正在生成" : `重试生成中（${attemptIndex}/${maxAttempts}）`);
    try {
      const result = await runSingleProtocolAttempt(options);
      if (result.ok) {
        return { ...result, attempts: attemptIndex };
      }
      options.account.meter.failure(result.rawErrorText || result.error);
      lastAttempt = { ...result, attempts: attemptIndex };
      const elapsedMs = options.account.elapsedMs();
      const canRetry =
        attemptIndex < maxAttempts &&
        Boolean(result.retryable) &&
        !options.reqSignal.aborted &&
        elapsedMs < retryBudgetMs;
      if (!canRetry) return lastAttempt;
      console.warn(
        "[kada-direct:generate] transient upstream error, retrying once",
        `mode=${options.compileInput.mode || "image"}`,
        `model=${options.model.modelId}`,
        `status=${result.status}`,
        `elapsedMs=${elapsedMs}`,
      );
      options.onStatusChange?.(`网关暂时不可用，准备重试（${attemptIndex + 1}/${maxAttempts}）`);
      await sleepWithAbort(1500 * attemptIndex, options.reqSignal);
    } catch (error) {
      options.account.meter.failure(error);
      const elapsedMs = options.account.elapsedMs();
      const canRetry =
        attemptIndex < maxAttempts &&
        isRetryableNetworkError(error, options.reqSignal) &&
        !(error instanceof TypeError) &&
        !(error && typeof error === "object" && "resultUnknown" in error && error.resultUnknown) &&
        elapsedMs < retryBudgetMs;
      if (!canRetry) throw error;
      console.warn(
        "[kada-direct:generate] transient network error, retrying once",
        `mode=${options.compileInput.mode || "image"}`,
        `model=${options.model.modelId}`,
        `elapsedMs=${elapsedMs}`,
        error instanceof Error ? sanitizeUpstreamDetail(error.message, 120) : "unknown",
      );
      options.onStatusChange?.(`网络暂时中断，准备重试（${attemptIndex + 1}/${maxAttempts}）`);
      await sleepWithAbort(1500 * attemptIndex, options.reqSignal);
    }
  }

  return lastAttempt ?? {
    ok: false,
    status: 502,
    error: "上游模型请求失败",
    rawErrorText: "",
    attempts: maxAttempts,
  };
}

export async function generateDirect(input: CompileGenerationRequest, reqSignal: AbortSignal, onStatusChange?: (status: string) => void, context?: InferenceContext) {
  const account = await openDirectSession(
    "image",
    input.modelId,
    reqSignal,
    { ...context, mode: input.mode },
    onStatusChange,
    { resolution: input.resolution, ratio: input.ratio },
  );
  if (!account) throw new Error("暂无可用生图模型");
  try {
    const model = account.model;
    const resolvedSource = input.sourceDataUrl || "";
    const resolvedRefs = input.referenceDataUrls || [];
    const mode = resolveEffectiveGenerationMode(input.mode, Boolean(resolvedSource), resolvedRefs.length);
    const output = resolveOutput({ ...input, mode }, model, resolvedSource || resolvedRefs[0]);
    const compileInput = { ...input, ...output, mode, modelId: model.modelId };
    const compiled = compileGenerationMessages(compileInput);
    const attempt = await executeWithDualProtocol({ account, model, resolvedSource, resolvedRefs, compiled, compileInput, reqSignal, onStatusChange });
    if (!attempt.ok) {
      const formatted = formatUpstreamFailureResponse({
        upstreamStatus: attempt.status, baseError: attempt.error, rawErrorText: attempt.rawErrorText,
        modelId: model.modelId, mode, endpoint: attempt.endpoint, attempts: attempt.attempts,
      });
      throw Object.assign(new Error(formatted.userMessage), { resultUnknown: attempt.status === 504 || attempt.status === 524 });
    }
    return { ...attempt, model: model.modelId, finalPrompt: compiled.finalPrompt, requestId: account.traceId };
  } catch (error) {
    account.meter.failure(error);
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
      requestId: account.traceId,
      resultUnknown: !reqSignal.aborted && ((error instanceof Error && (error.name === "TypeError" || error instanceof UpstreamTimeoutError)) ||
        Boolean(error && typeof error === "object" && "resultUnknown" in error && error.resultUnknown)),
    });
  } finally {
    await account.finish();
    account.model.apiKey = "";
  }
}

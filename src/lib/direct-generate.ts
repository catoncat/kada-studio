import type { InferenceContext } from "@/lib/inference-types";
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
import { openDirectSession, type DirectSession, type DirectModel as UpstreamModel } from "@/lib/direct-session";
class RequestInputError extends Error {}
import {
  imageInputToBlob,
  inlineRemoteImageAsDataUrl,
  readDataUrlDimensions,
} from "@/lib/direct-assets";
import {
  formatUpstreamFailureResponse,
  isContentPolicyError,
  isDefinitivePoolExhaustedError,
  isModelPoolUnavailableError,
  isRetryableNetworkError,
  isRetryableUpstreamStatus,
  sanitizeUpstreamDetail,
  sleepWithAbort,
  UpstreamTimeoutError,
  type UpstreamAttemptResult,
  type UpstreamEndpointKind,
} from "@/lib/upstream-errors";
import { isAutoImageModelId } from "@/lib/model-routing";
import { optimizePromptForSafety, promptNeedsSafetyOptimization } from "@/lib/prompt-safety";
import {
  compileGenerationMessages,
  extractGeminiNativeImageResult,
  extractImageFromCompletion,
  extractImageFromOpenAiImagesResponse,
  extractTextFromChoiceContent,
  extractUpstreamErrorMessage,
  isOpenAiImagesModel,
  shouldRerouteChatErrorToImagesApi,
  type ChatCompletionMessage,
  type CompileGenerationRequest,
  type CompiledGenerationPayload,
} from "@/lib/prompt-compiler";

class ImageOutputError extends Error {}

// 4K GPT-image generations regularly finish after 180s; keep the browser budget
// below the 390s server lease but long enough for the gateway to finish.
const IMAGE_GENERATION_TIMEOUT_MS = 300_000;
const MAX_AUTO_MODEL_FAILOVERS = 2;

export interface ImageCall {
  account: DirectSession;
  model: UpstreamModel;
  resolvedSource: string;
  resolvedRefs: string[];
  compiled: CompiledGenerationPayload;
  compileInput: CompileGenerationRequest;
  reqSignal: AbortSignal;
  onStatusChange?: (status: string) => void;
  allowAutoFailover?: boolean;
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
  let blob: Blob;
  let dimensions: ReturnType<typeof imageInputToBlob>["dimensions"];
  try {
    ({ blob, dimensions } = imageInputToBlob(resultUrl));
  } catch (error) {
    throw new ImageOutputError(
      error instanceof Error && error.message !== "图片尚未加载完成，请重新选择"
        ? `上游返回的图片无效：${error.message}`
        : "上游返回的图片数据无效，请重试",
    );
  }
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
  let upstreamAccepted = false;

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
      upstreamAccepted = upstreamRes.ok;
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
        upstreamAccepted = upstreamRes.ok;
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
      const validated = validateOutput(
        resultUrl,
        compileInput.mode === "shiguang-cutout" ? undefined : compileInput.size,
      );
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
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") && !reqSignal.aborted) {
      throw new UpstreamTimeoutError();
    }
    if (compileInput.mode === "shiguang-cutout" && upstreamAccepted && error instanceof Error) {
      throw Object.assign(error, { resultUnknown: true });
    }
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
      const validated = validateOutput(
        resultUrl,
        compileInput.mode === "shiguang-cutout" ? undefined : compileInput.size,
      );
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
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") && !reqSignal.aborted) {
      throw new UpstreamTimeoutError();
    }
    throw error;
  }
}

async function callGeminiNativeUpstream(options: ImageCall): Promise<UpstreamAttemptResult> {
  const { account, model, compiled, compileInput, reqSignal } = options;
  const timeoutMs = IMAGE_GENERATION_TIMEOUT_MS;
  const signal = reqSignal;
  const endpoint = geminiGenerateContentEndpoint(model.modelId);
  try {
    const meter = account.meter;
    const upstreamRes = await account.fetch(`${model.baseUrl}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${model.apiKey}` },
      signal,
      redirect: "error",
      body: JSON.stringify(buildGeminiGenerateContentBody(model.modelId, compiled.messages, compileInput)),
    }, timeoutMs);
    const { rawText, data } = await readUpstreamResponse(upstreamRes, meter);
    if (!upstreamRes.ok) return upstreamFailure(upstreamRes, rawText, "gemini");

    const extracted = extractGeminiNativeImageResult(data);
    if (!extracted.image) {
      const reasonDetail = extracted.detail || extractUpstreamErrorMessage(rawText, upstreamRes.status);
      const blocked = isContentPolicyError(extracted.blockReason) || isContentPolicyError(extracted.finishReason) || isContentPolicyError(reasonDetail);
      return {
        ok: false,
        status: blocked ? 422 : 502,
        error: blocked ? "触发上游内容安全审核" : "模型未返回图像数据",
        rawErrorText: reasonDetail,
        endpoint: "gemini",
        retryable: false,
      };
    }
    const resultUrl = await inlineRemoteImageAsDataUrl(extracted.image, signal);
    const validated = validateOutput(
      resultUrl,
      compileInput.mode === "shiguang-cutout" ? undefined : compileInput.size,
    );
    meter.complete(1);
    return {
      ok: true,
      resultUrl,
      imageBlob: validated.blob,
      imageMime: validated.mime,
      endpoint: "gemini",
    };
  } catch (error) {
    account.meter.failure(error);
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") && !reqSignal.aborted) {
      throw new UpstreamTimeoutError();
    }
    throw error;
  }
}

async function runSingleProtocolAttempt(options: ImageCall): Promise<UpstreamAttemptResult> {
  if (isOpenAiImagesModel(options.model.modelId)) return callOpenAiImagesUpstream(options);
  if (isGeminiImageModel(options.model.modelId)) {
    const nativeRes = await callGeminiNativeUpstream(options);
    if (
      !nativeRes.ok &&
      !options.reqSignal.aborted &&
      shouldFallbackGeminiNativeToChat(nativeRes.status, nativeRes.rawErrorText)
    ) {
      return callChatCompletionsUpstream(options);
    }
    return nativeRes;
  }
  const chat = await callChatCompletionsUpstream(options);
  if (!chat.ok && !options.reqSignal.aborted && shouldRerouteChatErrorToImagesApi(chat.status, chat.rawErrorText)) {
    return callOpenAiImagesUpstream(options);
  }
  return chat;
}

function replaceCompiledPromptText(
  compiled: CompiledGenerationPayload,
  nextFinalPrompt: string,
): CompiledGenerationPayload {
  const nextMessages: ChatCompletionMessage[] = compiled.messages.map((msg) => {
    if (msg.role !== "user") return msg;
    if (typeof msg.content === "string") return { ...msg, content: nextFinalPrompt };
    return {
      ...msg,
      content: msg.content.map((part) =>
        part.type === "text" ? { type: "text", text: nextFinalPrompt } : part,
      ),
    };
  });
  return { ...compiled, finalPrompt: nextFinalPrompt, messages: nextMessages };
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
      const failureDetail = result.rawErrorText || result.error;
      const poolExhausted =
        isDefinitivePoolExhaustedError(result.status, failureDetail) ||
        (Boolean(options.allowAutoFailover) && isModelPoolUnavailableError(result.status, failureDetail));
      const canRetry =
        !poolExhausted &&
        attemptIndex < maxAttempts &&
        Boolean(result.retryable) &&
        (options.compileInput.mode !== "shiguang-cutout" || result.status === 429) &&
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

export async function generateDirect(
  input: CompileGenerationRequest,
  reqSignal: AbortSignal,
  onStatusChange?: (status: string) => void,
  context?: InferenceContext,
  onModelResolved?: (modelId: string, meta?: { switchedFrom?: string }) => void,
) {
  const allowAutoFailover = isAutoImageModelId(input.modelId);
  const triedModelIds: string[] = [];
  let failedModel: { modelId: string; upstreamStatus?: number; error?: string } | undefined;
  let lastFailureError: Error | null = null;

  for (let failoverIndex = 0; failoverIndex <= (allowAutoFailover ? MAX_AUTO_MODEL_FAILOVERS : 0); failoverIndex++) {
    let account: DirectSession | null;
    try {
      account = await openDirectSession(
        "image",
        input.modelId,
        reqSignal,
        { ...context, mode: input.mode },
        onStatusChange,
        {
          resolution: input.resolution,
          ratio: input.ratio,
          mode: input.mode,
          excludeModelIds: triedModelIds.length ? triedModelIds : undefined,
          failedModel,
        },
      );
    } catch (error) {
      if (
        triedModelIds.length > 0 &&
        lastFailureError &&
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "NO_FALLBACK_MODEL"
      ) {
        throw lastFailureError;
      }
      throw error;
    }
    if (!account) {
      if (lastFailureError) throw lastFailureError;
      throw new Error("暂无可用生图模型");
    }
    let sessionFinished = false;
    const finishSession = async () => {
      if (sessionFinished) return;
      sessionFinished = true;
      await account.finish();
      account.model.apiKey = "";
    };
    try {
      const model = account.model;
      onModelResolved?.(
        model.modelId,
        triedModelIds.length > 0 ? { switchedFrom: triedModelIds[triedModelIds.length - 1] } : undefined,
      );
      const resolvedSource = input.sourceDataUrl || "";
      const resolvedRefs = input.referenceDataUrls || [];
      const mode = resolveEffectiveGenerationMode(input.mode, Boolean(resolvedSource), resolvedRefs.length);
      const output = resolveOutput({ ...input, mode }, model, resolvedSource || resolvedRefs[0]);
      let effectivePrompt = input.prompt;
      if (effectivePrompt?.trim() && promptNeedsSafetyOptimization(effectivePrompt, model.modelId)) {
        onStatusChange?.("正在优化提示词防审核误判");
        const optimized = await optimizePromptForSafety({
          prompt: effectivePrompt,
          modelId: model.modelId,
          mode,
          strength: "standard",
          signal: reqSignal,
        });
        if (optimized.changed) {
          effectivePrompt = optimized.prompt;
        }
      }
      let compileInput: CompileGenerationRequest = {
        ...input,
        ...output,
        prompt: effectivePrompt,
        mode,
        modelId: model.modelId,
      };
      let compiled = compileGenerationMessages(compileInput);
      const canAttemptFailover = allowAutoFailover && failoverIndex < MAX_AUTO_MODEL_FAILOVERS;
      let attempt = await executeWithDualProtocol({
        account,
        model,
        resolvedSource,
        resolvedRefs,
        compiled,
        compileInput,
        reqSignal,
        onStatusChange,
        allowAutoFailover: canAttemptFailover,
      });

      // Single automatic strict safety-rewrite retry when upstream rejects for content/image safety.
      if (
        !attempt.ok &&
        !reqSignal.aborted &&
        (mode !== "shiguang-cutout" || attempt.status < 500) &&
        isContentPolicyError(attempt.rawErrorText || attempt.error, attempt.status)
      ) {
        const hasCustomPrompt = Boolean(compileInput.prompt?.trim());
        const rewriteSource = hasCustomPrompt ? compileInput.prompt! : compiled.finalPrompt;
        const optimized = await optimizePromptForSafety({
          prompt: rewriteSource,
          modelId: model.modelId,
          mode,
          strength: "strict",
          safetyBlockReason: sanitizeUpstreamDetail(attempt.rawErrorText || attempt.error, 120),
          signal: reqSignal,
        });
        if (optimized.changed && !reqSignal.aborted) {
          onStatusChange?.("触发安全审核，正在优化提示词并重试");
          if (hasCustomPrompt) {
            compileInput = { ...compileInput, prompt: optimized.prompt };
            compiled = compileGenerationMessages(compileInput);
          } else {
            compiled = replaceCompiledPromptText(compiled, optimized.prompt);
          }
          const retryResult = await runSingleProtocolAttempt({
            account,
            model,
            resolvedSource,
            resolvedRefs,
            compiled,
            compileInput,
            reqSignal,
            onStatusChange,
          });
          attempt = { ...retryResult, attempts: (attempt.attempts ?? 1) + 1 };
        }
      }

      if (!attempt.ok) {
        const failureDetail = attempt.rawErrorText || attempt.error;
        const formatted = formatUpstreamFailureResponse({
          upstreamStatus: attempt.status, baseError: attempt.error, rawErrorText: attempt.rawErrorText,
          modelId: model.modelId, mode, endpoint: attempt.endpoint, attempts: attempt.attempts,
        });
        const resultUnknown =
          attempt.status === 504 ||
          attempt.status === 524 ||
          (mode === "shiguang-cutout" && attempt.status >= 500);
        const shouldFailover =
          canAttemptFailover &&
          !reqSignal.aborted &&
          !resultUnknown &&
          isModelPoolUnavailableError(attempt.status, failureDetail);
        if (shouldFailover) {
          lastFailureError = Object.assign(new Error(formatted.userMessage), {
            requestId: account.traceId,
            resultUnknown: false,
          });
          triedModelIds.push(model.modelId);
          failedModel = {
            modelId: model.modelId,
            upstreamStatus: attempt.status,
            error: failureDetail,
          };
          await finishSession();
          onStatusChange?.("当前模型通道不可用，自动切换备用模型重试");
          continue;
        }
        const safetyHint =
          isGeminiImageModel(model.modelId) && isContentPolicyError(failureDetail, attempt.status)
            ? "（Gemini 对儿童/人像场景审核较严，已自动优化重试一次仍被拦截；可精简描述或切至 GPT Image 2.6 再试）"
            : "";
        const poolHint =
          !allowAutoFailover && isModelPoolUnavailableError(attempt.status, failureDetail)
            ? "（当前所选模型上游通道暂时无可用资源，可在偏好设置切为「自动匹配」或其他可用模型后重试）"
            : "";
        throw Object.assign(new Error(`${formatted.userMessage}${safetyHint}${poolHint}`), {
          resultUnknown,
        });
      }
      return { ...attempt, model: model.modelId, finalPrompt: compiled.finalPrompt, requestId: account.traceId };
    } catch (error) {
      account.meter.failure(error);
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
        requestId: account.traceId,
        resolvedModelId: account.model.modelId,
        resultUnknown: !reqSignal.aborted && ((error instanceof Error && (error.name === "TypeError" || error instanceof UpstreamTimeoutError)) ||
          Boolean(error && typeof error === "object" && "resultUnknown" in error && error.resultUnknown)),
      });
    } finally {
      await finishSession();
    }
  }
  throw lastFailureError ?? new Error("暂无可用生图模型");
}

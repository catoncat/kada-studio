import { imageSize } from "image-size";
import {
  isCreativeFaceLockEnabled,
  promptExplicitlyRequestsColorShift,
} from "@/lib/creative-guardrails";
import {
  imageRatio,
  nearestGeminiAspectRatio,
  parseImageSize,
  pickAutoSizeForDimensions,
  pickSizeForTier,
  resolutionTierForSize,
  sizesForRatio,
} from "@/lib/image-output";
import { NextRequest, NextResponse } from "next/server";
import { getAccount, type Account } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import { withUsage } from "@/lib/server/model-usage";
import { findModel, type UpstreamModel } from "@/lib/server/models";
import {
  createCombinedSignal,
  imageInputToBlob,
  inlineRemoteImageAsDataUrl,
  InvalidStaticAssetError,
  readDataUrlDimensions,
  resolveStaticAssetToDataUrl,
} from "@/lib/server/generate-assets";
import {
  formatUpstreamFailureResponse,
  isRetryableNetworkError,
  isRetryableUpstreamStatus,
  sanitizeUpstreamDetail,
  sleepWithAbort,
  UpstreamTimeoutError,
  type UpstreamAttemptResult,
  type UpstreamEndpointKind,
} from "@/lib/server/generate-upstream";
import {
  buildOpenAiImagesEditPrompt,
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

interface ImageCall {
  account: Account;
  model: UpstreamModel;
  resolvedSource: string;
  resolvedRefs: string[];
  compiled: CompiledGenerationPayload;
  compileInput: CompileGenerationRequest;
  reqSignal: AbortSignal;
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

function validateOutput(resultUrl: string, requestedSize?: string): { buffer: Buffer; mime: string } {
  const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/.exec(resultUrl);
  if (!match) throw new ImageOutputError("上游没有返回可读取的图片");
  const rawMime = match[1].toLowerCase();
  const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  const buffer = Buffer.from(match[2], "base64");
  let dimensions: ReturnType<typeof imageSize>;
  try {
    dimensions = imageSize(buffer);
  } catch {
    throw new ImageOutputError("无法读取上游图片的像素尺寸");
  }
  if (requestedSize && `${dimensions.width}x${dimensions.height}` !== requestedSize) {
    throw new ImageOutputError(`所选尺寸为 ${requestedSize}，上游实际返回 ${dimensions.width}x${dimensions.height}，未将该图存为成片。`);
  }
  return { buffer, mime };
}

function encodeSafeHeaderValue(value: string, maxEncodedBytes = 4096): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const encoded = encodeURIComponent(trimmed);
  if (encoded.length <= maxEncodedBytes) return encoded;
  let cut = Math.min(trimmed.length, Math.floor(maxEncodedBytes / 3));
  let result = encodeURIComponent(trimmed.slice(0, cut));
  while (result.length > maxEncodedBytes && cut > 0) {
    cut = Math.max(0, cut - 64);
    result = encodeURIComponent(trimmed.slice(0, cut));
  }
  return result;
}

function resolveOutput(
  input: CompileGenerationRequest,
  model: UpstreamModel,
  referenceImageDataUrl?: string,
) {
  if (input.mode === "region-crop-edit") {
    return { ratio: "auto", size: undefined };
  }
  const ratio = input.ratio || "auto";
  const allowed = model.outputSizes ?? [];
  const tier =
    input.resolution === "1K" || input.resolution === "2K" || input.resolution === "4K"
      ? input.resolution
      : "4K";
  if (!input.size && !allowed.length) {
    const sourceDims = ratio === "auto" && isGeminiImageModel(model.modelId)
      ? readDataUrlDimensions(referenceImageDataUrl)
      : undefined;
    return {
      ratio: sourceDims ? nearestGeminiAspectRatio(sourceDims.width, sourceDims.height) : ratio,
      size: undefined,
    };
  }
  if (!input.size && ratio === "auto") {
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
  const specific = parseImageSize(input.size);
  const size = specific?.size ?? (!input.size ? pickSizeForTier(sizesForRatio(allowed, ratio), tier) : undefined);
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

const UNSUPPORTED_INPUT_FIDELITY_RE =
  /input_fidelity.*(?:unknown|unrecognized|unsupported|not\s+supported|invalid|unexpected|extra\s+inputs)|(?:unknown|unrecognized|unsupported|invalid|unexpected)\s+(?:parameter|field|argument)[^.\n]*input_fidelity/i;
const UNSUPPORTED_QUALITY_RE =
  /quality.*(?:unknown|unrecognized|unsupported|not\s+supported|invalid|unexpected|extra\s+inputs)|(?:unknown|unrecognized|unsupported|invalid|unexpected)\s+(?:parameter|field|argument)[^.\n]*quality/i;

interface GptImageQualityFlags {
  quality: boolean;
  inputFidelity: boolean;
}

function resolveGptImageQuality(compileInput: CompileGenerationRequest): "high" | "medium" {
  const faceLockEnabled = isCreativeFaceLockEnabled(
    compileInput.creativeGuardrails,
    compileInput.keepFaceFidelity,
  );
  if (
    compileInput.mode === "text-edit" ||
    (Boolean(compileInput.sourceDataUrl) && faceLockEnabled)
  ) {
    return "high";
  }
  const tier = resolutionTierForSize(compileInput.size) ?? compileInput.resolution;
  return tier === "1K" ? "medium" : "high";
}

function buildOpenAiImagesRequest(
  options: ImageCall,
  qualityFlags: GptImageQualityFlags,
): { endpoint: string; headers: Record<string, string>; body: FormData | string } {
  const { model, resolvedSource, resolvedRefs, compiled, compileInput } = options;
  const { modelId, apiKey } = model;
  const inputs = [resolvedSource, ...resolvedRefs].filter(Boolean);
  const isGptImageModel = /(?:^|\/)gpt-image-/i.test(modelId);
  const requestedQuality = resolveGptImageQuality(compileInput);
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` };

  if (inputs.length > 0) {
    const fd = new FormData();
    fd.append("model", modelId);
    fd.append("n", "1");
    if (compileInput.mode === "region-crop-edit") {
      fd.set("background", "opaque");
      fd.set("output_format", "png");
    }
    if (compileInput.size) fd.append("size", compileInput.size);
    if (isGptImageModel) {
      fd.set("output_format", "png");
      if (qualityFlags.quality) {
        fd.set("quality", requestedQuality);
      }
      if (qualityFlags.inputFidelity) {
        fd.set("input_fidelity", "high");
      }
    }
    const hasExplicitGuardrails = Array.isArray(compileInput.creativeGuardrails);
    const faceLockEnabled = isCreativeFaceLockEnabled(
      compileInput.creativeGuardrails,
      compileInput.keepFaceFidelity,
    );
    const lockColor =
      !promptExplicitlyRequestsColorShift(compileInput.prompt) &&
      (hasExplicitGuardrails
        ? compileInput.creativeGuardrails!.includes("lock-color")
        : compileInput.mode === "text-edit");
    fd.append("prompt", buildOpenAiImagesEditPrompt({
      finalPrompt: compiled.finalPrompt,
      hasSource: Boolean(resolvedSource),
      refCount: resolvedRefs.length,
      mode: compileInput.mode,
      isLocalEdit: compileInput.isLocalEdit,
      keepFaceFidelity: faceLockEnabled,
      lockColor,
    }));
    // OpenAI-compatible gateways distinguish single-image and multi-image fields.
    const fieldName = inputs.length === 1 ? "image" : "image[]";
    for (let idx = 0; idx < inputs.length; idx++) {
      const { blob, ext } = imageInputToBlob(inputs[idx]);
      fd.append(fieldName, blob, `input_${idx}.${ext}`);
    }
    return { endpoint: "/images/edits", headers, body: fd };
  }

  headers["Content-Type"] = "application/json";
  const body = JSON.stringify({
    model: modelId,
    prompt: compiled.finalPrompt,
    size: compileInput.size,
    ...(isGptImageModel
      ? {
          output_format: "png",
          ...(qualityFlags.quality ? { quality: requestedQuality } : {}),
        }
      : {}),
    n: 1,
  });
  return { endpoint: "/images/generations", headers, body };
}

async function callOpenAiImagesUpstream(options: ImageCall): Promise<UpstreamAttemptResult> {
  const { account, model, compileInput, reqSignal } = options;
  const { modelId, baseUrl } = model;
  const timeoutMs = compileInput.mode === "special-layout" ? 300_000 : 180_000;
  const { signal, cleanup, didTimeout } = createCombinedSignal(reqSignal, timeoutMs);
  const isGptImageModel = /(?:^|\/)gpt-image-/i.test(modelId);

  try {
    return await withUsage<UpstreamAttemptResult>(account, model, async (meter) => {
      let qualityFlags: GptImageQualityFlags = {
        quality: isGptImageModel,
        inputFidelity: isGptImageModel,
      };
      let request = buildOpenAiImagesRequest(options, qualityFlags);
      let upstreamRes = await fetch(`${baseUrl}${request.endpoint}`, {
        method: "POST",
        headers: request.headers,
        body: request.body,
        signal,
        redirect: "error",
      });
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
        upstreamRes = await fetch(`${baseUrl}${request.endpoint}`, {
          method: "POST",
          headers: request.headers,
          body: request.body,
          signal,
          redirect: "error",
        });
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
        imageBuffer: validated.buffer,
        imageMime: validated.mime,
        endpoint: "images",
      };
    });
  } catch (error) {
    if (didTimeout() && !reqSignal.aborted) {
      throw new UpstreamTimeoutError();
    }
    throw error;
  } finally {
    cleanup();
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
    retryable: isRetryableUpstreamStatus(response.status),
  };
}

function isGeminiImageModel(modelId: string): boolean {
  return /gemini|nano-?banana|imagen/i.test(modelId);
}

function resolveGeminiImageSize(modelId: string, resolution?: string): "1K" | "2K" | "4K" {
  const rawResolution = (resolution || "").toUpperCase();
  if (rawResolution === "1K" || rawResolution === "2K" || rawResolution === "4K") {
    return rawResolution;
  }
  const prefers4k = /nano-?banana-?2\.?1|gemini-3|nano-?banana-?pro/i.test(modelId);
  return prefers4k ? "4K" : "1K";
}

function buildChatCompletionBody(
  modelId: string,
  messages: unknown,
  compileInput: ImageCall["compileInput"],
): Record<string, unknown> {
  const body: Record<string, unknown> = { model: modelId, messages };
  if (!isGeminiImageModel(modelId)) return body;
  const imageSize = resolveGeminiImageSize(modelId, compileInput.resolution);
  const imageConfig: Record<string, string> = { image_size: imageSize };
  const ratio = (compileInput.ratio || "").trim();
  if (ratio && ratio !== "auto") imageConfig.aspect_ratio = ratio;
  body.extra_body = { google: { image_config: imageConfig } };
  return body;
}

async function callChatCompletionsUpstream(options: ImageCall): Promise<UpstreamAttemptResult> {
  const { account, model, compiled, compileInput, reqSignal } = options;
  const timeoutMs = compileInput.mode === "special-layout" ? 300_000 : 180_000;
  const { signal, cleanup, didTimeout } = createCombinedSignal(reqSignal, timeoutMs);
  try {
    return await withUsage<UpstreamAttemptResult>(account, model, async (meter) => {
      const upstreamRes = await fetch(`${model.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${model.apiKey}` },
        signal,
        redirect: "error",
        body: JSON.stringify(buildChatCompletionBody(model.modelId, compiled.messages, compileInput)),
      });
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
        imageBuffer: validated.buffer,
        imageMime: validated.mime,
        endpoint: "chat",
      };
    });
  } catch (error) {
    if (didTimeout() && !reqSignal.aborted) {
      throw new UpstreamTimeoutError();
    }
    throw error;
  } finally {
    cleanup();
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
  const maxAttempts = 2;
  // Cloudflare HTTP 524 fires after ~100s; keep retry budget above that window so a single 524/504 gets retried.
  const retryBudgetMs = options.compileInput.mode === "special-layout" ? 160_000 : 135_000;
  const startedAt = Date.now();
  let lastAttempt: UpstreamAttemptResult | null = null;

  for (let attemptIndex = 1; attemptIndex <= maxAttempts; attemptIndex++) {
    try {
      const result = await runSingleProtocolAttempt(options);
      if (result.ok) {
        return { ...result, attempts: attemptIndex };
      }
      lastAttempt = { ...result, attempts: attemptIndex };
      const elapsedMs = Date.now() - startedAt;
      const canRetry =
        attemptIndex < maxAttempts &&
        Boolean(result.retryable) &&
        !options.reqSignal.aborted &&
        elapsedMs < retryBudgetMs;
      if (!canRetry) return lastAttempt;
      console.warn(
        "[kada-proxy:generate] transient upstream error, retrying once",
        `mode=${options.compileInput.mode || "image"}`,
        `model=${options.model.modelId}`,
        `status=${result.status}`,
        `elapsedMs=${elapsedMs}`,
      );
      await sleepWithAbort(1500, options.reqSignal);
    } catch (error) {
      const elapsedMs = Date.now() - startedAt;
      const canRetry =
        attemptIndex < maxAttempts &&
        isRetryableNetworkError(error, options.reqSignal) &&
        elapsedMs < retryBudgetMs;
      if (!canRetry) throw error;
      console.warn(
        "[kada-proxy:generate] transient network error, retrying once",
        `mode=${options.compileInput.mode || "image"}`,
        `model=${options.model.modelId}`,
        `elapsedMs=${elapsedMs}`,
        error instanceof Error ? sanitizeUpstreamDetail(error.message, 120) : "unknown",
      );
      await sleepWithAbort(1500, options.reqSignal);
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

export async function POST(req: NextRequest) {
  let accountRole: string | undefined;
  let compiledFinalPrompt = "";
  try {
    const account = await getAccount();
    if (!account) return apiError("请先登录", 401);
    accountRole = account.role;

    const input = await jsonObject(req) as unknown as CompileGenerationRequest;
    const requestedModel = typeof input.modelId === "string" ? input.modelId.trim() : "";
    const model = findModel("image", requestedModel);
    if (!model) {
      return apiError(requestedModel ? "该生图模型不可用，请重新选择" : "暂无可用生图模型，请联系管理员", 400);
    }

    const resolvedSource = await resolveStaticAssetToDataUrl(input.sourceDataUrl);
    const rawRefs = Array.isArray(input.referenceDataUrls) && input.referenceDataUrls.length > 0
      ? input.referenceDataUrls
      : input.referenceDataUrl ? [input.referenceDataUrl] : [];
    const resolvedRefs: string[] = [];
    for (const ref of rawRefs.slice(0, 6)) {
      const resolved = await resolveStaticAssetToDataUrl(ref);
      if (resolved) resolvedRefs.push(resolved);
    }
    const effectiveMode = resolveEffectiveGenerationMode(
      input.mode,
      Boolean(resolvedSource),
      resolvedRefs.length,
    );
    const normalizedInput: CompileGenerationRequest = {
      ...input,
      mode: effectiveMode,
    };
    const output = resolveOutput(normalizedInput, model, resolvedSource || resolvedRefs[0]);
    req.signal.throwIfAborted();
    const compileInput = {
      ...normalizedInput,
      ...output,
      modelId: model.modelId,
      sourceDataUrl: resolvedSource || undefined,
      referenceDataUrl: undefined,
      referenceDataUrls: resolvedRefs,
    };
    const compiled = compileGenerationMessages(compileInput);
    compiledFinalPrompt = compiled.finalPrompt;
    const attempt = await executeWithDualProtocol({
      account, model, resolvedSource, resolvedRefs, compiled, compileInput, reqSignal: req.signal,
    });
    if (!attempt.ok) {
      const requestId = createRequestId();
      const formatted = formatUpstreamFailureResponse({
        upstreamStatus: attempt.status,
        baseError: attempt.error,
        rawErrorText: attempt.rawErrorText,
        mode: compileInput.mode,
        modelId: model.modelId,
        endpoint: attempt.endpoint,
        attempts: attempt.attempts,
      });
      console.error("[kada-proxy:generate] upstream failed", requestId, formatted.telemetryMessage);
      reportServerError({
        route: "/api/proxy/generate",
        method: "POST",
        status: formatted.httpStatus,
        error: new Error(formatted.telemetryMessage),
        errorName: "UpstreamGenerateError",
        requestId,
        actorRole: account.role,
      });
      return apiError(formatted.userMessage, formatted.httpStatus, requestId, {
        finalPrompt: compiled.finalPrompt,
      });
    }

    const acceptsBinaryImage = (req.headers.get("accept") || "").toLowerCase().includes("image/*");
    if (acceptsBinaryImage && attempt.imageBuffer && attempt.imageMime) {
      const headers = new Headers({
        "Content-Type": attempt.imageMime,
        "Content-Length": String(attempt.imageBuffer.byteLength),
        "Cache-Control": "no-store",
        "X-Kada-Image-Bytes": String(attempt.imageBuffer.byteLength),
        "X-Kada-Model": encodeSafeHeaderValue(model.modelId, 512),
      });
      const encodedPrompt = encodeSafeHeaderValue(compiled.finalPrompt, 4096);
      if (encodedPrompt) {
        headers.set("X-Kada-Final-Prompt", encodedPrompt);
      }
      return new NextResponse(new Uint8Array(attempt.imageBuffer), {
        status: 200,
        headers,
      });
    }

    return NextResponse.json(
      {
        success: true,
        resultUrl: attempt.resultUrl,
        model: model.modelId,
        finalPrompt: compiled.finalPrompt,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (req.signal.aborted) {
      return NextResponse.json({ success: false, code: "ABORTED", error: "生图请求已取消" }, { status: 499 });
    }
    if (error instanceof InvalidStaticAssetError || error instanceof RequestInputError) {
      return apiError(error.message, 400);
    }
    if (error instanceof UpstreamTimeoutError) {
      const requestId = createRequestId();
      console.error("[kada-proxy:generate] upstream timeout", requestId, error.message);
      reportServerError({
        route: "/api/proxy/generate",
        method: "POST",
        status: 504,
        error,
        requestId,
        actorRole: accountRole,
      });
      return apiError("上游生图超时，请稍后重试或适当降低输出清晰度", 504, requestId, {
        ...(compiledFinalPrompt ? { finalPrompt: compiledFinalPrompt } : {}),
      });
    }
    if (error instanceof ImageOutputError) {
      const requestId = createRequestId();
      reportServerError({
        route: "/api/proxy/generate",
        method: "POST",
        status: 502,
        error,
        requestId,
        actorRole: accountRole,
      });
      return apiError(error.message, 502, requestId, {
        ...(compiledFinalPrompt ? { finalPrompt: compiledFinalPrompt } : {}),
      });
    }
    const requestId = createRequestId();
    const detail = error instanceof Error ? sanitizeUpstreamDetail(error.message, 200) : "unknown";
    console.error("[kada-proxy:generate] request failed", requestId, detail);
    reportServerError({
      route: "/api/proxy/generate",
      method: "POST",
      status: 502,
      error,
      requestId,
      actorRole: accountRole,
    });
    return apiError("生图请求失败，请检查模型配置或稍后重试", 502, requestId, {
      ...(compiledFinalPrompt ? { finalPrompt: compiledFinalPrompt } : {}),
    });
  }
}

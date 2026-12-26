import type { InferenceContext } from "@/lib/inference-types";
import { combineAbortSignals, throwIfSignalAborted } from "@/lib/abort-signal";
import { type KadaSettings, type ManagedModelOption } from "@/types/kada";
import { sessionFetch } from "@/lib/authenticated-fetch";
import {
  extractBlobRefId,
  getManagedBlobEntry,
  getManagedObjectUrlById,
  isBlobRef,
  promoteImageUrlToObjectUrl,
  registerManagedBlob,
  releaseCanvas,
} from "@/lib/image-memory";
import {
  buildAgentLocalFallback,
  compileAgentMessages,
  extractTextFromChoiceContent,
  parseAgentJsonResponse,
  type CompileAgentRequest,
  type CompileGenerationRequest,
} from "@/lib/prompt-compiler";
import { isAbortLikeError } from "@/lib/service-recovery";
import { generateDirect } from "@/lib/direct-generate";
import {
  detectImageMimeFromBytes,
  normalizeBase64ImageDataUrl,
  readDataUrlOrientation,
} from "@/lib/direct-assets";
import { openDirectSession, ProxyRequiredError } from "@/lib/direct-session";
import { downscaleDataUrlForModelInput } from "@/lib/image-input-prep";
import { sleepWithAbort } from "@/lib/upstream-errors";

export interface KadaGenerateParams extends CompileGenerationRequest {
  signal?: AbortSignal;
  onStatusChange?: (status: string | undefined) => void;
  onModelResolved?: (modelId: string, meta?: { switchedFrom?: string }) => void;
  telemetry?: InferenceContext;
}

export interface KadaGenerateResult {
  success: boolean;
  resultUrl: string;
  model: string;
  finalPrompt: string;
  routeUsed: "direct" | "proxy";
  elapsedMs: number;
  requestId?: string;
  code?: string;
  error?: string;
}

export interface KadaAgentParams extends CompileAgentRequest {
  signal?: AbortSignal;
}

export interface KadaAgentResult {
  success: boolean;
  response: string;
  optimizedPrompt: string;
  model: string;
  routeUsed: "direct" | "local-fallback";
  usedFallback: boolean;
  elapsedMs: number;
  error?: string;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return isAbortLikeError(err, signal);
}

function isBrowserLocalAssetUrl(url: string): boolean {
  if (
    url.startsWith("/") ||
    url.startsWith("./") ||
    url.startsWith("../") ||
    url.startsWith("blob:")
  ) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("图片读取为 Base64 失败"));
    reader.readAsDataURL(blob);
  });
}

/**
 * 将相对路径（如 `/preset-assets/...`、`/test-samples/...`）、`blob:` 或本机 `localhost` URL
 * 在浏览器端通过 `fetch` + `FileReader` 转为压缩合格的 Base64 DataURL，确保上游网关可直接读取。
 */
async function bakeExifOrientationToDataUrl(
  dataUrl: string,
  signal?: AbortSignal
): Promise<string> {
  if (!dataUrl.startsWith("data:image/")) return dataUrl;
  let orientation = 1;
  try {
    orientation = readDataUrlOrientation(dataUrl);
  } catch {
    return dataUrl;
  }
  if (!orientation || orientation === 1) return dataUrl;
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return dataUrl;
  }
  throwIfSignalAborted(signal);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("图片方向校正失败"));
    el.src = dataUrl;
  });
  throwIfSignalAborted(signal);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) return dataUrl;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    releaseCanvas(canvas);
    return dataUrl;
  }
  try {
    const isPng = dataUrl.startsWith("data:image/png");
    if (!isPng) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    const baked = canvas.toDataURL(isPng ? "image/png" : "image/jpeg", 0.98);
    return baked && baked !== "data:," ? baked : dataUrl;
  } finally {
    releaseCanvas(canvas);
  }
}

async function transcodeImageUrlToDataUrl(
  src: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return null;
  }
  throwIfSignalAborted(signal);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      if (!src.startsWith("data:") && !src.startsWith("blob:")) {
        el.crossOrigin = "anonymous";
      }
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = src;
    });
    throwIfSignalAborted(signal);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      releaseCanvas(canvas);
      return null;
    }
    try {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, h);
      const out = canvas.toDataURL("image/png");
      return out && out !== "data:," ? out : null;
    } finally {
      releaseCanvas(canvas);
    }
  } catch {
    return null;
  }
}

async function blobToCanonicalImageDataUrl(
  blob: Blob,
  signal?: AbortSignal,
): Promise<string> {
  if (blob.size <= 0) {
    throw new Error("图片数据为空，请重新选择照片");
  }
  const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  const sniffed = detectImageMimeFromBytes(head);
  if (sniffed) {
    const typedBlob = blob.type === sniffed ? blob : blob.slice(0, blob.size, sniffed);
    const raw = await blobToDataUrl(typedBlob);
    return normalizeBase64ImageDataUrl(raw) ?? raw;
  }
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const tempUrl = URL.createObjectURL(blob);
    try {
      const transcoded = await transcodeImageUrlToDataUrl(tempUrl, signal);
      if (transcoded) return transcoded;
    } finally {
      try {
        URL.revokeObjectURL(tempUrl);
      } catch {
        // ignore
      }
    }
  }
  const raw = await blobToDataUrl(blob);
  const normalized = normalizeBase64ImageDataUrl(raw);
  if (normalized) return normalized;
  throw new Error("无法识别该图片格式，请更换标准 JPG、PNG 或 WebP 照片");
}

const STANDARD_IMAGE_DATA_URL_RE = /^data:image\/(?:jpeg|png|webp|gif);base64,/i;

export async function ensurePortableImageDataUrl(
  urlOrData?: string,
  options?: {
    maxSide?: number;
    maxBytes?: number;
    quality?: number;
    preserveAlpha?: boolean;
    signal?: AbortSignal;
  }
): Promise<string> {
  const trimmed = (urlOrData || "").trim();
  if (!trimmed) return "";

  if (typeof window === "undefined") {
    return trimmed;
  }

  let source = trimmed;
  if (isBlobRef(source)) {
    source = getManagedObjectUrlById(extractBlobRefId(source)) || "";
    if (!source) {
      throw new Error("图片缓存已失效，请重新选择照片");
    }
  }

  let portable = source;
  if (/^data:/i.test(source)) {
    const normalized = normalizeBase64ImageDataUrl(source);
    if (normalized && STANDARD_IMAGE_DATA_URL_RE.test(normalized)) {
      portable = normalized;
    } else {
      portable = (await transcodeImageUrlToDataUrl(source, options?.signal)) ?? normalized ?? source;
    }
  } else {
    const managed = getManagedBlobEntry(source);
    if (managed) {
      portable = await blobToCanonicalImageDataUrl(managed.blob, options?.signal);
    } else if (isBrowserLocalAssetUrl(source) || /^https?:\/\//.test(source)) {
      const res = await fetch(source, { signal: options?.signal });
      if (!res.ok) {
        throw new Error(`加载本地图片资源失败 (${res.status}): ${source}`);
      }
      const blob = await res.blob();
      portable = await blobToCanonicalImageDataUrl(blob, options?.signal);
    } else {
      return source;
    }
  }

  if (options?.maxSide || options?.maxBytes) {
    return downscaleDataUrlForModelInput(portable, options);
  }
  return bakeExifOrientationToDataUrl(portable, options?.signal);
}

const MAX_FLIPPED_URL_CACHE = 64;
const flippedHorizontalUrlCache = new Map<string, Promise<string>>();

/**
 * 在浏览器端通过离屏 Canvas 对图片执行像素级水平镜像翻转，返回可直接提交给生图接口的 DataURL。
 */
export async function flipImageHorizontalDataUrl(
  urlOrData?: string,
  options?: {
    maxSide?: number;
    maxBytes?: number;
    quality?: number;
    signal?: AbortSignal;
  }
): Promise<string> {
  const trimmed = (urlOrData || "").trim();
  if (!trimmed) return "";

  if (typeof document === "undefined" || typeof Image === "undefined") {
    return trimmed;
  }

  throwIfSignalAborted(options?.signal);
  const portableDataUrl = await ensurePortableImageDataUrl(trimmed, {
    signal: options?.signal,
  });
  throwIfSignalAborted(options?.signal);

  if (!portableDataUrl) return "";

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("参考图加载失败，无法执行水平翻转"));
    el.src = portableDataUrl;
  });

  throwIfSignalAborted(options?.signal);

  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) {
    throw new Error("参考图尺寸异常，无法执行水平翻转");
  }

  const targetW = nw;
  const targetH = nh;

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    releaseCanvas(canvas);
    throw new Error("浏览器画布不可用，无法执行参考图水平翻转");
  }

  try {
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.save();
    ctx.translate(targetW, 0);
    ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, targetW, targetH);
    ctx.restore();

    const flipped = canvas.toDataURL("image/png");

    if (!flipped || flipped === "data:,") {
      throw new Error("参考图水平翻转导出失败");
    }
    return flipped;
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * 水平翻转参考图并缓存为轻量托管 ObjectURL（供批量生图与配方记录复用，避免重复绘制与大 Base64 驻留）。
 */
export async function flipImageHorizontalToObjectUrl(
  urlOrData?: string,
  options?: {
    maxSide?: number;
    maxBytes?: number;
    quality?: number;
    signal?: AbortSignal;
  }
): Promise<string> {
  const trimmed = (urlOrData || "").trim();
  if (!trimmed) return "";

  throwIfSignalAborted(options?.signal);

  let pending = flippedHorizontalUrlCache.get(trimmed);
  if (!pending) {
    if (flippedHorizontalUrlCache.size >= MAX_FLIPPED_URL_CACHE) {
      const oldestKey = flippedHorizontalUrlCache.keys().next().value;
      if (oldestKey !== undefined) {
        flippedHorizontalUrlCache.delete(oldestKey);
      }
    }
    pending = flipImageHorizontalDataUrl(trimmed, {
      maxSide: options?.maxSide,
      maxBytes: options?.maxBytes,
      quality: options?.quality,
    })
      .then((flippedDataUrl) => promoteImageUrlToObjectUrl(flippedDataUrl))
      .catch((err) => {
        flippedHorizontalUrlCache.delete(trimmed);
        throw err;
      });
    flippedHorizontalUrlCache.set(trimmed, pending);
  }

  const resolved = await pending;
  throwIfSignalAborted(options?.signal);
  return resolved;
}

export async function loadManagedModels(): Promise<ManagedModelOption[]> {
  const response = await sessionFetch("/api/models", { cache: "no-store" });
  if (!response.ok) throw new Error("读取模型列表失败");
  const data = await response.json() as { models: ManagedModelOption[] };
  return data.models;
}

async function prepareReferences(
  images: string[],
  signal?: AbortSignal,
  options?: { maxSide?: number; maxBytes?: number; quality?: number; preserveAlpha?: boolean }
) {
  const refs: string[] = [];
  for (const image of images.slice(0, 6)) {
    throwIfSignalAborted(signal);
    const portable = await ensurePortableImageDataUrl(image, { ...options, signal });
    if (portable) refs.push(portable);
  }
  return refs;
}

const MODEL_INPUT_MAX_SIDE = 2560;
const MODEL_INPUT_MAX_BYTES = 3 * 1024 * 1024;
const MODEL_CUTOUT_MAX_BYTES = 5 * 1024 * 1024;
const MODEL_MULTI_REF_BUDGET_BYTES = 6 * 1024 * 1024;
const AGENT_INPUT_MAX_SIDE = 1600;
const AGENT_INPUT_MAX_BYTES = 1.5 * 1024 * 1024;

const PROXY_GENERATE_TIMEOUT_MS = 350_000;
const PROXY_MAX_QUEUE_ROUNDS = 12;

async function executeProxyGenerateClient(
  input: CompileGenerationRequest & { context?: InferenceContext },
  signal: AbortSignal,
  onStatusChange?: (status: string | undefined) => void,
): Promise<{
  resultUrl: string;
  model: string;
  finalPrompt: string;
  requestId?: string;
}> {
  let queuedRounds = 0;
  for (;;) {
    throwIfSignalAborted(signal);
    onStatusChange?.("正在生成");
    const proxyAbort = combineAbortSignals([signal], PROXY_GENERATE_TIMEOUT_MS);
    let response: Response;
    try {
      response = await sessionFetch("/api/proxy/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: proxyAbort.signal,
        body: JSON.stringify(input),
      });
    } catch (error) {
      const didTimeout = proxyAbort.timedOut();
      proxyAbort.cleanup();
      if (signal.aborted) throw error;
      if (didTimeout) {
        throw Object.assign(new Error("生成等待时间过长，暂未收到结果"), {
          resultUnknown: true,
        });
      }
      throw Object.assign(
        error instanceof Error ? error : new Error("网络连接中断，暂未收到结果，请检查网络"),
        { resultUnknown: true },
      );
    }

    const data = (await response.json().catch(() => ({}))) as {
      resultUrl?: string;
      model?: string;
      finalPrompt?: string;
      requestId?: string;
      code?: string;
      error?: string;
      resultUnknown?: boolean;
      retryAfterMs?: number;
    };
    proxyAbort.cleanup();

    if (response.status === 429 && data.code === "SLOTS_FULL" && queuedRounds < PROXY_MAX_QUEUE_ROUNDS) {
      const retryAfter =
        typeof data.retryAfterMs === "number" && Number.isFinite(data.retryAfterMs)
          ? Math.min(5_000, Math.max(400, data.retryAfterMs))
          : 1_500;
      const delay = Math.min(8_000, retryAfter * Math.pow(1.6, Math.min(queuedRounds++, 5))) + Math.random() * 250;
      onStatusChange?.("排队等待空闲生图通道");
      await sleepWithAbort(delay, signal);
      continue;
    }

    if (!response.ok || !data.resultUrl) {
      const resultUnknown =
        Boolean(data.resultUnknown) ||
        data.code === "RESULT_UNKNOWN" ||
        response.status === 504 ||
        response.status === 524;
      throw Object.assign(new Error(data.error || `生图请求失败（HTTP ${response.status}）`), {
        requestId: data.requestId,
        code: resultUnknown ? "RESULT_UNKNOWN" : data.code,
        resultUnknown,
      });
    }

    return {
      resultUrl: data.resultUrl,
      model: data.model || input.modelId || "",
      finalPrompt: data.finalPrompt || input.prompt || "",
      requestId: data.requestId,
    };
  }
}

export async function executeKadaGenerate(
  params: KadaGenerateParams,
  settings: KadaSettings,
): Promise<KadaGenerateResult> {
  const startedAt = Date.now();
  const { signal = new AbortController().signal, onStatusChange, onModelResolved, telemetry, ...input } = params;
  const modelId = input.modelId || settings.imageModelId;
  const ratio = input.ratio || settings.ratio;
  const resolution = input.resolution || settings.resolution;
  const size = input.size || (ratio === settings.ratio && ratio !== "auto" && modelId === settings.imageModelId && resolution === settings.resolution
    ? settings.imageOutputSize : undefined);
  let routeUsed: "direct" | "proxy" = "direct";
  let resolvedModelId = "";
  const baseDefaults = { model: modelId, finalPrompt: input.prompt || "" };
  try {
    throwIfSignalAborted(signal);
    onStatusChange?.("正在生成");
    const preserveSourceAlpha = input.mode === "shiguang-cutout";
    const sourceDataUrl = await ensurePortableImageDataUrl(input.sourceDataUrl, {
      maxSide: MODEL_INPUT_MAX_SIDE,
      maxBytes: preserveSourceAlpha ? MODEL_CUTOUT_MAX_BYTES : MODEL_INPUT_MAX_BYTES,
      quality: 0.9,
      preserveAlpha: preserveSourceAlpha,
      signal,
    });
    const rawRefs = input.referenceDataUrls?.length
      ? input.referenceDataUrls
      : input.referenceDataUrl
        ? [input.referenceDataUrl]
        : [];
    const refMaxBytes =
      rawRefs.length > 2
        ? Math.max(1024 * 1024, Math.floor(MODEL_MULTI_REF_BUDGET_BYTES / rawRefs.length))
        : MODEL_INPUT_MAX_BYTES;
    const refMaxSide = rawRefs.length > 2 ? 2048 : MODEL_INPUT_MAX_SIDE;
    const referenceDataUrls = await prepareReferences(rawRefs, signal, {
      maxSide: refMaxSide,
      maxBytes: refMaxBytes,
      quality: 0.9,
    });
    const generateInput: CompileGenerationRequest = {
      ...input, sourceDataUrl, referenceDataUrl: undefined, referenceDataUrls,
      modelId, ratio, size, resolution: input.resolution || settings.resolution,
    };
    try {
      const result = await generateDirect(generateInput, signal, onStatusChange, telemetry, (id, meta) => {
        resolvedModelId = id;
        onModelResolved?.(id, meta);
      });
      const resultUrl = result.imageBlob
        ? registerManagedBlob(result.imageBlob) || await blobToDataUrl(result.imageBlob)
        : promoteImageUrlToObjectUrl(result.resultUrl);
      return { ...baseDefaults, routeUsed: "direct", success: true, resultUrl, model: result.model,
        finalPrompt: result.finalPrompt, requestId: result.requestId, elapsedMs: Date.now() - startedAt };
    } catch (error) {
      if (!(error instanceof ProxyRequiredError)) throw error;
      routeUsed = "proxy";
      const proxyResult = await executeProxyGenerateClient(
        { ...generateInput, modelId: error.modelId || modelId, context: telemetry },
        signal,
        onStatusChange,
      );
      if (proxyResult.model) {
        resolvedModelId = proxyResult.model;
        onModelResolved?.(proxyResult.model);
      }
      return {
        ...baseDefaults,
        routeUsed: "proxy",
        success: true,
        resultUrl: promoteImageUrlToObjectUrl(proxyResult.resultUrl),
        model: proxyResult.model,
        finalPrompt: proxyResult.finalPrompt,
        requestId: proxyResult.requestId,
        elapsedMs: Date.now() - startedAt,
      };
    }
  } catch (error) {
    const aborted = isAbortError(error, signal);
    const isUnknown = Boolean(
      error &&
      typeof error === "object" &&
      (("resultUnknown" in error && error.resultUnknown) ||
        ("code" in error && error.code === "RESULT_UNKNOWN")),
    );
    const rawErrorModel =
      error && typeof error === "object" && "resolvedModelId" in error
        ? (error as { resolvedModelId?: unknown }).resolvedModelId
        : undefined;
    const errorModel =
      typeof rawErrorModel === "string" && rawErrorModel ? rawErrorModel : resolvedModelId || baseDefaults.model;
    return { ...baseDefaults, model: errorModel, routeUsed, success: false, resultUrl: "", elapsedMs: Date.now() - startedAt,
      requestId: error && typeof error === "object" && "requestId" in error ? String(error.requestId || "") : undefined,
      code: aborted ? "ABORTED" : isUnknown ? "RESULT_UNKNOWN" : undefined,
      error: aborted ? "生图请求已取消" : error instanceof TypeError
        ? "无法连接生图服务，请检查网络及网关跨域设置"
        : error instanceof Error ? error.message : "图像生成请求异常" };
  } finally { onStatusChange?.(undefined); }
}

export async function executeKadaAgent(params: KadaAgentParams): Promise<KadaAgentResult> {
  const startedAt = Date.now();
  const { signal = new AbortController().signal, ...input } = params;
  throwIfSignalAborted(signal);
  const agentImageOpts = {
    maxSide: AGENT_INPUT_MAX_SIDE,
    maxBytes: AGENT_INPUT_MAX_BYTES,
    quality: 0.85,
  };
  const [originalImageDataUrls, referenceImageDataUrls] = await Promise.all([
    prepareReferences(input.originalImageDataUrls ?? [], signal, agentImageOpts),
    prepareReferences(input.referenceImageDataUrls ?? [], signal, agentImageOpts),
  ]);
  const resolved = { ...input, originalImageDataUrls, referenceImageDataUrls };
  const session = await openDirectSession("agent", "", signal);
  if (!session) return {
    ...buildAgentLocalFallback(resolved), success: true, model: "local-compiler",
    routeUsed: "local-fallback", usedFallback: true, elapsedMs: Date.now() - startedAt,
  };
  try {
    const compiled = compileAgentMessages(resolved);
    const response = await session.fetch(session.model.baseUrl + "/chat/completions", {
      method: "POST", credentials: "omit", redirect: "error",
      signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.model.apiKey },
      body: JSON.stringify({ model: session.model.modelId, messages: compiled.messages }),
    }, 45_000);
    session.meter.response(response);
    const data = await response.json();
    session.meter.response(response, data);
    if (!response.ok) throw new Error(`助手请求失败（HTTP ${response.status}）`);
    const text = extractTextFromChoiceContent(data?.choices?.[0]?.message?.content).trim();
    if (!text) throw new Error("助手没有返回内容");
    const parsed = parseAgentJsonResponse(text) || { response: text.slice(0, 500), optimizedPrompt: text.slice(0, 420) };
    session.meter.complete(0);
    return { ...parsed, success: true, model: session.model.modelId, routeUsed: "direct",
      usedFallback: false, elapsedMs: Date.now() - startedAt };
  } catch (error) {
    session.meter.failure(error);
    if (signal.aborted) throw error;
    return { ...buildAgentLocalFallback(resolved), success: true, model: "local-compiler",
      routeUsed: "local-fallback", usedFallback: true, elapsedMs: Date.now() - startedAt };
  } finally { await session.finish(); session.model.apiKey = ""; }
}

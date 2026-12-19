import type { InferenceContext } from "@/lib/inference-types";
import { type KadaSettings, type ManagedModelOption } from "@/types/kada";
import { sessionFetch } from "@/lib/authenticated-fetch";
import {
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
import { readDataUrlOrientation } from "@/lib/direct-assets";
import { openDirectSession } from "@/lib/direct-session";

export interface KadaGenerateParams extends CompileGenerationRequest {
  signal?: AbortSignal;
  onStatusChange?: (status: string | undefined) => void;
  telemetry?: InferenceContext;
}

export interface KadaGenerateResult {
  success: boolean;
  resultUrl: string;
  model: string;
  finalPrompt: string;
  routeUsed: "direct";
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
  signal?.throwIfAborted();
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("图片方向校正失败"));
    el.src = dataUrl;
  });
  signal?.throwIfAborted();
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

export async function ensurePortableImageDataUrl(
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

  if (typeof window === "undefined") {
    return trimmed;
  }

  let portable = trimmed;
  if (trimmed.startsWith("data:image/")) {
    portable = trimmed;
  } else if (isBrowserLocalAssetUrl(trimmed) || /^https?:\/\//.test(trimmed)) {
    const res = await fetch(trimmed, { signal: options?.signal });
    if (!res.ok) {
      throw new Error(`加载本地图片资源失败 (${res.status}): ${trimmed}`);
    }
    const blob = await res.blob();
    portable = await blobToDataUrl(blob);
  } else {
    return trimmed;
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

  options?.signal?.throwIfAborted();
  const portableDataUrl = await ensurePortableImageDataUrl(trimmed, {
    signal: options?.signal,
  });
  options?.signal?.throwIfAborted();

  if (!portableDataUrl) return "";

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("参考图加载失败，无法执行水平翻转"));
    el.src = portableDataUrl;
  });

  options?.signal?.throwIfAborted();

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

  options?.signal?.throwIfAborted();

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
  options?.signal?.throwIfAborted();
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
  options?: { maxSide?: number; maxBytes?: number; quality?: number }
) {
  const refs: string[] = [];
  for (const image of images.slice(0, 6)) {
    signal?.throwIfAborted();
    const portable = await ensurePortableImageDataUrl(image, { ...options, signal });
    if (portable) refs.push(portable);
  }
  return refs;
}

export async function executeKadaGenerate(
  params: KadaGenerateParams,
  settings: KadaSettings,
): Promise<KadaGenerateResult> {
  const startedAt = Date.now();
  const { signal = new AbortController().signal, onStatusChange, telemetry, ...input } = params;
  const modelId = input.modelId || settings.imageModelId;
  const ratio = input.ratio || settings.ratio;
  const resolution = input.resolution || settings.resolution;
  const size = input.size || (ratio === settings.ratio && ratio !== "auto" && modelId === settings.imageModelId && resolution === settings.resolution
    ? settings.imageOutputSize : undefined);
  const defaults = { routeUsed: "direct" as const, model: modelId, finalPrompt: input.prompt || "" };
  try {
    signal.throwIfAborted();
    onStatusChange?.("正在生成");
    const sourceDataUrl = await ensurePortableImageDataUrl(input.sourceDataUrl, { signal });
    const referenceDataUrls = await prepareReferences(input.referenceDataUrls?.length
      ? input.referenceDataUrls : input.referenceDataUrl ? [input.referenceDataUrl] : [], signal);
    const result = await generateDirect({
      ...input, sourceDataUrl, referenceDataUrl: undefined, referenceDataUrls,
      modelId, ratio, size, resolution: input.resolution || settings.resolution,
    }, signal, onStatusChange, telemetry);
    const resultUrl = result.imageBlob
      ? registerManagedBlob(result.imageBlob) || await blobToDataUrl(result.imageBlob)
      : promoteImageUrlToObjectUrl(result.resultUrl);
    return { ...defaults, success: true, resultUrl, model: result.model,
      finalPrompt: result.finalPrompt, requestId: result.requestId, elapsedMs: Date.now() - startedAt };
  } catch (error) {
    const aborted = isAbortError(error, signal);
    return { ...defaults, success: false, resultUrl: "", elapsedMs: Date.now() - startedAt,
      requestId: error && typeof error === "object" && "requestId" in error ? String(error.requestId || "") : undefined,
      code: aborted ? "ABORTED" : error && typeof error === "object" && "resultUnknown" in error && error.resultUnknown ? "RESULT_UNKNOWN" : undefined,
      error: aborted ? "生图请求已取消" : error instanceof TypeError
        ? "无法连接生图服务，请检查网络及网关跨域设置"
        : error instanceof Error ? error.message : "图像生成请求异常" };
  } finally { onStatusChange?.(undefined); }
}

export async function executeKadaAgent(params: KadaAgentParams): Promise<KadaAgentResult> {
  const startedAt = Date.now();
  const { signal = new AbortController().signal, ...input } = params;
  signal.throwIfAborted();
  const [originalImageDataUrls, referenceImageDataUrls] = await Promise.all([
    prepareReferences(input.originalImageDataUrls ?? [], signal),
    prepareReferences(input.referenceImageDataUrls ?? [], signal),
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

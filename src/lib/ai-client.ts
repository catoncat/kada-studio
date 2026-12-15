import { type KadaSettings, type ManagedModelOption } from "@/types/kada";
import { sessionFetch } from "@/lib/authenticated-fetch";
import {
  promoteImageUrlToObjectUrl,
  registerManagedBlob,
  releaseCanvas,
} from "@/lib/image-memory";
import {
  buildAgentLocalFallback,
  type CompileAgentRequest,
  type CompileGenerationRequest,
} from "@/lib/prompt-compiler";

export interface KadaGenerateParams extends CompileGenerationRequest {
  signal?: AbortSignal;
}

export interface KadaGenerateResult {
  success: boolean;
  resultUrl: string;
  model: string;
  finalPrompt: string;
  routeUsed: "proxy";
  elapsedMs: number;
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
  routeUsed: "proxy" | "local-fallback";
  usedFallback: boolean;
  elapsedMs: number;
  error?: string;
}

function createAbortError(message = "请求已取消"): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException(message, "AbortError");
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return err instanceof Error && err.name === "AbortError";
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

function compressDataUrlInBrowser(
  dataUrl: string,
  maxSide = 3840,
  quality = 0.98
): Promise<string> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return Promise.resolve(dataUrl);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const nw = img.naturalWidth || img.width;
      const nh = img.naturalHeight || img.height;
      if (!nw || !nh) {
        resolve(dataUrl);
        return;
      }
      const scale = Math.min(1, maxSide / Math.max(nw, nh));
      const targetW = Math.max(1, Math.round(nw * scale));
      const targetH = Math.max(1, Math.round(nh * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        releaseCanvas(canvas);
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const compressed = canvas.toDataURL("image/jpeg", quality);
      releaseCanvas(canvas);
      resolve(compressed && compressed !== "data:," ? compressed : dataUrl);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * 将相对路径（如 `/preset-assets/...`、`/test-samples/...`）、`blob:` 或本机 `localhost` URL
 * 在浏览器端通过 `fetch` + `FileReader` 转为压缩合格的 Base64 DataURL，确保上游网关可直接读取。
 */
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

  const maxSide = options?.maxSide ?? 3840;
  const maxBytes = options?.maxBytes ?? 6 * 1024 * 1024;
  const quality = options?.quality ?? 0.98;

  if (typeof window === "undefined") {
    return trimmed;
  }

  if (trimmed.startsWith("data:image/")) {
    const approxBytes = Math.floor((trimmed.length * 3) / 4);
    if (approxBytes > maxBytes) {
      return compressDataUrlInBrowser(trimmed, maxSide, quality);
    }
    return trimmed;
  }

  if (isBrowserLocalAssetUrl(trimmed)) {
    const res = await fetch(trimmed, { signal: options?.signal });
    if (!res.ok) {
      throw new Error(`加载本地图片资源失败 (${res.status}): ${trimmed}`);
    }
    const blob = await res.blob();
    const rawDataUrl = await blobToDataUrl(blob);
    if (blob.size > maxBytes) {
      return compressDataUrlInBrowser(rawDataUrl, maxSide, quality);
    }
    return rawDataUrl;
  }

  return trimmed;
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

  const maxSide = options?.maxSide ?? 3840;
  const maxBytes = options?.maxBytes ?? 6 * 1024 * 1024;
  const quality = options?.quality ?? 0.96;

  options?.signal?.throwIfAborted();
  const portableDataUrl = await ensurePortableImageDataUrl(trimmed, {
    maxSide,
    maxBytes,
    quality,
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

  const scale = Math.min(1, maxSide / Math.max(nw, nh));
  const targetW = Math.max(1, Math.round(nw * scale));
  const targetH = Math.max(1, Math.round(nh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    releaseCanvas(canvas);
    throw new Error("浏览器画布不可用，无法执行参考图水平翻转");
  }

  try {
    const isPng = portableDataUrl.startsWith("data:image/png");
    if (!isPng) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.save();
    ctx.translate(targetW, 0);
    ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);
    ctx.restore();

    let flipped = isPng
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/jpeg", quality);

    if (
      isPng &&
      flipped.startsWith("data:image/") &&
      Math.floor((flipped.length * 3) / 4) > maxBytes
    ) {
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.restore();
      flipped = canvas.toDataURL("image/jpeg", quality);
    }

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

function decodeSafeHeaderValue(raw: string | null): string {
  if (!raw) return "";
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

function extractReadablePayloadError(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const rec = data as Record<string, unknown>;
  for (const key of ["error", "message", "detail"] as const) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) return val.trim();
    if (val && typeof val === "object" && typeof (val as { message?: unknown }).message === "string") {
      const nested = (val as { message: string }).message.trim();
      if (nested) return nested;
    }
  }
  return "";
}

export async function executeKadaGenerate(
  params: KadaGenerateParams,
  settings: KadaSettings
): Promise<KadaGenerateResult> {
  const startedAt = Date.now();
  const { signal, ...input } = params;
  const modelId = input.modelId || settings.imageModelId;
  const ratio = input.ratio || settings.ratio;
  const size = input.size || (ratio === settings.ratio && ratio !== "auto" && modelId === settings.imageModelId
    ? settings.imageOutputSize
    : undefined);
  const defaults = { routeUsed: "proxy" as const, model: modelId, finalPrompt: input.prompt || "" };
  try {
    signal?.throwIfAborted();
    const isSpecialLayout = input.mode === "special-layout";
    const isLayoutFollowupEdit =
      input.mode === "layout-copy-edit" || input.mode === "layout-palette-edit";
    const isGeminiModel = /gemini|nano-?banana/i.test(modelId);
    const sourceOptions = isSpecialLayout
      ? { maxSide: 1920, maxBytes: 1.5 * 1024 * 1024, quality: 0.92, signal }
      : isGeminiModel
        ? { maxSide: 2048, maxBytes: 1.5 * 1024 * 1024, quality: 0.9, signal }
        : { signal };
    const refOptions =
      isSpecialLayout || isLayoutFollowupEdit
        ? { maxSide: 1600, maxBytes: 1.0 * 1024 * 1024, quality: 0.9 }
        : isGeminiModel
          ? { maxSide: 1536, maxBytes: 1.0 * 1024 * 1024, quality: 0.9 }
          : undefined;
    const sourceDataUrl = await ensurePortableImageDataUrl(input.sourceDataUrl, sourceOptions);
    const referenceDataUrls = await prepareReferences(
      input.referenceDataUrls?.length
        ? input.referenceDataUrls
        : input.referenceDataUrl ? [input.referenceDataUrl] : [],
      signal,
      refOptions,
    );
    const response = await sessionFetch("/api/proxy/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "image/*, application/json",
      },
      signal,
      body: JSON.stringify({
        ...input, sourceDataUrl, referenceDataUrl: undefined, referenceDataUrls,
        modelId, ratio, size, resolution: input.resolution || settings.resolution,
      }),
    });
    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();

    if (response.ok && contentType.startsWith("image/")) {
      let blob: Blob;
      try {
        blob = await response.blob();
      } catch (readErr) {
        if (isAbortError(readErr, signal)) throw readErr;
        return {
          ...defaults,
          success: false,
          elapsedMs: Date.now() - startedAt,
          resultUrl: "",
          error: "生图结果接收中断（网络波动或服务刚更新），请重试",
        };
      }
      const hasContentEncoding = Boolean(response.headers.get("content-encoding")?.trim());
      const declaredImageBytes = Number(response.headers.get("x-kada-image-bytes") || "0");
      const contentLengthBytes = !hasContentEncoding
        ? Number(response.headers.get("content-length") || "0")
        : 0;
      const expectedLength =
        Number.isFinite(declaredImageBytes) && declaredImageBytes > 0
          ? declaredImageBytes
          : Number.isFinite(contentLengthBytes) && contentLengthBytes > 0
            ? contentLengthBytes
            : 0;
      if (expectedLength > 0 && blob.size !== expectedLength) {
        return {
          ...defaults,
          success: false,
          elapsedMs: Date.now() - startedAt,
          resultUrl: "",
          error: "生图结果下载不完整，请重试",
        };
      }
      if (blob.size === 0) {
        return {
          ...defaults,
          success: false,
          elapsedMs: Date.now() - startedAt,
          resultUrl: "",
          error: "生图服务返回空图片数据，请重试",
        };
      }
      const typedBlob = blob.type ? blob : new Blob([blob], { type: contentType });
      const managedResultUrl = registerManagedBlob(typedBlob) || (await blobToDataUrl(typedBlob));
      const responseModel = decodeSafeHeaderValue(response.headers.get("x-kada-model")) || modelId;
      const responsePrompt =
        decodeSafeHeaderValue(response.headers.get("x-kada-final-prompt")) || defaults.finalPrompt;
      return {
        ...defaults,
        success: true,
        elapsedMs: Date.now() - startedAt,
        resultUrl: managedResultUrl,
        model: responseModel,
        finalPrompt: responsePrompt,
      };
    }

    let rawText = "";
    try {
      rawText = await response.text();
    } catch (readErr) {
      if (isAbortError(readErr, signal)) throw readErr;
      return {
        ...defaults,
        success: false,
        elapsedMs: Date.now() - startedAt,
        resultUrl: "",
        error: "生图响应接收中断（网络波动或服务刚更新），请重试",
      };
    }
    let data: Record<string, unknown> | null = null;
    if (rawText.trim()) {
      try {
        const parsed: unknown = JSON.parse(rawText);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      } catch {
        data = null;
      }
    }
    const elapsedMs = Date.now() - startedAt;
    if (
      response.ok &&
      data?.success === true &&
      typeof data.resultUrl === "string" &&
      data.resultUrl.trim()
    ) {
      const managedResultUrl = promoteImageUrlToObjectUrl(data.resultUrl);
      return {
        ...defaults, success: true, elapsedMs, resultUrl: managedResultUrl,
        model: (typeof data.model === "string" && data.model) || modelId,
        finalPrompt: (typeof data.finalPrompt === "string" && data.finalPrompt) || defaults.finalPrompt,
      };
    }
    const requestId =
      (typeof data?.requestId === "string" && data.requestId.trim()) ||
      response.headers.get("x-request-id")?.trim() ||
      "";
    const payloadError = extractReadablePayloadError(data);
    let baseError = payloadError;
    if (!baseError) {
      if (response.ok) {
        if (!rawText.trim()) {
          baseError = "生图服务返回空响应，请稍后重试";
        } else if (!data) {
          baseError =
            contentType.includes("text/html") || /<!doctype|<html|<head|<body/i.test(rawText)
              ? "生图接口返回了异常页面内容，请刷新页面后重试"
              : "生图响应内容不完整或解析失败（可能因网络中断或服务更新），请重试";
        } else {
          baseError = "生图响应缺少成片数据，请重试";
        }
      } else {
        baseError = `生图请求失败（HTTP ${response.status}）`;
      }
    }
    const fullError =
      requestId && !baseError.includes(requestId)
        ? `${baseError}（追踪号：${requestId}）`
        : baseError;
    return {
      ...defaults,
      success: false,
      elapsedMs,
      resultUrl: "",
      finalPrompt:
        (typeof data?.finalPrompt === "string" && data.finalPrompt) ||
        defaults.finalPrompt,
      code: typeof data?.code === "string" ? data.code : undefined,
      error: fullError,
    };
  } catch (error) {
    const aborted = isAbortError(error, signal);
    return {
      ...defaults, success: false, resultUrl: "", elapsedMs: Date.now() - startedAt,
      code: aborted ? "ABORTED" : undefined,
      error: aborted ? "生图请求已取消" : error instanceof Error ? error.message : "图像生成请求异常",
    };
  }
}

export async function executeKadaAgent(params: KadaAgentParams): Promise<KadaAgentResult> {
  const startedAt = Date.now();
  const { signal, ...input } = params;
  signal?.throwIfAborted();
  let resolved = input;
  let response: Response;
  try {
    const [originalImageDataUrls, referenceImageDataUrls] = await Promise.all([
      prepareReferences(input.originalImageDataUrls ?? [], signal),
      prepareReferences(input.referenceImageDataUrls ?? [], signal),
    ]);
    resolved = { ...input, originalImageDataUrls, referenceImageDataUrls };
    response = await sessionFetch("/api/proxy/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify(resolved),
    });
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    return {
      ...buildAgentLocalFallback(resolved), success: true, model: "local-compiler",
      routeUsed: "local-fallback", usedFallback: true, elapsedMs: Date.now() - startedAt,
    };
  }

  if (signal?.aborted || response.status === 499) throw createAbortError();
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new Error(data?.error || "助手请求失败");
  return { ...data, elapsedMs: Date.now() - startedAt };
}

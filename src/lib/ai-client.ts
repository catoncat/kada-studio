import {
  DEFAULT_KADA_SETTINGS,
  FALLBACK_UPSTREAM_ENDPOINT,
  type GatewayPingStatus,
  type KadaSettings,
} from "@/types/kada";
import {
  buildAgentLocalFallback,
  buildOpenAiImagesEditPrompt,
  compileAgentMessages,
  compileGenerationMessages,
  extractAvailableModelIds,
  extractImageFromCompletion,
  extractImageFromOpenAiImagesResponse,
  extractTextFromChoiceContent,
  extractUpstreamErrorMessage,
  isOpenAiImagesModel,
  mapRatioToOpenAiSize,
  parseAgentJsonResponse,
  resolveModelId,
  shouldRerouteChatErrorToImagesApi,
  type CompileAgentRequest,
  type CompileGenerationRequest,
  type CompiledGenerationPayload,
} from "@/lib/prompt-compiler";

export interface KadaGenerateParams extends CompileGenerationRequest {
  /** 当浏览器直连遭遇 CORS `TypeError: Failed to fetch` 时是否自动回退 `/api/proxy/generate`（默认 true） */
  allowProxyFallbackOnCors?: boolean;
  signal?: AbortSignal;
}

export interface KadaGenerateResult {
  success: boolean;
  resultUrl: string;
  model: string;
  finalPrompt: string;
  routeUsed: "direct" | "proxy";
  elapsedMs: number;
  corsFallbackUsed?: boolean;
  code?: string;
  error?: string;
}

export interface KadaAgentParams extends CompileAgentRequest {
  modelId?: string;
  allowProxyFallbackOnCors?: boolean;
  signal?: AbortSignal;
}

export interface KadaAgentResult {
  success: boolean;
  response: string;
  optimizedPrompt: string;
  model: string;
  routeUsed: "direct" | "proxy" | "local-fallback";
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

function normalizeEndpointUrl(endpoint?: string): string {
  const cleaned = (endpoint || "").trim().replace(/\/+$/, "");
  return (
    cleaned || DEFAULT_KADA_SETTINGS.endpoint || FALLBACK_UPSTREAM_ENDPOINT
  );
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

function extFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  return "jpg";
}

async function browserImageInputToBlob(
  src: string,
  signal?: AbortSignal
): Promise<{ blob: Blob; ext: string }> {
  const dataMatch = src.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/i);
  if (dataMatch) {
    const rawMime = dataMatch[1].toLowerCase();
    const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
    const cleanB64 = dataMatch[2].replace(/[\r\n\s]+/g, "");
    const binary = atob(cleanB64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return {
      blob: new Blob([bytes], { type: mime }),
      ext: extFromMime(mime),
    };
  }

  const res = await fetch(src, { signal });
  if (!res.ok) {
    throw new Error(`读取输入图片失败 (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const mime = blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg";
  return {
    blob: blob.type === mime ? blob : new Blob([await blob.arrayBuffer()], { type: mime }),
    ext: extFromMime(mime),
  };
}

async function maybeInlineBrowserRemoteImage(
  urlOrData: string,
  signal?: AbortSignal
): Promise<string> {
  const trimmed = (urlOrData || "").trim();
  if (!trimmed || trimmed.startsWith("data:image/")) return trimmed;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const res = await fetch(trimmed, { signal });
      if (res.ok) {
        const blob = await res.blob();
        const dataUrl = await blobToDataUrl(blob);
        if (dataUrl.startsWith("data:image/")) {
          return dataUrl;
        }
      }
    } catch (err) {
      if (isAbortError(err, signal)) throw err;
      // Direct mode remote CDN may lack CORS headers; keep original URL as last resort
    }
  }
  return trimmed;
}

function compressDataUrlInBrowser(
  dataUrl: string,
  maxSide = 2560,
  quality = 0.92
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
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const compressed = canvas.toDataURL("image/jpeg", quality);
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

  const maxSide = options?.maxSide ?? 2560;
  const maxBytes = options?.maxBytes ?? 3.5 * 1024 * 1024;
  const quality = options?.quality ?? 0.92;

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

function isLikelyCorsOrNetworkError(err: unknown, signal?: AbortSignal): boolean {
  if (isAbortError(err, signal)) return false;
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes("failed to fetch") ||
      msg.includes("load failed") ||
      msg.includes("networkerror")
    );
  }
  return false;
}

async function callProxyGenerate(
  resolvedReq: CompileGenerationRequest,
  settings: KadaSettings,
  startedAt: number,
  corsFallbackUsed = false,
  signal?: AbortSignal
): Promise<KadaGenerateResult> {
  const callerKey = settings.apiKey.trim();
  const customEndpoint = settings.endpoint.trim().replace(/\/+$/, "");
  const shouldForwardEndpoint =
    Boolean(callerKey) ||
    (Boolean(customEndpoint) && customEndpoint !== DEFAULT_KADA_SETTINGS.endpoint);

  const compiledPreview = compileGenerationMessages(resolvedReq);

  const res = await fetch("/api/proxy/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      ...resolvedReq,
      apiKey: callerKey || undefined,
      endpoint: shouldForwardEndpoint ? customEndpoint : undefined,
      accessCode: settings.accessCode?.trim() || undefined,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    resultUrl?: string;
    model?: string;
    finalPrompt?: string;
    code?: string;
    error?: string;
  };

  if (res.ok && data.success && data.resultUrl) {
    return {
      success: true,
      resultUrl: data.resultUrl,
      model: data.model || compiledPreview.model,
      finalPrompt: data.finalPrompt || compiledPreview.finalPrompt,
      routeUsed: "proxy",
      elapsedMs: Date.now() - startedAt,
      corsFallbackUsed,
    };
  }

  return {
    success: false,
    resultUrl: "",
    model: data.model || compiledPreview.model,
    finalPrompt: compiledPreview.finalPrompt,
    routeUsed: "proxy",
    elapsedMs: Date.now() - startedAt,
    corsFallbackUsed,
    code: data.code,
    error: data.error || `生图请求失败 (HTTP ${res.status})`,
  };
}

async function callDirectOpenAiImages(options: {
  cleanEndpoint: string;
  callerKey: string;
  activeModel: string;
  resolvedSource: string;
  resolvedRefs: string[];
  resolvedReq: CompileGenerationRequest;
  compiled: CompiledGenerationPayload;
  startedAt: number;
  signal?: AbortSignal;
}): Promise<KadaGenerateResult> {
  const {
    cleanEndpoint,
    callerKey,
    activeModel,
    resolvedSource,
    resolvedRefs,
    resolvedReq,
    compiled,
    startedAt,
    signal,
  } = options;

  const inputs = [resolvedSource, ...resolvedRefs].filter(Boolean);
  let upstreamRes: Response;

  if (inputs.length > 0) {
    const imagesPrompt = buildOpenAiImagesEditPrompt({
      finalPrompt: compiled.finalPrompt,
      hasSource: Boolean(resolvedSource),
      refCount: resolvedRefs.length,
      mode: resolvedReq.mode,
      isLocalEdit: resolvedReq.isLocalEdit,
    });

    const fd = new FormData();
    fd.append("model", activeModel);
    fd.append("prompt", imagesPrompt);

    const fieldName = inputs.length === 1 ? "image" : "image[]";
    for (let idx = 0; idx < inputs.length; idx++) {
      const { blob, ext } = await browserImageInputToBlob(inputs[idx], signal);
      fd.append(fieldName, blob, `input_${idx}.${ext}`);
    }

    upstreamRes = await fetch(`${cleanEndpoint}/images/edits`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${callerKey}`,
      },
      signal,
      body: fd,
    });
  } else {
    upstreamRes = await fetch(`${cleanEndpoint}/images/generations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${callerKey}`,
      },
      signal,
      body: JSON.stringify({
        model: activeModel,
        prompt: compiled.finalPrompt,
        size: mapRatioToOpenAiSize(resolvedReq.ratio),
        n: 1,
      }),
    });
  }

  const rawText = await upstreamRes.text();
  if (!upstreamRes.ok) {
    return {
      success: false,
      resultUrl: "",
      model: activeModel,
      finalPrompt: compiled.finalPrompt,
      routeUsed: "direct",
      elapsedMs: Date.now() - startedAt,
      error: extractUpstreamErrorMessage(rawText, upstreamRes.status),
    };
  }

  let parsed: unknown = {};
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      success: false,
      resultUrl: "",
      model: activeModel,
      finalPrompt: compiled.finalPrompt,
      routeUsed: "direct",
      elapsedMs: Date.now() - startedAt,
      error: "上游 Images API 返回了非 JSON 响应",
    };
  }

  const extracted = extractImageFromOpenAiImagesResponse(parsed);
  if (!extracted) {
    return {
      success: false,
      resultUrl: "",
      model: activeModel,
      finalPrompt: compiled.finalPrompt,
      routeUsed: "direct",
      elapsedMs: Date.now() - startedAt,
      error: "Images API 未返回图像数据",
    };
  }

  const resultUrl = await maybeInlineBrowserRemoteImage(extracted, signal);
  return {
    success: true,
    resultUrl,
    model: activeModel,
    finalPrompt: compiled.finalPrompt,
    routeUsed: "direct",
    elapsedMs: Date.now() - startedAt,
  };
}

/**
 * 双模双协议 AI 图像生成客户端：
 * - `apiMode === "direct"` 且填有前端 `apiKey` 时，浏览器直连（自动按模型路由 `/images/edits` + `/images/generations` 或 `/chat/completions`，遇 400/404 端点不支持无缝重路由，遇 CORS 自动回退 `/api/proxy/generate`）；
 * - `apiMode === "proxy"` 或未填前端 `apiKey` 时，走 `/api/proxy/generate` 同源无状态转发。
 */
export async function executeKadaGenerate(
  params: KadaGenerateParams,
  settings: KadaSettings
): Promise<KadaGenerateResult> {
  const startedAt = Date.now();
  const effectiveModelId =
    params.modelId || settings.imageModelId || DEFAULT_KADA_SETTINGS.imageModelId;
  const effectiveRatio = params.ratio || settings.ratio || DEFAULT_KADA_SETTINGS.ratio;
  const effectiveResolution =
    params.resolution || settings.resolution || DEFAULT_KADA_SETTINGS.resolution;

  try {
    if (params.signal?.aborted) {
      return {
        success: false,
        resultUrl: "",
        model: resolveModelId(effectiveModelId),
        finalPrompt: params.prompt || "",
        routeUsed:
          settings.apiMode === "direct" && settings.apiKey.trim()
            ? "direct"
            : "proxy",
        elapsedMs: Date.now() - startedAt,
        code: "ABORTED",
        error: "生图请求已取消",
      };
    }

    const resolvedSource = params.sourceDataUrl
      ? await ensurePortableImageDataUrl(params.sourceDataUrl, {
          signal: params.signal,
        })
      : "";

    const rawRefs =
      params.referenceDataUrls && params.referenceDataUrls.length > 0
        ? params.referenceDataUrls
        : params.referenceDataUrl
          ? [params.referenceDataUrl]
          : [];

    const resolvedRefs: string[] = [];
    for (const ref of rawRefs.slice(0, 6)) {
      if (params.signal?.aborted) break;
      const converted = await ensurePortableImageDataUrl(ref, {
        signal: params.signal,
      });
      if (converted) resolvedRefs.push(converted);
    }

    const resolvedReq: CompileGenerationRequest = {
      ...params,
      sourceDataUrl: resolvedSource || undefined,
      referenceDataUrl: undefined,
      referenceDataUrls: resolvedRefs,
      modelId: effectiveModelId,
      ratio: effectiveRatio,
      resolution: effectiveResolution,
    };

    const compiled = compileGenerationMessages(resolvedReq);
    const callerKey = settings.apiKey.trim();
    const cleanEndpoint = normalizeEndpointUrl(settings.endpoint);
    const useDirect = settings.apiMode === "direct" && Boolean(callerKey);

    if (!useDirect) {
      return await callProxyGenerate(
        resolvedReq,
        settings,
        startedAt,
        false,
        params.signal
      );
    }

    try {
      if (isOpenAiImagesModel(compiled.model)) {
        return await callDirectOpenAiImages({
          cleanEndpoint,
          callerKey,
          activeModel: compiled.model,
          resolvedSource,
          resolvedRefs,
          resolvedReq,
          compiled,
          startedAt,
          signal: params.signal,
        });
      }

      const upstreamRes = await fetch(`${cleanEndpoint}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${callerKey}`,
        },
        signal: params.signal,
        body: JSON.stringify({
          model: compiled.model,
          messages: compiled.messages,
        }),
      });

      const rawText = await upstreamRes.text();

      if (!upstreamRes.ok) {
        const errMsg = extractUpstreamErrorMessage(rawText, upstreamRes.status);
        if (
          shouldRerouteChatErrorToImagesApi(
            upstreamRes.status,
            `${errMsg}\n${rawText}`
          )
        ) {
          return await callDirectOpenAiImages({
            cleanEndpoint,
            callerKey,
            activeModel: compiled.model,
            resolvedSource,
            resolvedRefs,
            resolvedReq,
            compiled,
            startedAt,
            signal: params.signal,
          });
        }
        return {
          success: false,
          resultUrl: "",
          model: compiled.model,
          finalPrompt: compiled.finalPrompt,
          routeUsed: "direct",
          elapsedMs: Date.now() - startedAt,
          error: errMsg,
        };
      }

      let data: {
        choices?: Array<{ message?: { content?: unknown } }>;
      } = {};
      try {
        data = JSON.parse(rawText) as {
          choices?: Array<{ message?: { content?: unknown } }>;
        };
      } catch {
        return {
          success: false,
          resultUrl: "",
          model: compiled.model,
          finalPrompt: compiled.finalPrompt,
          routeUsed: "direct",
          elapsedMs: Date.now() - startedAt,
          error: "上游网关返回了非 JSON 响应",
        };
      }

      const extracted = extractImageFromCompletion(data);
      if (!extracted) {
        const rawPreview = extractTextFromChoiceContent(
          data?.choices?.[0]?.message?.content
        ).slice(0, 180);
        return {
          success: false,
          resultUrl: "",
          model: compiled.model,
          finalPrompt: compiled.finalPrompt,
          routeUsed: "direct",
          elapsedMs: Date.now() - startedAt,
          error: `模型未返回图像数据${rawPreview ? `：${rawPreview}` : ""}`,
        };
      }

      const resultUrl = await maybeInlineBrowserRemoteImage(
        extracted,
        params.signal
      );
      return {
        success: true,
        resultUrl,
        model: compiled.model,
        finalPrompt: compiled.finalPrompt,
        routeUsed: "direct",
        elapsedMs: Date.now() - startedAt,
      };
    } catch (directErr) {
      if (isLikelyCorsOrNetworkError(directErr, params.signal)) {
        const allowFallback = params.allowProxyFallbackOnCors !== false;
        if (allowFallback) {
          const proxyRes = await callProxyGenerate(
            resolvedReq,
            settings,
            startedAt,
            true,
            params.signal
          );
          if (proxyRes.success) {
            return proxyRes;
          }
          return {
            ...proxyRes,
            error: `浏览器直连 ${cleanEndpoint} 受跨域(CORS)限制，自动切换同源代理后仍失败：${
              proxyRes.error || "请检查网关地址与密钥"
            }`,
          };
        }
        return {
          success: false,
          resultUrl: "",
          model: compiled.model,
          finalPrompt: compiled.finalPrompt,
          routeUsed: "direct",
          elapsedMs: Date.now() - startedAt,
          code: "CORS_BLOCKED",
          error: `浏览器直连 ${cleanEndpoint} 被跨域(CORS)拦截（Failed to fetch），请在设置中切换为「同源代理 (Proxy)」模式`,
        };
      }
      throw directErr;
    }
  } catch (err) {
    const aborted = isAbortError(err, params.signal);
    return {
      success: false,
      resultUrl: "",
      model: resolveModelId(effectiveModelId),
      finalPrompt: params.prompt || "",
      routeUsed:
        settings.apiMode === "direct" && settings.apiKey.trim()
          ? "direct"
          : "proxy",
      elapsedMs: Date.now() - startedAt,
      code: aborted ? "ABORTED" : undefined,
      error: aborted
        ? "生图请求已取消"
        : err instanceof Error
          ? err.message
          : "图像生成请求异常",
    };
  }
}

function buildAgentModelCandidates(
  preferredModelId: string | undefined,
  settings: KadaSettings
): string[] {
  const candidates = [
    preferredModelId?.trim(),
    settings.textModelId?.trim(),
    "gpt-4o-mini",
    "gpt-4o",
    "gemini-2.5-flash",
  ].filter((m): m is string => Boolean(m));

  return Array.from(new Set(candidates.map((m) => resolveModelId(m))));
}

/**
 * 多模态视觉导演与参考图反推提示词客户端：
 * 优先使用 `settings.textModelId`，若上游返回 502/模型不支持自动 fallback 备选视觉模型，最终保底回退本地高质量结构化合并；
 * 若请求被取消（`signal.aborted` / `AbortError`），直接向上抛出取消异常，绝不落入 `local-fallback` 返回 `success: true`。
 */
export async function executeKadaAgent(
  params: KadaAgentParams,
  settings: KadaSettings
): Promise<KadaAgentResult> {
  if (params.signal?.aborted) {
    throw createAbortError();
  }

  const startedAt = Date.now();

  let resolvedOriginals: string[] = [];
  let resolvedRefs: string[] = [];

  try {
    const rawOrigs = params.originalImageDataUrls || [];
    const rawRefs = params.referenceImageDataUrls || [];

    resolvedOriginals = (
      await Promise.all(
        rawOrigs.slice(0, 6).map((u) =>
          ensurePortableImageDataUrl(u, { signal: params.signal }).catch(
            (err) => {
              if (isAbortError(err, params.signal)) throw err;
              return "";
            }
          )
        )
      )
    ).filter(Boolean);

    resolvedRefs = (
      await Promise.all(
        rawRefs.slice(0, 6).map((u) =>
          ensurePortableImageDataUrl(u, { signal: params.signal }).catch(
            (err) => {
              if (isAbortError(err, params.signal)) throw err;
              return "";
            }
          )
        )
      )
    ).filter(Boolean);
  } catch (err) {
    if (isAbortError(err, params.signal)) {
      throw err;
    }
    // 若本地图片转换个别异常，不阻断文本提示词编译
  }

  if (params.signal?.aborted) {
    throw createAbortError();
  }

  const resolvedReq: CompileAgentRequest = {
    ...params,
    originalImageDataUrls: resolvedOriginals,
    referenceImageDataUrls: resolvedRefs,
  };

  const modelCandidates = buildAgentModelCandidates(params.modelId, settings);
  const primaryModel = modelCandidates[0] || "gpt-4o-mini";
  const callerKey = settings.apiKey.trim();
  const cleanEndpoint = normalizeEndpointUrl(settings.endpoint);
  const useDirect = settings.apiMode === "direct" && Boolean(callerKey);

  if (useDirect) {
    const compiled = compileAgentMessages(resolvedReq);
    let hitCors = false;

    for (let i = 0; i < Math.min(modelCandidates.length, 3); i++) {
      if (params.signal?.aborted) {
        throw createAbortError();
      }

      const candidateModel = modelCandidates[i];
      try {
        const res = await fetch(`${cleanEndpoint}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${callerKey}`,
          },
          signal: params.signal,
          body: JSON.stringify({
            model: candidateModel,
            messages: compiled.messages,
          }),
        });

        if (params.signal?.aborted) {
          throw createAbortError();
        }

        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as {
            choices?: Array<{ message?: { content?: unknown } }>;
          };
          const rawText = extractTextFromChoiceContent(
            data?.choices?.[0]?.message?.content
          );
          const parsed = parseAgentJsonResponse(rawText);
          if (parsed) {
            return {
              success: true,
              response: parsed.response,
              optimizedPrompt: parsed.optimizedPrompt,
              model: candidateModel,
              routeUsed: "direct",
              usedFallback: i > 0,
              elapsedMs: Date.now() - startedAt,
            };
          }
          if (rawText.trim()) {
            return {
              success: true,
              response: rawText.trim().slice(0, 500),
              optimizedPrompt: rawText.trim().slice(0, 420),
              model: candidateModel,
              routeUsed: "direct",
              usedFallback: i > 0,
              elapsedMs: Date.now() - startedAt,
            };
          }
        }
      } catch (err) {
        if (isAbortError(err, params.signal)) {
          throw err;
        }
        if (isLikelyCorsOrNetworkError(err, params.signal)) {
          hitCors = true;
          break;
        }
      }
    }

    if (params.signal?.aborted) {
      throw createAbortError();
    }

    if (!hitCors || params.allowProxyFallbackOnCors === false) {
      const local = buildAgentLocalFallback(resolvedReq);
      return {
        success: true,
        response: local.response,
        optimizedPrompt: local.optimizedPrompt,
        model: "local-compiler",
        routeUsed: "local-fallback",
        usedFallback: true,
        elapsedMs: Date.now() - startedAt,
      };
    }
  }

  try {
    if (params.signal?.aborted) {
      throw createAbortError();
    }

    const customEndpoint = settings.endpoint.trim().replace(/\/+$/, "");
    const shouldForwardEndpoint =
      Boolean(callerKey) ||
      (Boolean(customEndpoint) && customEndpoint !== DEFAULT_KADA_SETTINGS.endpoint);

    const res = await fetch("/api/proxy/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: params.signal,
      body: JSON.stringify({
        ...resolvedReq,
        modelId: primaryModel,
        fallbackModels: modelCandidates.slice(1, 4),
        apiKey: callerKey || undefined,
        endpoint: shouldForwardEndpoint ? customEndpoint : undefined,
        accessCode: settings.accessCode?.trim() || undefined,
      }),
    });

    if (params.signal?.aborted || res.status === 499) {
      throw createAbortError();
    }

    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      code?: string;
      error?: string;
      response?: string;
      optimizedPrompt?: string;
      model?: string;
      usedFallback?: boolean;
      routeUsed?: "proxy" | "local-fallback";
    };

    if (data.code === "ABORTED" || params.signal?.aborted) {
      throw createAbortError();
    }

    if (data.code === "ACCESS_CODE_REQUIRED") {
      const accessErr = new Error(
        data.error || "需输入访问口令解锁内置额度，或填入自有 API Key"
      ) as Error & { code?: string };
      accessErr.code = "ACCESS_CODE_REQUIRED";
      throw accessErr;
    }

    if (res.ok && data.success && (data.optimizedPrompt || data.response)) {
      return {
        success: true,
        response: data.response || "已生成优化后的提示词。",
        optimizedPrompt: data.optimizedPrompt || "",
        model: data.model || primaryModel,
        routeUsed: data.routeUsed || "proxy",
        usedFallback: Boolean(data.usedFallback),
        elapsedMs: Date.now() - startedAt,
      };
    }
  } catch (err) {
    if (isAbortError(err, params.signal)) {
      throw err;
    }
    if (
      err instanceof Error &&
      (err as Error & { code?: string }).code === "ACCESS_CODE_REQUIRED"
    ) {
      throw err;
    }
    // 非取消类网络异常自动降级本地高质量编译
  }

  if (params.signal?.aborted) {
    throw createAbortError();
  }

  const fallback = buildAgentLocalFallback(resolvedReq);
  return {
    success: true,
    response: fallback.response,
    optimizedPrompt: fallback.optimizedPrompt,
    model: "local-compiler",
    routeUsed: "local-fallback",
    usedFallback: true,
    elapsedMs: Date.now() - startedAt,
  };
}

/**
 * 真实测算网关连通性与毫秒级往返耗时（支持浏览器直连与同源代理双模探针，同时返回在线 `availableModelIds`）。
 */
export async function testGatewayConnection(
  settings: KadaSettings
): Promise<GatewayPingStatus> {
  const cleanEndpoint = normalizeEndpointUrl(settings.endpoint);
  const callerKey = settings.apiKey.trim();
  const useDirect = settings.apiMode === "direct" && Boolean(callerKey);
  const checkedAt = Date.now();
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();

  const elapsed = () =>
    Math.max(
      1,
      Math.round(
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0
      )
    );

  if (useDirect) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const modelsRes = await fetch(`${cleanEndpoint}/models`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${callerKey}`,
        },
        signal: controller.signal,
      });

      if (modelsRes.ok) {
        const json = (await modelsRes.json().catch(() => ({}))) as {
          data?: unknown[];
        };
        const availableModelIds = extractAvailableModelIds(json);
        const count = Array.isArray(json.data)
          ? json.data.length
          : availableModelIds.length || undefined;
        const ms = elapsed();
        return {
          ok: true,
          latencyMs: ms,
          mode: "direct",
          endpoint: cleanEndpoint,
          modelCount: count,
          availableModelIds,
          message: `浏览器直连正常 (${ms}ms${typeof count === "number" ? ` · ${count} 模型` : ""})`,
          checkedAt,
        };
      }

      if (modelsRes.status === 404 || modelsRes.status === 405) {
        const probeModel = resolveModelId(
          settings.textModelId || settings.imageModelId
        );
        const chatRes = await fetch(`${cleanEndpoint}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${callerKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: probeModel,
            max_tokens: 1,
            messages: [{ role: "user", content: "ping" }],
          }),
        });
        const ms = elapsed();
        if (chatRes.ok) {
          return {
            ok: true,
            latencyMs: ms,
            mode: "direct",
            endpoint: cleanEndpoint,
            message: `浏览器直连正常 (${ms}ms)`,
            checkedAt,
          };
        }
        return {
          ok: false,
          latencyMs: ms,
          mode: "direct",
          endpoint: cleanEndpoint,
          message: `网关鉴权或模型响应异常 (HTTP ${chatRes.status})`,
          checkedAt,
        };
      }

      const ms = elapsed();
      return {
        ok: false,
        latencyMs: ms,
        mode: "direct",
        endpoint: cleanEndpoint,
        message:
          modelsRes.status === 401 || modelsRes.status === 403
            ? `API Key 鉴权失败 (HTTP ${modelsRes.status})`
            : `网关返回异常状态 (HTTP ${modelsRes.status})`,
        checkedAt,
      };
    } catch (err) {
      const ms = elapsed();
      if (isLikelyCorsOrNetworkError(err)) {
        return {
          ok: false,
          latencyMs: ms,
          mode: "direct",
          endpoint: cleanEndpoint,
          corsBlocked: true,
          message: "浏览器直连受 CORS 跨域限制，建议切为「同源代理」模式",
          checkedAt,
        };
      }
      return {
        ok: false,
        latencyMs: ms,
        mode: "direct",
        endpoint: cleanEndpoint,
        message: err instanceof Error ? err.message : "网关连接超时",
        checkedAt,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    const customEndpoint = settings.endpoint.trim().replace(/\/+$/, "");
    const shouldForwardEndpoint =
      Boolean(callerKey) ||
      (Boolean(customEndpoint) && customEndpoint !== DEFAULT_KADA_SETTINGS.endpoint);

    const res = await fetch("/api/proxy/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "ping",
        probeModel: resolveModelId(settings.textModelId || settings.imageModelId),
        apiKey: callerKey || undefined,
        endpoint: shouldForwardEndpoint ? customEndpoint : undefined,
        accessCode: settings.accessCode?.trim() || undefined,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      upstreamLatencyMs?: number;
      endpoint?: string;
      modelCount?: number;
      availableModelIds?: unknown;
      allowedBuiltinModelIds?: unknown;
      serverDefaultImageModel?: string;
      serverDefaultTextModel?: string;
      accessCodeRequired?: boolean;
      accessCodeVerified?: boolean;
      message?: string;
    };

    const availableModelIds = Array.isArray(data.availableModelIds)
      ? data.availableModelIds.filter(
          (x): x is string => typeof x === "string" && Boolean(x.trim())
        )
      : undefined;

    const allowedBuiltinModelIds = Array.isArray(data.allowedBuiltinModelIds)
      ? data.allowedBuiltinModelIds.filter(
          (x): x is string => typeof x === "string" && Boolean(x.trim())
        )
      : undefined;

    const totalMs = elapsed();
    const reportedMs =
      typeof data.upstreamLatencyMs === "number" && data.upstreamLatencyMs > 0
        ? data.upstreamLatencyMs
        : totalMs;

    return {
      ok: Boolean(res.ok && data.ok),
      latencyMs: reportedMs,
      mode: "proxy",
      endpoint: data.endpoint || cleanEndpoint,
      modelCount: data.modelCount,
      availableModelIds,
      allowedBuiltinModelIds,
      serverDefaultImageModel:
        typeof data.serverDefaultImageModel === "string" &&
        data.serverDefaultImageModel.trim()
          ? data.serverDefaultImageModel.trim()
          : undefined,
      serverDefaultTextModel:
        typeof data.serverDefaultTextModel === "string" &&
        data.serverDefaultTextModel.trim()
          ? data.serverDefaultTextModel.trim()
          : undefined,
      accessCodeRequired:
        typeof data.accessCodeRequired === "boolean"
          ? data.accessCodeRequired
          : undefined,
      accessCodeVerified:
        typeof data.accessCodeVerified === "boolean"
          ? data.accessCodeVerified
          : undefined,
      message:
        data.message ||
        (res.ok && data.ok
          ? `同源代理连通正常 (${reportedMs}ms)`
          : `代理连通检测未通过 (HTTP ${res.status})`),
      checkedAt,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: elapsed(),
      mode: "proxy",
      endpoint: cleanEndpoint,
      message: err instanceof Error ? err.message : "同源代理请求失败",
      checkedAt,
    };
  }
}

export const pingGateway = testGatewayConnection;

import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  BUILTIN_IMAGE_MODELS,
  DEFAULT_KADA_SETTINGS,
  FALLBACK_UPSTREAM_ENDPOINT,
} from "@/types/kada";
import {
  extractProvidedAccessCode,
  getServerBuiltinModelPolicy,
  verifyServerAccessCode,
} from "@/lib/access-gate";
import {
  buildOpenAiImagesEditPrompt,
  compileGenerationMessages,
  extractAvailableModelIds,
  extractImageFromCompletion,
  extractImageFromOpenAiImagesResponse,
  extractTextFromChoiceContent,
  extractUpstreamErrorMessage,
  isOpenAiImagesModel,
  mapRatioToOpenAiSize,
  shouldRerouteChatErrorToImagesApi,
  type CompileGenerationRequest,
  type CompiledGenerationPayload,
} from "@/lib/prompt-compiler";

interface ProxyGenerateRequestBody extends CompileGenerationRequest {
  apiKey?: string;
  endpoint?: string;
  accessCode?: string;
}

class InvalidStaticAssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidStaticAssetError";
  }
}

function isPrivateOrLoopbackIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrLoopbackIpv6(host: string): boolean {
  const normalized = host.toLowerCase().split("%")[0];
  if (
    normalized === "::" ||
    normalized === "::1" ||
    normalized === "0:0:0:0:0:0:0:0" ||
    normalized === "0:0:0:0:0:0:0:1"
  ) {
    return true;
  }
  if (normalized.startsWith("::ffff:")) {
    const tail = normalized.slice(7);
    if (tail.includes(".")) return isPrivateOrLoopbackIpv4(tail);
    const hexParts = tail.split(":");
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrLoopbackIpv4(ipv4);
      }
    }
  }
  if (/^f[cd][0-9a-f]{0,2}:/i.test(normalized)) return true;
  if (/^fe[89ab][0-9a-f]?:/i.test(normalized)) return true;
  return false;
}

function assertSafePublicHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new InvalidStaticAssetError("非法的外部图片 URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new InvalidStaticAssetError("仅允许 http/https 协议的外部图片 URL");
  }
  const hostname = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (!hostname) {
    throw new InvalidStaticAssetError("外部图片 URL 缺少主机名");
  }
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new InvalidStaticAssetError("禁止访问本地或内网图片地址");
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
    if (isPrivateOrLoopbackIpv4(hostname)) {
      throw new InvalidStaticAssetError("禁止访问内网或回环 IPv4 图片地址");
    }
  } else if (hostname.includes(":")) {
    if (isPrivateOrLoopbackIpv6(hostname)) {
      throw new InvalidStaticAssetError("禁止访问内网或回环 IPv6 图片地址");
    }
  }
  return parsed;
}

function createCombinedSignal(
  reqSignal: AbortSignal,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void } {
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  const signal =
    typeof AbortSignal.any === "function"
      ? AbortSignal.any([reqSignal, timeoutController.signal])
      : timeoutController.signal;

  if (typeof AbortSignal.any !== "function") {
    if (reqSignal.aborted) {
      timeoutController.abort();
    } else {
      reqSignal.addEventListener("abort", () => timeoutController.abort(), {
        once: true,
      });
    }
  }

  return {
    signal,
    cleanup: () => clearTimeout(timer),
  };
}

function sniffImageMime(buf: Buffer, headerType?: string | null): string {
  const cleanHeader = (headerType || "").split(";")[0].trim().toLowerCase();
  if (cleanHeader.startsWith("image/")) {
    return cleanHeader === "image/jpg" ? "image/jpeg" : cleanHeader;
  }
  if (
    buf.length >= 4 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return "image/png";
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) {
    return "image/jpeg";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf.length >= 4 && buf.subarray(0, 3).toString("ascii") === "GIF") {
    return "image/gif";
  }
  return "image/png";
}

function extFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  return "jpg";
}

async function resolveStaticAssetToDataUrl(urlOrData?: string): Promise<string> {
  const trimmed = (urlOrData || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("data:image/")) {
    return trimmed;
  }
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    assertSafePublicHttpUrl(trimmed);
    return trimmed;
  }

  if (
    trimmed.startsWith("/preset-assets/") ||
    trimmed.startsWith("/test-samples/")
  ) {
    const cleanPath = trimmed.split("?")[0];
    const publicDir = path.resolve(process.cwd(), "public");
    const allowedRoots = [
      path.join(publicDir, "preset-assets") + path.sep,
      path.join(publicDir, "test-samples") + path.sep,
    ];
    const absPath = path.resolve(publicDir, "." + cleanPath);
    if (!allowedRoots.some((root) => absPath.startsWith(root))) {
      throw new InvalidStaticAssetError("非法的本地静态资源路径");
    }
    const buf = await fs.readFile(absPath);
    const ext = path.extname(absPath).toLowerCase();
    const mime =
      ext === ".webp"
        ? "image/webp"
        : ext === ".png"
          ? "image/png"
          : ext === ".gif"
            ? "image/gif"
            : "image/jpeg";
    return `data:${mime};base64,${buf.toString("base64")}`;
  }

  return trimmed;
}

async function fetchSafeExternalImage(
  rawUrl: string,
  reqSignal: AbortSignal,
  timeoutMs: number,
  errorPrefix: string
): Promise<{ buf: Buffer; mime: string }> {
  const safeUrl = assertSafePublicHttpUrl(rawUrl);
  const { signal, cleanup } = createCombinedSignal(reqSignal, timeoutMs);
  try {
    const res = await fetch(safeUrl.toString(), { signal, redirect: "error" });
    if (!res.ok) {
      throw new Error(`${errorPrefix} (HTTP ${res.status})`);
    }
    const headerType = res.headers.get("content-type");
    const cleanHeader = (headerType || "").split(";")[0].trim().toLowerCase();
    if (!cleanHeader.startsWith("image/")) {
      throw new InvalidStaticAssetError("外部图片 URL 响应 Content-Type 非 image/*");
    }
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    const mime = sniffImageMime(buf, headerType);
    return { buf, mime };
  } finally {
    cleanup();
  }
}

async function imageInputToBlob(
  src: string,
  reqSignal: AbortSignal
): Promise<{ blob: Blob; ext: string }> {
  const dataMatch = src.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/i);
  if (dataMatch) {
    const rawMime = dataMatch[1].toLowerCase();
    const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
    const buf = Buffer.from(dataMatch[2].replace(/[\r\n\s]+/g, ""), "base64");
    return {
      blob: new Blob([new Uint8Array(buf)], { type: mime }),
      ext: extFromMime(mime),
    };
  }

  if (src.startsWith("http://") || src.startsWith("https://")) {
    const { buf, mime } = await fetchSafeExternalImage(
      src,
      reqSignal,
      30_000,
      "加载参考图片失败"
    );
    return {
      blob: new Blob([new Uint8Array(buf)], { type: mime }),
      ext: extFromMime(mime),
    };
  }

  throw new InvalidStaticAssetError("不支持的输入图像格式");
}

async function inlineRemoteImageAsDataUrl(
  urlOrData: string,
  reqSignal: AbortSignal
): Promise<string> {
  const trimmed = (urlOrData || "").trim();
  if (!trimmed || trimmed.startsWith("data:image/")) {
    return trimmed;
  }
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    const { buf, mime } = await fetchSafeExternalImage(
      trimmed,
      reqSignal,
      45_000,
      "下载上游生成结果图失败"
    );
    return `data:${mime};base64,${buf.toString("base64")}`;
  }
  return trimmed;
}

type UpstreamAttemptResult =
  | { ok: true; resultUrl: string; protocol: "images" | "chat" }
  | { ok: false; status: number; error: string; rawErrorText: string };

async function callOpenAiImagesUpstream(options: {
  activeModel: string;
  baseUrl: string;
  effectiveKey: string;
  resolvedSource: string;
  resolvedRefs: string[];
  compiled: CompiledGenerationPayload;
  compileInput: CompileGenerationRequest;
  reqSignal: AbortSignal;
}): Promise<UpstreamAttemptResult> {
  const {
    activeModel,
    baseUrl,
    effectiveKey,
    resolvedSource,
    resolvedRefs,
    compiled,
    compileInput,
    reqSignal,
  } = options;

  const inputs = [resolvedSource, ...resolvedRefs].filter(Boolean);
  const { signal, cleanup } = createCombinedSignal(reqSignal, 180_000);

  try {
    let upstreamRes: Response;

    if (inputs.length > 0) {
      const imagesPrompt = buildOpenAiImagesEditPrompt({
        finalPrompt: compiled.finalPrompt,
        hasSource: Boolean(resolvedSource),
        refCount: resolvedRefs.length,
        mode: compileInput.mode,
        isLocalEdit: compileInput.isLocalEdit,
      });

      const fd = new FormData();
      fd.append("model", activeModel);
      fd.append("prompt", imagesPrompt);

      // Critical gateway contract: single image MUST use "image", >=2 images MUST all use "image[]"
      const fieldName = inputs.length === 1 ? "image" : "image[]";
      for (let idx = 0; idx < inputs.length; idx++) {
        const { blob, ext } = await imageInputToBlob(inputs[idx], reqSignal);
        fd.append(fieldName, blob, `input_${idx}.${ext}`);
      }

      upstreamRes = await fetch(`${baseUrl}/images/edits`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${effectiveKey}`,
        },
        signal,
        body: fd,
      });
    } else {
      upstreamRes = await fetch(`${baseUrl}/images/generations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${effectiveKey}`,
        },
        signal,
        body: JSON.stringify({
          model: activeModel,
          prompt: compiled.finalPrompt,
          size: mapRatioToOpenAiSize(compileInput.ratio),
          n: 1,
        }),
      });
    }

    const rawText = await upstreamRes.text();
    if (!upstreamRes.ok) {
      return {
        ok: false,
        status: upstreamRes.status,
        error: extractUpstreamErrorMessage(rawText, upstreamRes.status),
        rawErrorText: rawText,
      };
    }

    let parsed: unknown = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        status: 502,
        error: "上游 Images API 返回了非 JSON 响应",
        rawErrorText: rawText,
      };
    }

    const extracted = extractImageFromOpenAiImagesResponse(parsed);
    if (!extracted) {
      return {
        ok: false,
        status: 502,
        error: "Images API 未返回有效图像数据",
        rawErrorText: rawText,
      };
    }

    const inlinedDataUrl = await inlineRemoteImageAsDataUrl(
      extracted,
      reqSignal
    );
    return {
      ok: true,
      resultUrl: inlinedDataUrl,
      protocol: "images",
    };
  } finally {
    cleanup();
  }
}

async function callChatCompletionsUpstream(options: {
  activeModel: string;
  baseUrl: string;
  effectiveKey: string;
  compiled: CompiledGenerationPayload;
  reqSignal: AbortSignal;
}): Promise<UpstreamAttemptResult> {
  const { activeModel, baseUrl, effectiveKey, compiled, reqSignal } = options;
  const { signal, cleanup } = createCombinedSignal(reqSignal, 180_000);

  try {
    const upstreamRes = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${effectiveKey}`,
      },
      signal,
      body: JSON.stringify({
        model: activeModel,
        messages: compiled.messages,
      }),
    });

    const rawText = await upstreamRes.text();
    if (!upstreamRes.ok) {
      return {
        ok: false,
        status: upstreamRes.status,
        error: extractUpstreamErrorMessage(rawText, upstreamRes.status),
        rawErrorText: rawText,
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
        ok: false,
        status: 502,
        error: "上游网关返回了非 JSON 响应",
        rawErrorText: rawText,
      };
    }

    const extracted = extractImageFromCompletion(data);
    if (!extracted) {
      const rawPreview =
        extractTextFromChoiceContent(data?.choices?.[0]?.message?.content).slice(
          0,
          200
        ) || "空响应";
      return {
        ok: false,
        status: 502,
        error: `模型未返回图像数据，返回内容：${rawPreview}`,
        rawErrorText: rawText,
      };
    }

    const inlinedDataUrl = await inlineRemoteImageAsDataUrl(
      extracted,
      reqSignal
    );
    return {
      ok: true,
      resultUrl: inlinedDataUrl,
      protocol: "chat",
    };
  } finally {
    cleanup();
  }
}

async function executeWithDualProtocol(options: {
  activeModel: string;
  baseUrl: string;
  effectiveKey: string;
  resolvedSource: string;
  resolvedRefs: string[];
  compiled: CompiledGenerationPayload;
  compileInput: CompileGenerationRequest;
  reqSignal: AbortSignal;
  reqId: string;
}): Promise<UpstreamAttemptResult> {
  const { activeModel, reqSignal, reqId } = options;

  if (isOpenAiImagesModel(activeModel)) {
    return callOpenAiImagesUpstream(options);
  }

  const chatResult = await callChatCompletionsUpstream(options);
  if (chatResult.ok || reqSignal.aborted) {
    return chatResult;
  }

  const combinedErrText = `${chatResult.error}\n${chatResult.rawErrorText}`;
  if (shouldRerouteChatErrorToImagesApi(chatResult.status, combinedErrText)) {
    console.info(
      `[kada-proxy:generate:${reqId}] reroute chat->images model=${activeModel} status=${chatResult.status}`
    );
    return callOpenAiImagesUpstream(options);
  }

  return chatResult;
}

function isModelOfflineOrMissingError(status: number, errText: string): boolean {
  if (status === 404 || status === 503) return true;
  return /no access to model|not authorized for model|model_not_found|no available channel|does not exist|unsupported model|无可用渠道|模型不存在|无权访问|没有权限访问/i.test(
    errText
  );
}

async function discoverFirstOnlineImageModel(options: {
  baseUrl: string;
  effectiveKey: string;
  excludeModel: string;
  allowedSet?: Set<string>;
  reqSignal: AbortSignal;
}): Promise<string | null> {
  const {
    baseUrl,
    effectiveKey,
    excludeModel,
    allowedSet,
    reqSignal,
  } = options;
  const { signal, cleanup } = createCombinedSignal(reqSignal, 10_000);
  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${effectiveKey}` },
      signal,
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => ({}));
    const onlineIds = extractAvailableModelIds(json);
    if (onlineIds.length === 0) return null;

    const onlineSet = new Set(onlineIds);
    const preferredOrder = allowedSet
      ? Array.from(allowedSet)
      : BUILTIN_IMAGE_MODELS.map((m) => m.id);
    for (const candidate of preferredOrder) {
      if (candidate !== excludeModel && onlineSet.has(candidate)) {
        return candidate;
      }
    }

    if (allowedSet) {
      return null;
    }

    const otherImageModel = onlineIds.find(
      (id) =>
        id !== excludeModel &&
        (isOpenAiImagesModel(id) || /image/i.test(id))
    );
    return otherImageModel || null;
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

export async function POST(req: NextRequest) {
  try {
    if (req.signal.aborted) {
      return NextResponse.json(
        { success: false, code: "ABORTED", error: "生图请求已取消" },
        { status: 499 }
      );
    }

    const body = (await req.json()) as ProxyGenerateRequestBody;
    const { apiKey, endpoint, accessCode, ...compileInput } = body;

    const serverDefaultBaseUrl = (
      process.env.OPENAI_BASE_URL ||
      DEFAULT_KADA_SETTINGS.endpoint ||
      FALLBACK_UPSTREAM_ENDPOINT
    ).replace(/\/+$/, "");

    const customEndpoint = (endpoint || "").trim().replace(/\/+$/, "");
    const callerKey = (apiKey || "").trim();

    const isUntrustedCustomEndpoint =
      Boolean(customEndpoint) &&
      customEndpoint !== serverDefaultBaseUrl &&
      (!DEFAULT_KADA_SETTINGS.endpoint ||
        customEndpoint !== DEFAULT_KADA_SETTINGS.endpoint);

    if (isUntrustedCustomEndpoint && !callerKey) {
      return NextResponse.json(
        {
          success: false,
          code: "CUSTOM_ENDPOINT_REQUIRES_KEY",
          error: "使用自定义网关地址时必须同时填写对应的 API Key",
        },
        { status: 400 }
      );
    }

    const providedCode = extractProvidedAccessCode(req, accessCode);
    const accessGate = verifyServerAccessCode(providedCode);
    if (!callerKey && accessGate.required && !accessGate.verified) {
      return NextResponse.json(
        {
          success: false,
          code: "ACCESS_CODE_REQUIRED",
          error:
            "线上内置额度受保护：请输入团队访问口令解锁，或填入自有 API Key（BYOK）",
        },
        { status: 401 }
      );
    }

    const baseUrl = callerKey
      ? customEndpoint || serverDefaultBaseUrl
      : serverDefaultBaseUrl;
    const effectiveKey = callerKey || process.env.OPENAI_API_KEY || "";

    if (!effectiveKey) {
      return NextResponse.json(
        {
          success: false,
          code: "NO_API_KEY",
          error:
            "尚未配置 API Key：请在右上角「偏好设置 (⌘,)」中填写接口地址与密钥，或在 .env.local 中配置 OPENAI_API_KEY",
        },
        { status: 400 }
      );
    }

    const resolvedSource = compileInput.sourceDataUrl
      ? await resolveStaticAssetToDataUrl(compileInput.sourceDataUrl)
      : "";

    const rawRefs =
      compileInput.referenceDataUrls && compileInput.referenceDataUrls.length > 0
        ? compileInput.referenceDataUrls
        : compileInput.referenceDataUrl
          ? [compileInput.referenceDataUrl]
          : [];

    const resolvedRefs: string[] = [];
    for (const r of rawRefs.slice(0, 6)) {
      const resolved = await resolveStaticAssetToDataUrl(r);
      if (resolved) resolvedRefs.push(resolved);
    }

    const policy = getServerBuiltinModelPolicy({
      hasCallerKey: Boolean(callerKey),
      accessGateRequired: accessGate.required,
    });
    const enforceBuiltinModelAllowlist = policy.enforceAllowlist;
    const allowedBuiltinSet = policy.allowedBuiltinSet;

    const effectiveCompileInput: CompileGenerationRequest = { ...compileInput };
    const requestedModel = (effectiveCompileInput.modelId || "").trim();
    const isUsingDefaultClientModel =
      !requestedModel || requestedModel === DEFAULT_KADA_SETTINGS.imageModelId;

    if (!callerKey && isUsingDefaultClientModel) {
      if (policy.serverDefaultImageModel) {
        effectiveCompileInput.modelId = policy.serverDefaultImageModel;
      } else if (
        enforceBuiltinModelAllowlist &&
        !allowedBuiltinSet.has(DEFAULT_KADA_SETTINGS.imageModelId)
      ) {
        effectiveCompileInput.modelId = policy.allowedBuiltinModelIds[0];
      }
    }

    const compiled = compileGenerationMessages({
      ...effectiveCompileInput,
      sourceDataUrl: resolvedSource || undefined,
      referenceDataUrl: undefined,
      referenceDataUrls: resolvedRefs,
    });

    if (
      enforceBuiltinModelAllowlist &&
      !allowedBuiltinSet.has(compiled.model)
    ) {
      return NextResponse.json(
        {
          success: false,
          code: "MODEL_NOT_ALLOWED",
          error: `当前共享额度仅开放指定生图模型：${Array.from(
            allowedBuiltinSet
          ).join("、")}（如需调用其他模型请填写自有 API Key）`,
        },
        { status: 400 }
      );
    }

    const reqId = Math.random().toString(36).slice(2, 8);
    const startedAt = Date.now();

    console.info(
      `[kada-proxy:generate:${reqId}] start mode=${compileInput.mode || "image"} model=${compiled.model} protocol=${
        isOpenAiImagesModel(compiled.model) ? "images" : "chat"
      } hasSource=${compiled.hasSource} refs=${compiled.refCount}`
    );

    let executedModel = compiled.model;
    let attempt = await executeWithDualProtocol({
      activeModel: executedModel,
      baseUrl,
      effectiveKey,
      resolvedSource,
      resolvedRefs,
      compiled,
      compileInput: effectiveCompileInput,
      reqSignal: req.signal,
      reqId,
    });

    if (
      !attempt.ok &&
      !req.signal.aborted &&
      isModelOfflineOrMissingError(
        attempt.status,
        `${attempt.error}\n${attempt.rawErrorText}`
      )
    ) {
      const fallbackModel = await discoverFirstOnlineImageModel({
        baseUrl,
        effectiveKey,
        excludeModel: executedModel,
        allowedSet: enforceBuiltinModelAllowlist ? allowedBuiltinSet : undefined,
        reqSignal: req.signal,
      });

      if (
        fallbackModel &&
        !req.signal.aborted &&
        (!enforceBuiltinModelAllowlist || allowedBuiltinSet.has(fallbackModel))
      ) {
        console.warn(
          `[kada-proxy:generate:${reqId}] model_offline_fallback from=${executedModel} to=${fallbackModel}`
        );
        executedModel = fallbackModel;
        attempt = await executeWithDualProtocol({
          activeModel: executedModel,
          baseUrl,
          effectiveKey,
          resolvedSource,
          resolvedRefs,
          compiled,
          compileInput: effectiveCompileInput,
          reqSignal: req.signal,
          reqId,
        });
      }
    }

    if (!attempt.ok) {
      console.error(
        `[kada-proxy:generate:${reqId}] upstream_error model=${executedModel} status=${attempt.status} ms=${
          Date.now() - startedAt
        } msg=${attempt.error}`
      );
      return NextResponse.json(
        {
          success: false,
          model: executedModel,
          error: attempt.error,
        },
        { status: attempt.status >= 400 && attempt.status < 600 ? attempt.status : 502 }
      );
    }

    console.info(
      `[kada-proxy:generate:${reqId}] ok ms=${Date.now() - startedAt} model=${executedModel} protocol=${attempt.protocol}`
    );
    return NextResponse.json({
      success: true,
      resultUrl: attempt.resultUrl,
      model: executedModel,
      finalPrompt: compiled.finalPrompt,
    });
  } catch (err) {
    if (
      req.signal.aborted ||
      (err instanceof Error && err.name === "AbortError")
    ) {
      return NextResponse.json(
        { success: false, code: "ABORTED", error: "生图请求已取消" },
        { status: 499 }
      );
    }
    console.error("[kada-proxy:generate] exception:", err);
    if (err instanceof InvalidStaticAssetError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "生图代理服务异常",
      },
      { status: 500 }
    );
  }
}

export const RESULT_UNKNOWN_HINT =
  "暂未确认是否已出图。可稍等片刻，没有结果再重新生成；如担心重复计费，请把排障编号发给管理员。";

export class UpstreamTimeoutError extends Error {
  constructor(message = "生成等待时间过长，暂未收到结果") {
    super(message);
    this.name = "UpstreamTimeoutError";
  }
}

export type UpstreamEndpointKind = "images" | "chat" | "gemini";

export type UpstreamAttemptResult =
  | {
      ok: true;
      resultUrl: string;
      imageBlob?: Blob;
      imageMime?: string;
      attempts?: number;
      endpoint?: UpstreamEndpointKind;
    }
  | {
      ok: false;
      status: number;
      error: string;
      rawErrorText: string;
      endpoint?: UpstreamEndpointKind;
      attempts?: number;
      retryable?: boolean;
    };

const RETRYABLE_UPSTREAM_STATUSES = new Set([429, 500, 502, 503, 504, 520, 522, 524]);

const CONTENT_POLICY_RE =
  /safety|image_safety|image_prohibited_content|prohibited_content|recitation|block_reason|blocked_reason|content[_\s-]?policy|content\s+not\s+allowed|unsafe|moderation|policy[_\s-]?violation|prohibited|blocked|nsfw|sensitive|违规|敏感|安全审核|内容安全|防护限制|内容政策|违反了?(?:关于|我们)?.*(?:限制|政策|规范)/i;

const MODEL_POOL_UNAVAILABLE_RE =
  /no\s+available\s+(?:gemini|openai|claude|model|upstream)?\s*(?:accounts?|channels?|instances?|providers?|keys?)|no\s+available\s+accounts?|模型不可用|无可用(?:渠道|账号|通道)|model[_\s-]?not[_\s-]?found/i;

const UPSTREAM_TEMP_UNAVAILABLE_RE = /upstream\s+service\s+temporarily\s+unavailable/i;

export function isContentPolicyError(detail?: string, status?: number): boolean {
  return status === 451 || Boolean(detail && CONTENT_POLICY_RE.test(detail));
}

export function isDefinitivePoolExhaustedError(status: number, detail?: string): boolean {
  return (
    (status === 503 || status === 502 || status === 404) &&
    Boolean(detail && MODEL_POOL_UNAVAILABLE_RE.test(detail))
  );
}

export function isModelPoolUnavailableError(status: number, detail?: string): boolean {
  return (
    status === 503 ||
    isDefinitivePoolExhaustedError(status, detail) ||
    (status === 502 && Boolean(detail && UPSTREAM_TEMP_UNAVAILABLE_RE.test(detail)))
  );
}

const PAYLOAD_TOO_LARGE_RE =
  /payload\s+too\s+large|request\s+entity\s+too\s+large|body\s+size|too\s+large|exceeds?\s+.*limit|文件过大|体积过大/i;

const TRANSIENT_NETWORK_CODE_RE =
  /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_ABORTED/i;

export function isRetryableUpstreamStatus(status: number): boolean {
  return RETRYABLE_UPSTREAM_STATUSES.has(status);
}

export function isRetryableNetworkError(error: unknown, reqSignal: AbortSignal): boolean {
  if (reqSignal.aborted) return false;
  if (error instanceof UpstreamTimeoutError) return false;
  if (!(error instanceof Error)) return false;

  const cause = (error as Error & { cause?: unknown }).cause;
  const causeCode =
    cause && typeof cause === "object" && "code" in cause && typeof (cause as { code?: unknown }).code === "string"
      ? (cause as { code: string }).code
      : "";
  const causeMsg = cause instanceof Error ? cause.message : "";
  const combined = `${error.name} ${error.message} ${causeCode} ${causeMsg}`;

  if (TRANSIENT_NETWORK_CODE_RE.test(combined)) return true;
  if (error.name === "TypeError" && /failed to fetch|fetch failed|load failed|network|socket/i.test(error.message)) {
    return true;
  }
  return false;
}

export function sanitizeUpstreamDetail(raw: string, maxLen = 180): string {
  const cleaned = (raw || "")
    .replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, "[image]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|sbk|sbs|sbr|sba1|sbs1)[-_][A-Za-z0-9._-]{8,}\b/gi, "[secret]")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  if (/^上游网关返回错误\s*\(HTTP\s*\d+\)$/i.test(cleaned)) return "";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

export function formatUpstreamFailureResponse(input: {
  upstreamStatus: number;
  baseError: string;
  rawErrorText: string;
  mode?: string;
  modelId: string;
  endpoint?: UpstreamEndpointKind;
  attempts?: number;
}): {
  httpStatus: number;
  userMessage: string;
  telemetryMessage: string;
} {
  const { upstreamStatus, baseError, rawErrorText, mode, modelId, endpoint, attempts = 1 } = input;
  const detail = sanitizeUpstreamDetail(rawErrorText);
  const modeTag = mode || "image";
  const endpointTag = endpoint || "unknown";

  let httpStatus = 502;
  let userMessage = baseError;

  if (upstreamStatus === 451 || CONTENT_POLICY_RE.test(detail)) {
    httpStatus = 422;
    userMessage = detail
      ? `触发上游内容安全审核：${detail}`
      : "触发上游内容安全审核，请调整文案或更换参考图后重试";
  } else if (upstreamStatus === 413 || PAYLOAD_TOO_LARGE_RE.test(detail)) {
    httpStatus = 413;
    userMessage = "传入图片总体积超出上游限制，请减少参考图数量或稍后重试";
  } else if (upstreamStatus === 429) {
    httpStatus = 429;
    userMessage = "上游模型请求繁忙或触发限流（HTTP 429），请稍后重试";
  } else if (upstreamStatus === 504 || upstreamStatus === 524) {
    httpStatus = 504;
    userMessage = `上游生图网关超时（HTTP ${upstreamStatus}），请稍后重试或适当降低清晰度`;
  } else if (upstreamStatus === 400 || upstreamStatus === 422) {
    httpStatus = 422;
    const actionHint =
      detail && /重试|切换|调整|降低|减少/.test(detail)
        ? ""
        : "。可尝试切换其他模型，或调整清晰度、画幅或描述后重试";
    userMessage = detail
      ? `上游模型拒绝了当前参数或素材（HTTP ${upstreamStatus}）：${detail}${actionHint}`
      : `上游模型拒绝了当前参数或素材（HTTP ${upstreamStatus}）${actionHint}`;
  } else if (upstreamStatus >= 500) {
    httpStatus = 502;
    userMessage = detail
      ? `上游模型服务异常（HTTP ${upstreamStatus}）：${detail}`
      : `上游模型服务暂时异常（HTTP ${upstreamStatus}），请稍后重试`;
  } else if (detail && !baseError.includes(detail)) {
    userMessage = `${baseError}：${detail}`;
  }

  const telemetryMessage = [
    `[mode=${modeTag}]`,
    `[model=${modelId}]`,
    `[endpoint=${endpointTag}]`,
    `[upstreamStatus=${upstreamStatus}]`,
    `[attempts=${attempts}]`,
    detail || baseError,
  ].join(" ");

  return { httpStatus, userMessage, telemetryMessage };
}

export async function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

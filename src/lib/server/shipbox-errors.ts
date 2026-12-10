import { randomBytes } from "node:crypto";
import { getAppBuildId } from "@/lib/server/release-notes";
import { getShipboxServerEnv, signServerErrorAuth } from "@/lib/server/shipbox";

export type ServerErrorKind =
  | "unhandled_error"
  | "unhandled_rejection"
  | "http_5xx"
  | "network_fail"
  | "render_crash";

export interface ReportServerErrorInput {
  readonly route: string;
  readonly method?: string;
  readonly status?: number;
  readonly kind?: ServerErrorKind;
  readonly error: unknown;
  readonly errorName?: string;
  readonly messagePrefix?: string;
  readonly requestId?: string;
  readonly actorRole?: string;
}

const MAX_REPORTS_PER_MINUTE = 30;
const WINDOW_MS = 60_000;
const REQUEST_TIMEOUT_MS = 1200;

let windowStartMs = 0;
let windowCount = 0;

export function createRequestId(): string {
  return `req_${randomBytes(6).toString("hex")}`;
}

function consumeRateSlot(nowMs = Date.now()): boolean {
  if (nowMs - windowStartMs >= WINDOW_MS) {
    windowStartMs = nowMs;
    windowCount = 0;
  }
  if (windowCount >= MAX_REPORTS_PER_MINUTE) return false;
  windowCount += 1;
  return true;
}

function redactSensitiveText(input: string, maxLen: number): string {
  const redacted = input
    .replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, "[image-data-url]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|sbk|sbs|sbr|sba1|sbs1)[-_][A-Za-z0-9._-]{8,}\b/g, "[secret]")
    .replace(/([?&](?:token|key|secret|password|authorization|code|session)=)[^&\s]+/gi, "$1[redacted]")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
  return redacted.slice(0, maxLen);
}

function sanitizeRoutePath(rawRoute: string): string {
  const stripped = rawRoute.split("?")[0]?.split("#")[0]?.trim() || "/";
  return stripped.slice(0, 180);
}

function extractErrorFields(
  err: unknown,
  explicitName?: string,
  prefix?: string,
): { errorName: string; message: string; stack?: string } {
  let name = explicitName?.trim() || "Error";
  let rawMessage = "";
  let stack: string | undefined;

  if (err instanceof Error) {
    name = explicitName?.trim() || err.name || "Error";
    rawMessage = err.message || err.name || "Server error";
    stack = typeof err.stack === "string" ? redactSensitiveText(err.stack, 1800) : undefined;
  } else if (typeof err === "string") {
    rawMessage = err;
  } else if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    if (!explicitName && typeof rec.name === "string" && rec.name.trim()) {
      name = rec.name.trim();
    }
    if (typeof rec.message === "string" && rec.message.trim()) {
      rawMessage = rec.message;
    } else if (typeof rec.digest === "string" && rec.digest.trim()) {
      rawMessage = `Next.js digest=${rec.digest}`;
    } else {
      rawMessage = "Unknown server error object";
    }
    if (typeof rec.stack === "string") {
      stack = redactSensitiveText(rec.stack, 1800);
    }
  } else {
    rawMessage = String(err ?? "Unknown server error");
  }

  const combined = prefix ? `${prefix}: ${rawMessage}` : rawMessage;
  return {
    errorName: redactSensitiveText(name, 80) || "Error",
    message: redactSensitiveText(combined, 450) || "Server error",
    stack: stack || undefined,
  };
}

/**
 * Sends a server-side error telemetry event to Shipbox inbox via `sbs1`.
 * Returns a promise that never rejects (safe to await in `onRequestError` or fire-and-forget in route catches).
 */
export async function reportServerErrorAsync(input: ReportServerErrorInput): Promise<void> {
  const env = getShipboxServerEnv();
  if (!env) return;
  if (!consumeRateSlot()) return;

  try {
    const { errorName, message, stack } = extractErrorFields(
      input.error,
      input.errorName,
      input.messagePrefix,
    );
    const payload = {
      appId: env.appId,
      source: "backend",
      kind: input.kind ?? "http_5xx",
      release: getAppBuildId(),
      route: sanitizeRoutePath(input.route),
      ...(input.method ? { method: input.method.toUpperCase().slice(0, 12) } : {}),
      ...(typeof input.status === "number" ? { status: input.status } : {}),
      ...(input.requestId ? { requestId: input.requestId.slice(0, 120) } : {}),
      errorName,
      message,
      ...(stack ? { stack } : {}),
      ...(input.actorRole ? { actorRole: input.actorRole.slice(0, 64) } : {}),
      ts: new Date().toISOString(),
    };
    const rawBody = JSON.stringify(payload);
    const authHeader = signServerErrorAuth(env.reporterSecret, env.appId, rawBody);

    await fetch(`${env.inboxUrl}/v1/errors`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shipbox-Server-Auth": authHeader,
      },
      body: rawBody,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch(() => undefined);
  } catch {
    // Telemetry must never disrupt application responses.
  }
}

export function reportServerError(input: ReportServerErrorInput): void {
  void reportServerErrorAsync(input);
}

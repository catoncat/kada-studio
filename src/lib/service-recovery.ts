export const SERVICE_RESTART_ERROR_CODE = "SERVICE_RESTARTING";
export const SERVICE_RESTART_WAITING_MESSAGE = "服务正在更新重启，恢复后自动继续…";
export const SERVICE_RESTART_RESUMING_MESSAGE = "服务已恢复，正在重新生成…";
export const SERVICE_RESTART_FAILED_MESSAGE = "服务正在更新重启，暂未恢复，请稍后重试";

export interface WaitForServiceHealthyOptions {
  maxWaitMs?: number;
  initialDelayMs?: number;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
  settleMs?: number;
}

const DEFAULT_MAX_WAIT_MS = 45_000;
const DEFAULT_INITIAL_DELAY_MS = 2_500;
const DEFAULT_PROBE_INTERVAL_MS = 2_500;
const DEFAULT_PROBE_TIMEOUT_MS = 4_000;
const DEFAULT_SETTLE_MS = 800;

const RAILWAY_502_MESSAGE_RE = /application failed to respond/i;
const TRANSIENT_NETWORK_MESSAGE_RE =
  /failed to fetch|load failed|networkerror|network request failed|err_connection|econnreset/i;

function createAbortError(message = "请求已取消"): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException(message, "AbortError");
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

export function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return error instanceof Error && error.name === "AbortError";
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function isGatewayRestartResponse(params: {
  status: number;
  data: Record<string, unknown> | null;
  requestId?: string;
}): boolean {
  const { status, data, requestId } = params;
  const rawMessage = typeof data?.message === "string" ? data.message : "";
  if (RAILWAY_502_MESSAGE_RE.test(rawMessage)) {
    return true;
  }
  const isKadaErrorPayload = data?.success === false || Boolean(requestId);
  return (status === 502 || status === 503) && !isKadaErrorPayload;
}

export function isTransientNetworkError(error: unknown, signal?: AbortSignal): boolean {
  if (isAbortLikeError(error, signal)) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  if (error instanceof TypeError) return true;
  return error instanceof Error && TRANSIENT_NETWORK_MESSAGE_RE.test(error.message);
}

async function probeHealthOnce(
  parentSignal: AbortSignal,
  timeoutMs: number
): Promise<boolean> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (parentSignal.aborted) {
    throw createAbortError();
  }
  parentSignal.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch("/api/health", {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const payload: unknown = await response.json().catch(() => null);
    return (
      Boolean(payload) &&
      typeof payload === "object" &&
      (payload as { ok?: unknown }).ok === true
    );
  } catch (error) {
    if (parentSignal.aborted) {
      throw createAbortError();
    }
    void error;
    return false;
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener("abort", onParentAbort);
  }
}

async function runHealthProbeLoop(
  signal: AbortSignal,
  options: Required<WaitForServiceHealthyOptions>
): Promise<boolean> {
  const deadline = Date.now() + options.maxWaitMs;
  await sleepWithAbort(Math.min(options.initialDelayMs, options.maxWaitMs), signal);

  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const healthy = await probeHealthOnce(
      signal,
      Math.min(options.probeTimeoutMs, Math.max(remaining, 1000))
    );
    if (healthy) {
      await sleepWithAbort(options.settleMs, signal);
      return true;
    }
    const afterProbeRemaining = deadline - Date.now();
    if (afterProbeRemaining <= 0) break;
    await sleepWithAbort(Math.min(options.probeIntervalMs, afterProbeRemaining), signal);
  }

  return false;
}

interface SharedHealthProbe {
  controller: AbortController;
  promise: Promise<boolean>;
  waiters: number;
}

let activeSharedProbe: SharedHealthProbe | null = null;

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

export async function waitForServiceHealthy(
  signal?: AbortSignal,
  options?: WaitForServiceHealthyOptions
): Promise<boolean> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const resolved: Required<WaitForServiceHealthyOptions> = {
    maxWaitMs: options?.maxWaitMs ?? DEFAULT_MAX_WAIT_MS,
    initialDelayMs: options?.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS,
    probeIntervalMs: options?.probeIntervalMs ?? DEFAULT_PROBE_INTERVAL_MS,
    probeTimeoutMs: options?.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    settleMs: options?.settleMs ?? DEFAULT_SETTLE_MS,
  };

  if (options) {
    const localController = new AbortController();
    const onAbort = () => localController.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      return await runHealthProbeLoop(localController.signal, resolved);
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }

  if (!activeSharedProbe) {
    const controller = new AbortController();
    const probe: SharedHealthProbe = {
      controller,
      waiters: 0,
      promise: Promise.resolve(false),
    };
    probe.promise = runHealthProbeLoop(controller.signal, resolved)
      .catch(() => false)
      .finally(() => {
        if (activeSharedProbe === probe) {
          activeSharedProbe = null;
        }
      });
    activeSharedProbe = probe;
  }

  const shared = activeSharedProbe;
  shared.waiters += 1;
  try {
    return await raceWithSignal(shared.promise, signal);
  } finally {
    shared.waiters -= 1;
    if (shared.waiters <= 0 && activeSharedProbe === shared) {
      shared.controller.abort();
      activeSharedProbe = null;
    }
  }
}

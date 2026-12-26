/**
 * Cross-browser AbortSignal utilities compatible with older Chromium (e.g. Win7 Chrome 109 /
 * 360 / QQ browsers) and Safari where `AbortSignal.any` (Chrome 116+), `AbortSignal.timeout`
 * (Chrome 103+), or `AbortSignal.prototype.throwIfAborted` (Chrome 100+) may be absent.
 */

export interface ManagedAbortSignal {
  readonly signal: AbortSignal;
  readonly timedOut: () => boolean;
  readonly cleanup: () => void;
}

export function createAbortError(message = "操作已取消"): Error {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

export function throwIfSignalAborted(signal?: AbortSignal | null): void {
  if (!signal?.aborted) return;
  if ("reason" in signal && signal.reason !== undefined) {
    throw signal.reason;
  }
  throw createAbortError();
}

export function createTimeoutAbort(timeoutMs: number): ManagedAbortSignal {
  return combineAbortSignals([], timeoutMs);
}

export function combineAbortSignals(
  signals: ReadonlyArray<AbortSignal | null | undefined>,
  timeoutMs?: number,
): ManagedAbortSignal {
  const controller = new AbortController();
  const activeSignals = signals.filter((s): s is AbortSignal => Boolean(s));
  let didTimeout = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let cleaned = false;

  const listeners: Array<{ target: AbortSignal; handler: () => void }> = [];

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    for (const { target, handler } of listeners) {
      target.removeEventListener("abort", handler);
    }
    listeners.length = 0;
  };

  const abortWith = (reason: unknown, fromTimeout = false) => {
    if (controller.signal.aborted) return;
    if (fromTimeout) didTimeout = true;
    cleanup();
    try {
      controller.abort(reason);
    } catch {
      controller.abort();
    }
  };

  for (const sig of activeSignals) {
    if (sig.aborted) {
      abortWith("reason" in sig && sig.reason !== undefined ? sig.reason : createAbortError());
      return { signal: controller.signal, timedOut: () => didTimeout, cleanup };
    }
    const handler = () => {
      abortWith("reason" in sig && sig.reason !== undefined ? sig.reason : createAbortError());
    };
    sig.addEventListener("abort", handler, { once: true });
    listeners.push({ target: sig, handler });
  }

  if (typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => {
      const err = new Error("请求超时");
      err.name = "TimeoutError";
      abortWith(err, true);
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    timedOut: () => didTimeout,
    cleanup,
  };
}

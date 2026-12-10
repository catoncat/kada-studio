"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Account } from "@/lib/server/accounts";
import type { ShipboxClientConfig } from "@/types/shipbox";

type FeedbackOpenTarget = "sheet" | "history" | "cart" | "mark" | "req";

interface ShipboxWidgetState {
  readonly unreadCount: number;
  readonly cartCount: number;
  readonly threadCount: number;
}

interface ShipboxFeedbackHandle {
  open(target?: FeedbackOpenTarget): Promise<void>;
  close(): void;
  destroy(): void;
  setContext(ctx: { user?: string; role?: string; extra?: Record<string, string> } | undefined): void;
  setReporterAssertion(assertion: string | undefined): void;
  getState(): ShipboxWidgetState;
  subscribe(listener: (state: ShipboxWidgetState) => void): () => void;
}

interface ShipboxFeedbackGlobal {
  mount(options: {
    endpoint: string;
    appId: string;
    ingestKey: string;
    reporterAssertion?: string;
    release?: string;
    errorReporting?: boolean;
    mode?: "pill" | "menu";
    theme?: "auto" | "light" | "dark";
    getContext?: () => { user?: string; role?: string; extra?: Record<string, string> } | undefined;
  }): ShipboxFeedbackHandle;
  open(target?: FeedbackOpenTarget): Promise<void>;
  destroy(): void;
  reportError?(err: unknown, meta?: { kind?: string; route?: string }): void;
}

declare global {
  interface Window {
    ShipboxFeedback?: ShipboxFeedbackGlobal;
  }
}

interface ShipboxFeedbackContextValue {
  readonly enabled: boolean;
  readonly ready: boolean;
  readonly unreadCount: number;
  readonly cartCount: number;
  readonly openFeedback: (target?: FeedbackOpenTarget) => void;
}

const DEFAULT_VALUE: ShipboxFeedbackContextValue = {
  enabled: false,
  ready: false,
  unreadCount: 0,
  cartCount: 0,
  openFeedback: () => {},
};

const ShipboxFeedbackContext = createContext<ShipboxFeedbackContextValue>(DEFAULT_VALUE);

const ASSERTION_REFRESH_THRESHOLD_SEC = 12 * 3600;
const REFRESH_COOLDOWN_MS = 30_000;

let scriptLoadPromise: Promise<void> | null = null;
let loadedScriptUrl = "";

function ensureWidgetScript(inboxUrl: string): Promise<void> {
  const scriptUrl = `${inboxUrl.replace(/\/+$/, "")}/widget.js`;
  if (typeof window !== "undefined" && window.ShipboxFeedback) {
    return Promise.resolve();
  }
  if (scriptLoadPromise && loadedScriptUrl === scriptUrl) {
    return scriptLoadPromise;
  }

  loadedScriptUrl = scriptUrl;
  scriptLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-shipbox-script="kada"]');
    if (existing) {
      if (window.ShipboxFeedback) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("widget load failed")), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.dataset.shipboxScript = "kada";
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => {
      scriptLoadPromise = null;
      reject(new Error("widget load failed"));
    }, { once: true });
    document.head.appendChild(script);
  });
  return scriptLoadPromise;
}

export function ShipboxFeedbackProvider({
  config,
  account,
  workspace,
  children,
}: {
  config: ShipboxClientConfig | null;
  account: Account;
  workspace?: string;
  children: React.ReactNode;
}) {
  const [ready, setReady] = useState(false);
  const [counts, setCounts] = useState<{ unreadCount: number; cartCount: number }>({
    unreadCount: 0,
    cartCount: 0,
  });

  const handleRef = useRef<ShipboxFeedbackHandle | null>(null);
  const assertionExpRef = useRef<number>(config?.assertionExp ?? 0);
  const lastRefreshMsRef = useRef<number>(0);
  const contextRef = useRef<{ user: string; role: string; extra?: Record<string, string> }>({
    user: account.username,
    role: account.role,
    ...(workspace ? { extra: { workspace } } : {}),
  });

  useEffect(() => {
    const nextCtx = {
      user: account.username,
      role: account.role,
      ...(workspace ? { extra: { workspace } } : {}),
    };
    contextRef.current = nextCtx;
    handleRef.current?.setContext(nextCtx);
  }, [account.username, account.role, workspace]);

  useEffect(() => {
    if (!config) return;
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    assertionExpRef.current = config.assertionExp;

    const refreshAssertionIfNeeded = async () => {
      const nowSec = Date.now() / 1000;
      if (assertionExpRef.current - nowSec > ASSERTION_REFRESH_THRESHOLD_SEC) return;
      if (Date.now() - lastRefreshMsRef.current < REFRESH_COOLDOWN_MS) return;
      lastRefreshMsRef.current = Date.now();
      try {
        const res = await fetch("/api/feedback-session", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { config?: ShipboxClientConfig | null };
        if (cancelled || !data.config?.reporterAssertion) return;
        assertionExpRef.current = data.config.assertionExp;
        handleRef.current?.setReporterAssertion(data.config.reporterAssertion);
      } catch {
        // Ignore transient network failures
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshAssertionIfNeeded();
      }
    };

    ensureWidgetScript(config.inboxUrl)
      .then(() => {
        if (cancelled || !window.ShipboxFeedback) return;
        const handle = window.ShipboxFeedback.mount({
          endpoint: config.inboxUrl,
          appId: config.appId,
          ingestKey: config.ingestKey,
          reporterAssertion: config.reporterAssertion,
          release: config.release,
          errorReporting: true,
          mode: "menu",
          theme: "dark",
          getContext: () => contextRef.current,
        });
        handleRef.current = handle;
        setReady(true);
        unsubscribe = handle.subscribe((state) => {
          if (cancelled) return;
          setCounts((prev) =>
            prev.unreadCount === state.unreadCount && prev.cartCount === state.cartCount
              ? prev
              : { unreadCount: state.unreadCount, cartCount: state.cartCount },
          );
        });
      })
      .catch(() => {
        if (!cancelled) setReady(false);
      });

    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unsubscribe?.();
      handleRef.current?.destroy();
      handleRef.current = null;
      setReady(false);
      setCounts({ unreadCount: 0, cartCount: 0 });
    };
  }, [config]);

  const openFeedback = useCallback((target: FeedbackOpenTarget = "sheet") => {
    if (handleRef.current) {
      void handleRef.current.open(target);
      return;
    }
    void window.ShipboxFeedback?.open(target);
  }, []);

  const value = useMemo<ShipboxFeedbackContextValue>(
    () => ({
      enabled: Boolean(config),
      ready,
      unreadCount: counts.unreadCount,
      cartCount: counts.cartCount,
      openFeedback,
    }),
    [config, ready, counts.unreadCount, counts.cartCount, openFeedback],
  );

  return (
    <ShipboxFeedbackContext.Provider value={value}>
      {children}
    </ShipboxFeedbackContext.Provider>
  );
}

export function useShipboxFeedback(): ShipboxFeedbackContextValue {
  return useContext(ShipboxFeedbackContext);
}

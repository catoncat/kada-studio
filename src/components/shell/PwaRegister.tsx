"use client";

import { useEffect, useSyncExternalStore } from "react";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of listeners) fn();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getPromptSnapshot(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}

function getServerSnapshot(): BeforeInstallPromptEvent | null {
  return null;
}

export function isRunningStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    nav.standalone === true
  );
}

export function usePwaInstallPrompt(): {
  readonly canInstall: boolean;
  readonly triggerInstall: () => Promise<boolean>;
} {
  const promptEvent = useSyncExternalStore(subscribe, getPromptSnapshot, getServerSnapshot);
  const canInstall = Boolean(promptEvent) && !isRunningStandalone();

  const triggerInstall = async (): Promise<boolean> => {
    const active = deferredPrompt;
    if (!active) return false;
    deferredPrompt = null;
    notifyListeners();
    try {
      await active.prompt();
      const choice = await active.userChoice;
      return choice.outcome === "accepted";
    } catch {
      return false;
    }
  };

  return { canInstall, triggerInstall };
}

export function PwaRegister() {
  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      deferredPrompt = event as BeforeInstallPromptEvent;
      notifyListeners();
    };
    const onInstalled = () => {
      deferredPrompt = null;
      notifyListeners();
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);

    if (
      process.env.NODE_ENV === "production" &&
      "serviceWorker" in navigator &&
      window.isSecureContext
    ) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  return null;
}

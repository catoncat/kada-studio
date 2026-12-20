"use client";

import { useCallback, useSyncExternalStore } from "react";

export type ShiguangUiTheme = "dark" | "light";

const STORAGE_KEY = "kada:shiguang-ui-theme";
const CHANGE_EVENT = "kada:shiguang-ui-theme-change";

function readStoredTheme(): ShiguangUiTheme {
  if (typeof window === "undefined") return "dark";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function subscribeTheme(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => onStoreChange();
  window.addEventListener("storage", handler);
  window.addEventListener(CHANGE_EVENT, handler);
  return () => {
    window.removeEventListener("storage", handler);
    window.removeEventListener(CHANGE_EVENT, handler);
  };
}

function getServerThemeSnapshot(): ShiguangUiTheme {
  return "dark";
}

export function useShiguangUiTheme(): {
  readonly uiTheme: ShiguangUiTheme;
  readonly setUiTheme: (next: ShiguangUiTheme) => void;
  readonly toggleUiTheme: () => void;
} {
  const uiTheme = useSyncExternalStore(
    subscribeTheme,
    readStoredTheme,
    getServerThemeSnapshot,
  );

  const setUiTheme = useCallback((next: ShiguangUiTheme) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      window.dispatchEvent(new Event(CHANGE_EVENT));
    } catch {
      // Ignore storage write errors in restricted browsing modes
    }
  }, []);

  const toggleUiTheme = useCallback(() => {
    setUiTheme(readStoredTheme() === "dark" ? "light" : "dark");
  }, [setUiTheme]);

  return { uiTheme, setUiTheme, toggleUiTheme };
}

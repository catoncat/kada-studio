import { useSyncExternalStore } from "react";

export function normalizeHexColor(raw: string): string | null {
  const clean = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const expanded = clean
      .split("")
      .map((ch) => ch + ch)
      .join("");
    return `#${expanded.toUpperCase()}`;
  }
  return null;
}

interface EyeDropperResult {
  readonly sRGBHex: string;
}

interface EyeDropperConstructor {
  new (): { open(): Promise<EyeDropperResult> };
}

export function isEyeDropperSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as Window & { EyeDropper?: EyeDropperConstructor }).EyeDropper === "function"
  );
}

const noopSubscribe = () => () => {};

export function useEyeDropperSupported(): boolean {
  return useSyncExternalStore(noopSubscribe, isEyeDropperSupported, () => false);
}

export async function pickColorWithEyeDropper(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  const Ctor = (window as Window & { EyeDropper?: EyeDropperConstructor }).EyeDropper;
  if (typeof Ctor !== "function") return null;
  try {
    const dropper = new Ctor();
    const res = await dropper.open();
    return normalizeHexColor(res.sRGBHex);
  } catch {
    return null;
  }
}

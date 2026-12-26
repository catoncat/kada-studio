"use client";

import React, { useEffect, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { toast } from "sonner";

const POLL_INTERVAL_MS = 60_000;
const MIN_CHECK_GAP_MS = 8_000;

export interface AppUpdateBannerProps {
  initialBuildId: string;
  onBeforeReload?: () => Promise<void> | void;
  onOpenReleaseNotes?: () => void;
  brandName?: string;
}

export function AppUpdateBanner({
  initialBuildId,
  onBeforeReload,
  onOpenReleaseNotes,
  brandName = "KADA Studio",
}: AppUpdateBannerProps) {
  const [availableBuildId, setAvailableBuildId] = useState<string | null>(null);
  const [dismissedBuildId, setDismissedBuildId] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const lastCheckMsRef = useRef<number>(0);

  useEffect(() => {
    if (!initialBuildId || initialBuildId === "dev") return;
    let cancelled = false;

    const checkVersion = async () => {
      const now = Date.now();
      if (now - lastCheckMsRef.current < MIN_CHECK_GAP_MS) return;
      lastCheckMsRef.current = now;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { buildId?: string };
        const nextBuildId = typeof data.buildId === "string" ? data.buildId.trim() : "";
        if (!cancelled && nextBuildId && nextBuildId !== "dev" && nextBuildId !== initialBuildId) {
          setAvailableBuildId(nextBuildId);
        }
      } catch {
        // Ignore transient offline errors
      }
    };

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void checkVersion();
      }
    }, POLL_INTERVAL_MS);

    const onWake = () => {
      if (document.visibilityState === "visible") {
        void checkVersion();
      }
    };

    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [initialBuildId]);

  if (!availableBuildId || dismissedBuildId === availableBuildId) return null;

  const handleReload = async () => {
    if (reloading) return;
    setReloading(true);
    try {
      await onBeforeReload?.();
    } catch (error) {
      console.warn("[AppUpdateBanner] onBeforeReload failed:", error);
      setReloading(false);
      toast.error("当前制作单尚未保存成功，已取消自动刷新，请先检查或重试保存");
      return;
    }
    window.location.reload();
  };

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseDown={(e) => e.preventDefault()}
      className="flex h-[28px] shrink-0 items-center justify-between border-b border-[#C89352]/35 bg-[#201C16] px-3 text-[11px] text-[#E4D5BE] select-none"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#C89352]" />
        <span className="truncate">
          {brandName} 已发布新版本，当前任务不受影响，可随时刷新启用。
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {onOpenReleaseNotes && (
          <button
            type="button"
            onClick={onOpenReleaseNotes}
            className="text-[11px] text-[#C89352] hover:text-[#E4B87E] underline-offset-2 hover:underline"
          >
            更新内容
          </button>
        )}
        <button
          type="button"
          disabled={reloading}
          onClick={() => void handleReload()}
          className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#C89352]/65 bg-[#C89352]/20 px-2 text-[11px] font-medium text-[#F4CE98] hover:bg-[#C89352]/30 disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${reloading ? "animate-spin" : ""}`} />
          <span>{reloading ? "正在刷新…" : "立即刷新"}</span>
        </button>
        <button
          type="button"
          onClick={() => setDismissedBuildId(availableBuildId)}
          aria-label="稍后提醒"
          title="稍后提醒"
          className="inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#A89A84] hover:bg-[#2C261E] hover:text-[#F0F0F4]"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

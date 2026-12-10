"use client";

import { useEffect } from "react";

export default function AppError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    try {
      window.ShipboxFeedback?.reportError?.(error, {
        kind: "render_crash",
        route: window.location.pathname,
      });
    } catch {
      // Ignore reporting failure
    }
  }, [error]);

  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String((error as { digest?: unknown }).digest ?? "")
      : "";

  return (
    <div className="flex h-full min-h-[60vh] flex-1 items-center justify-center bg-[#131315] p-6 text-[#E4E4E8]">
      <div className="w-full max-w-md rounded-[3px] border border-[#36363B] bg-[#1B1B1D] p-6 shadow-[0_14px_38px_rgba(0,0,0,0.55)]">
        <p className="text-[11px] font-medium tracking-[0.12em] text-[#C89352]">
          KADA STUDIO
        </p>
        <h2 className="mt-1.5 text-[16px] font-semibold text-[#F0F0F4]">
          当前页面渲染出现异常
        </h2>
        <p className="mt-2 text-[12px] leading-[1.6] text-[#9E9EA6]">
          异常已自动记录。你可以点击「重试恢复」，或刷新页面继续当前客单工作（本地缓存的客片与设置不会丢失）。
        </p>
        {digest && (
          <p className="dcc-mono mt-2.5 text-[11px] text-[#686870]">
            错误追踪号：{digest}
          </p>
        )}
        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => retry()}
            className="inline-flex h-8 items-center rounded-[2px] border border-[#C89352] bg-[#C89352] px-3 text-[12px] font-medium text-[#131315] hover:bg-[#D4A162]"
          >
            重试恢复
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex h-8 items-center rounded-[2px] border border-[#36363B] bg-[#242428] px-3 text-[12px] text-[#E4E4E8] hover:bg-[#2C2C31]"
          >
            刷新页面
          </button>
        </div>
      </div>
    </div>
  );
}

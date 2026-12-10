"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    const errObj = error instanceof Error ? error : null;
    const digest =
      typeof error === "object" && error !== null && "digest" in error
        ? String((error as { digest?: unknown }).digest ?? "")
        : "";
    const payload = {
      route: typeof window !== "undefined" ? window.location.pathname : "/",
      errorName: errObj?.name || "GlobalRenderError",
      message: errObj?.message || (digest ? `digest=${digest}` : String(error ?? "Global error")),
      stack: errObj?.stack?.slice(0, 1800),
    };
    fetch("/api/client-error", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => undefined);
  }, [error]);

  return (
    <html lang="zh-CN" className="dark">
      <head>
        <title>KADA Studio · 页面恢复</title>
      </head>
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#131315",
          color: "#E4E4E8",
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
          fontSize: "13px",
          padding: "24px",
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: "420px",
            backgroundColor: "#1B1B1D",
            border: "1px solid #36363B",
            borderRadius: "3px",
            padding: "24px",
            boxShadow: "0 14px 38px rgba(0, 0, 0, 0.55)",
          }}
        >
          <div
            style={{
              fontSize: "11px",
              fontWeight: 600,
              letterSpacing: "0.12em",
              color: "#C89352",
            }}
          >
            KADA STUDIO
          </div>
          <h2 style={{ margin: "8px 0 0", fontSize: "16px", color: "#F0F0F4" }}>
            工作台遇到未预期错误
          </h2>
          <p style={{ margin: "10px 0 0", color: "#9E9EA6", lineHeight: 1.6 }}>
            错误日志已尝试上报。请点击重试或刷新页面恢复工作台。
          </p>
          <div style={{ marginTop: "20px", display: "flex", gap: "8px" }}>
            <button
              type="button"
              onClick={() => retry()}
              style={{
                height: "32px",
                padding: "0 12px",
                borderRadius: "2px",
                border: "1px solid #C89352",
                backgroundColor: "#C89352",
                color: "#131315",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              重试恢复
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                height: "32px",
                padding: "0 12px",
                borderRadius: "2px",
                border: "1px solid #36363B",
                backgroundColor: "#242428",
                color: "#E4E4E8",
                cursor: "pointer",
              }}
            >
              刷新页面
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}

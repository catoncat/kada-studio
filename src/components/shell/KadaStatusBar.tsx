"use client";

import React from "react";
import { useKadaStore } from "@/store/kada-store";
import { formatModelDisplayName } from "@/types/kada";

export function KadaStatusBar() {
  const {
    settings,
    gatewayStatus,
    watchFolderActive,
    outputDirHandle,
    setSettingsOpen,
  } = useKadaStore();

  const modeLabel = settings.apiMode === "direct" ? "直连" : "代理";
  const needsAccessUnlock = Boolean(
    gatewayStatus?.accessCodeRequired &&
      !gatewayStatus?.accessCodeVerified &&
      !settings.apiKey.trim()
  );
  const latencyText =
    gatewayStatus.latencyMs !== null ? `${gatewayStatus.latencyMs}ms` : null;

  return (
    <footer className="flex h-[22px] shrink-0 items-center justify-between border-t border-[#0B0B0C] bg-[#151517] px-2.5 text-[11px] text-[#7E7E86] select-none">
      {/* Left telemetry segments */}
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        {needsAccessUnlock ? (
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="点击输入团队访问口令或自填 API Key"
            className="dcc-mono whitespace-nowrap text-[#E5B567] hover:text-[#F0C87D] transition-colors"
          >
            模式: 代理 (待口令解锁 ⌘,)
          </button>
        ) : (
          <span className="dcc-mono whitespace-nowrap">
            模式: {modeLabel}
          </span>
        )}

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title={`当前生图模型: ${settings.imageModelId} · 点击打开偏好设置 (⌘,)`}
          className="dcc-mono flex items-center gap-1.5 truncate hover:text-[#DCDCE0] transition-colors"
        >
          <span className="truncate">
            模型: {formatModelDisplayName(settings.imageModelId)}
          </span>
          {latencyText && (
            <span
              className={
                gatewayStatus.ok ? "text-[#9E9EA6]" : "text-[#C88488]"
              }
            >
              {latencyText}
            </span>
          )}
        </button>

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <span className="dcc-mono whitespace-nowrap">
          热目录: {watchFolderActive ? "监听中" : "未启用"}
        </span>

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <span className="dcc-mono truncate max-w-[180px]">
          输出: {outputDirHandle ? outputDirHandle.name : "浏览器下载"}
        </span>
      </div>

      {/* Right shortcut quick-reference */}
      <div className="hidden lg:flex shrink-0 items-center pl-4">
        <span className="dcc-mono whitespace-nowrap text-[11px] text-[#686870]">
          Alt+1~5 切工序  ·  G 网格  ·  E 单张  ·  \ 对比  ·  F 擦脸  ·  ⌘, 设置
        </span>
      </div>
    </footer>
  );
}

"use client";

import React from "react";
import { useKadaStore } from "@/store/kada-store";

export function KadaStatusBar() {
  const { settings, gatewayStatus, watchFolderActive, outputDirHandle } =
    useKadaStore();

  const modeLabel = settings.apiMode === "direct" ? "直连" : "代理";
  const latencyText =
    gatewayStatus.latencyMs !== null ? `${gatewayStatus.latencyMs}ms` : null;

  return (
    <footer className="flex h-[22px] shrink-0 items-center justify-between border-t border-[#0B0B0C] bg-[#151517] px-2.5 text-[11px] text-[#7E7E86] select-none">
      {/* Left telemetry segments */}
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <span className="dcc-mono whitespace-nowrap">
          模式: {modeLabel}
        </span>

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <span className="dcc-mono flex items-center gap-1.5 truncate">
          <span className="truncate">模型: {settings.imageModelId}</span>
          {latencyText && (
            <span
              className={
                gatewayStatus.ok ? "text-[#9E9EA6]" : "text-[#C88488]"
              }
            >
              {latencyText}
            </span>
          )}
        </span>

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

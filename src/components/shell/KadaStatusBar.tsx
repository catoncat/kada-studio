"use client";

import React from "react";
import { formatImageSizeLabel } from "@/lib/image-output";
import { useKadaStore } from "@/store/kada-store";

export function KadaStatusBar() {
  const {
    settings,
    managedModels,
    watchFolderActive,
    outputDirHandle,
    setSettingsOpen,
  } = useKadaStore();

  const imageModel = managedModels.find(
    (model) => model.kind === "image" && model.modelId === settings.imageModelId
  );
  const specLabel = settings.imageOutputSize
    ? formatImageSizeLabel(settings.imageOutputSize)
    : `${settings.resolution} 自动比例`;
  const formatLabel =
    settings.outputFormat === "png"
      ? "PNG 无损"
      : settings.outputFormat.toUpperCase();

  return (
    <footer className="flex h-[22px] shrink-0 items-center justify-between border-t border-[#0B0B0C] bg-[#151517] px-2.5 text-[11px] text-[#7E7E86] select-none">
      {/* Left telemetry segments */}
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <span className="dcc-mono whitespace-nowrap">模式: 团队工作台</span>

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="生图模型 · 打开偏好设置 (⌘,)"
          className="dcc-mono flex items-center gap-1.5 truncate hover:text-[#DCDCE0] transition-colors"
        >
          <span className="truncate">
            模型: {imageModel?.name || "未配置"}
          </span>
        </button>

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="当前默认输出清晰度与导出格式 · 点击调整偏好设置 (⌘,)"
          className="dcc-mono whitespace-nowrap hover:text-[#DCDCE0] transition-colors"
        >
          规格: {specLabel} · {formatLabel}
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

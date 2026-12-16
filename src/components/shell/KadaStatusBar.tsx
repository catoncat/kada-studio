"use client";

import React from "react";
import { toast } from "sonner";
import { formatImageSizeLabel } from "@/lib/image-output";
import { useModifierLabels } from "@/lib/multi-select";
import { useKadaStore } from "@/store/kada-store";

export function KadaStatusBar() {
  const {
    settings,
    managedModels,
    watchFolderActive,
    outputDirHandle,
    outputDirPermission,
    lastAutoSaveInfo,
    requestOutputDirectoryPermission,
    setSettingsOpen,
  } = useKadaStore();
  const modLabels = useModifierLabels();

  const imageModel = managedModels.find(
    (model) => model.kind === "image" && model.modelId === settings.imageModelId
  );
  const specLabel = settings.imageOutputSize
    ? formatImageSizeLabel(settings.imageOutputSize)
    : settings.ratio && settings.ratio !== "auto"
      ? `${settings.resolution} ${settings.ratio}`
      : `${settings.resolution} 自动比例`;
  const formatLabel =
    settings.outputFormat === "jpg"
      ? "JPG 高清"
      : settings.outputFormat === "png"
        ? "PNG 无损"
        : settings.outputFormat.toUpperCase();

  const isAutoSaveActive =
    Boolean(outputDirHandle) &&
    settings.autoSaveToDisk &&
    outputDirPermission === "granted";
  const needsOutputAuth =
    Boolean(outputDirHandle) &&
    (outputDirPermission === "prompt" || outputDirPermission === "denied");

  const handleOutputStatusClick = async () => {
    if (needsOutputAuth && outputDirHandle) {
      const granted = await requestOutputDirectoryPermission();
      if (granted) {
        toast.success(`已恢复本地输出目录写入授权：${outputDirHandle.name}`);
        return;
      }
      toast.warning("未获得目录写入授权，可在偏好设置中重新选择本地输出目录");
    }
    setSettingsOpen(true);
  };

  const outputTooltip = !outputDirHandle
    ? outputDirPermission === "unsupported"
      ? "当前浏览器不支持直接写入本机文件夹（建议 Chrome / Edge），点击查看说明与偏好设置"
      : "点击指定本机输出目录，生图完成后自动按子文件夹归类落盘"
    : needsOutputAuth
      ? `本地目录「${outputDirHandle.name}」需要重新授权写入，点击立即恢复`
      : settings.autoSaveToDisk
        ? `生图完成后自动归类写入「${lastAutoSaveInfo?.lastRelativeDir || outputDirHandle.name}」${
            lastAutoSaveInfo?.savedCount
              ? ` · 本次已自动落盘 ${lastAutoSaveInfo.savedCount} 张`
              : ""
          }`
        : `已挂载「${outputDirHandle.name}」（自动落盘已暂停，点击打开偏好设置）`;

  return (
    <footer className="flex h-[22px] shrink-0 items-center justify-between border-t border-[#0B0B0C] bg-[#151517] px-2.5 text-[11px] text-[#7E7E86] select-none">
      {/* Left telemetry segments */}
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <span className="dcc-mono whitespace-nowrap">模式: 团队工作台</span>

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title={`生图模型 · 打开偏好设置 (${modLabels.settings})`}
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
          title={`当前默认输出清晰度与导出格式 · 点击调整偏好设置 (${modLabels.settings})`}
          className="dcc-mono whitespace-nowrap hover:text-[#DCDCE0] transition-colors"
        >
          规格: {specLabel} · {formatLabel}
        </button>

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="热文件夹自动导入客片 · 点击配置"
          className="dcc-mono whitespace-nowrap hover:text-[#DCDCE0] transition-colors"
        >
          热目录: {watchFolderActive ? "监听中" : "未启用"}
        </button>

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <button
          type="button"
          onClick={() => void handleOutputStatusClick()}
          title={outputTooltip}
          data-testid="status-output-dir"
          className={`dcc-mono inline-flex items-center gap-1.5 truncate max-w-[260px] transition-colors ${
            needsOutputAuth
              ? "text-[#E8BA7E] hover:text-[#FCE0B8]"
              : isAutoSaveActive
                ? "text-[#8AD2A8] hover:text-[#B8F0CE]"
                : "hover:text-[#DCDCE0]"
          }`}
        >
          {(isAutoSaveActive || needsOutputAuth) && (
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                needsOutputAuth ? "bg-[#E8BA7E]" : "bg-[#58C48B]"
              }`}
            />
          )}
          <span className="truncate">
            {outputDirHandle
              ? needsOutputAuth
                ? `输出: ${outputDirHandle.name} · 待授权`
                : settings.autoSaveToDisk
                  ? `自动落盘: ${outputDirHandle.name}${
                      lastAutoSaveInfo?.savedCount
                        ? ` (${lastAutoSaveInfo.savedCount})`
                        : ""
                    }`
                  : `输出: ${outputDirHandle.name} (手动)`
              : outputDirPermission === "unsupported"
                ? "输出: 浏览器下载"
                : "输出: 浏览器下载 · 设本地目录"}
          </span>
        </button>
      </div>

      {/* Right shortcut quick-reference */}
      <div className="hidden lg:flex shrink-0 items-center pl-4">
        <span className="dcc-mono whitespace-nowrap text-[11px] text-[#686870]">
          Alt+1~6 切工序  ·  Shift/{modLabels.primary} 多选  ·  {modLabels.selectAll} 全选  ·  G 网格  ·  \ 对比  ·  F 擦脸  ·  {modLabels.settings} 设置
        </span>
      </div>
    </footer>
  );
}

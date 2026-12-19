"use client";

import React from "react";
import { toast } from "sonner";
import { formatImageSizeLabel } from "@/lib/image-output";
import { isAutoImageModelId, resolveImageModelForSpec } from "@/lib/model-routing";
import {
  formatAutoSaveFolderPath,
  formatAutoSaveSubdirLabel,
} from "@/lib/idb";
import { useModifierLabels } from "@/lib/multi-select";
import { useKadaStore } from "@/store/kada-store";

export function KadaStatusBar() {
  const {
    orderName,
    activeWorkspace,
    settings,
    managedModels,
    watchDirHandle,
    watchFolderActive,
    outputDirHandle,
    outputDirPermission,
    lastAutoSaveInfo,
    requestOutputDirectoryPermission,
    setSettingsOpen,
  } = useKadaStore();
  const modLabels = useModifierLabels();

  const isAutoModel = isAutoImageModelId(settings.imageModelId);
  const imageModel = resolveImageModelForSpec({
    requestedModelId: settings.imageModelId,
    resolution: settings.resolution,
    ratio: settings.ratio,
    models: managedModels,
  });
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

  const subdirLabel = formatAutoSaveSubdirLabel(
    settings.autoSaveSubfolderMode,
    orderName,
    activeWorkspace
  );
  const savePathLabel = outputDirHandle
    ? formatAutoSaveFolderPath(
        outputDirHandle.name,
        settings.autoSaveSubfolderMode,
        orderName,
        activeWorkspace
      )
    : "";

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
        toast.success(`已恢复写入授权，成片将自动存入「${savePathLabel}」`);
        return;
      }
      toast.warning("未获得目录写入授权，可在偏好设置中重新选择文件夹");
    }
    setSettingsOpen(true);
  };

  const outputTooltip = !outputDirHandle
    ? outputDirPermission === "unsupported"
      ? "当前浏览器不支持直接写入本机文件夹（建议 Chrome / Edge），点击查看说明与偏好设置"
      : `点击选择原图/输出文件夹，成片自动存入里面的「${subdirLabel || "特效"}」`
    : needsOutputAuth
      ? `文件夹「${savePathLabel}」需要重新授权写入，点击立即恢复`
      : settings.autoSaveToDisk
        ? `成片完成后自动存入「${lastAutoSaveInfo?.lastRelativeDir || savePathLabel}」${
            lastAutoSaveInfo?.savedCount
              ? ` · 本次已自动保存 ${lastAutoSaveInfo.savedCount} 张`
              : ""
          }`
        : `已关联「${savePathLabel}」（自动保存已暂停，点击打开偏好设置）`;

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
            模型: {imageModel ? (isAutoModel ? `自动 · ${imageModel.name}` : imageModel.name) : "未配置"}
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

        {watchFolderActive && watchDirHandle && (
          <>
            <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title={`正在监听「${watchDirHandle.name}」新增照片并自动存入「${subdirLabel || "当前目录"}」`}
              className="dcc-mono whitespace-nowrap text-[#8AD2A8] hover:text-[#B8F0CE] transition-colors"
            >
              监听中: {watchDirHandle.name}
            </button>
          </>
        )}

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <button
          type="button"
          onClick={() => void handleOutputStatusClick()}
          title={outputTooltip}
          data-testid="status-output-dir"
          className={`dcc-mono inline-flex items-center gap-1.5 truncate max-w-[300px] transition-colors ${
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
                ? `待授权: ${savePathLabel}`
                : settings.autoSaveToDisk
                  ? `自动存: ${savePathLabel}${
                      lastAutoSaveInfo?.savedCount
                        ? ` (${lastAutoSaveInfo.savedCount})`
                        : ""
                    }`
                  : `已关联: ${savePathLabel} (暂停)`
              : outputDirPermission === "unsupported"
                ? "保存: 浏览器下载"
                : `自动存: 未选文件夹（设${subdirLabel || "特效"}目录）`}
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

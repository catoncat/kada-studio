"use client";

import React from "react";
import { toast } from "sonner";
import { formatImageSizeLabel } from "@/lib/image-output";
import { formatModelImagePrice, isAutoImageModelId, resolveImageModelForSpec } from "@/lib/model-routing";
import { formatAutoSaveFolderPath } from "@/lib/idb";
import { useModifierLabels } from "@/lib/multi-select";
import { useKadaStore } from "@/store/kada-store";

export function KadaStatusBar() {
  const {
    orderName,
    activeWorkspace,
    settings,
    managedModels,
    rawPool,
    deliverables,
    scratchDeliverables,
    jobs,
    watchFolderActive,
    outputDirHandle,
    outputDirPermission,
    lastAutoSaveInfo,
    ensureOrderWritePermission,
    openOrderFolder,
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
  const preferredModel = isAutoModel
    ? resolveImageModelForSpec({
        requestedModelId: settings.imageModelId,
        resolution: settings.resolution,
        ratio: settings.ratio,
        models: managedModels.map((m) => ({ ...m, coolingDown: false })),
      })
    : undefined;
  const isFallbackActive = Boolean(
    isAutoModel && imageModel && preferredModel && preferredModel.modelId !== imageModel.modelId,
  );
  const modelPrice = formatModelImagePrice(imageModel?.pricePerImageMicroCny);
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

  const displayOrderName = orderName || outputDirHandle?.name || "";
  const savePathLabel = outputDirHandle
    ? formatAutoSaveFolderPath(
        outputDirHandle.name,
        settings.autoSaveSubfolderMode,
        displayOrderName,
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
  const runningJobs = jobs.filter(
    (j) => j.status === "queued" || j.status === "processing"
  ).length;

  const handleOutputStatusClick = async () => {
    if (!outputDirHandle) {
      if (outputDirPermission === "unsupported") {
        setSettingsOpen(true);
        return;
      }
      await openOrderFolder().catch(() => {});
      return;
    }
    if (needsOutputAuth) {
      const granted = await ensureOrderWritePermission();
      if (granted) {
        toast.success(`已恢复写入授权，成片将自动存入「${savePathLabel}」`);
        return;
      }
      toast.warning("未获得目录写入授权，可在偏好设置中重新选择文件夹");
    }
    setSettingsOpen(true);
  };

  return (
    <footer className="flex h-[22px] shrink-0 items-center justify-between border-t border-[#0B0B0C] bg-[#151517] px-2.5 text-[11px] text-[#7E7E86] select-none">
      {/* Left objective session ledger */}
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <button
          type="button"
          onClick={() => void handleOutputStatusClick()}
          data-testid="status-output-dir"
          title={
            outputDirHandle
              ? needsOutputAuth
                ? `「${savePathLabel}」需要重新授权写入，点击立即恢复`
                : `客单「${displayOrderName}」自动存入「${savePathLabel}」`
              : "点击打开客单文件夹，成片默认自动存入其中的「特效」"
          }
          className={`dcc-mono inline-flex items-center gap-1.5 truncate max-w-[340px] transition-colors ${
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
                  ? `客单: ${savePathLabel} (原片 ${rawPool.length} · 成片 ${deliverables.length})`
                  : `客单: ${displayOrderName} (自动保存已暂停)`
              : outputDirPermission === "unsupported"
                ? "临时快修 · 浏览器仅支持手动下载"
                : "临时快修模式 · 点击打开客单文件夹"}
          </span>
        </button>

        {scratchDeliverables.length > 0 && (
          <>
            <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />
            <span className="dcc-mono whitespace-nowrap text-[#E8BA7E]">
              临时成片 {scratchDeliverables.length}
            </span>
          </>
        )}

        {watchFolderActive && outputDirHandle && (
          <>
            <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />
            <span className="dcc-mono whitespace-nowrap text-[#8AD2A8]">
              监听中
            </span>
          </>
        )}

        {runningJobs > 0 && (
          <>
            <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />
            <span className="dcc-mono whitespace-nowrap text-[#C89352]">
              生成中 {runningJobs}
            </span>
          </>
        )}

        {lastAutoSaveInfo?.lastFilename && outputDirHandle && (
          <>
            <span className="hidden xl:inline h-2.5 w-[1px] shrink-0 bg-[#262629]" />
            <span
              className="hidden xl:inline dcc-mono truncate max-w-[200px] text-[#686870]"
              title={`${lastAutoSaveInfo.lastRelativeDir}/${lastAutoSaveInfo.lastFilename}`}
            >
              已落盘: {lastAutoSaveInfo.lastFilename}
            </span>
          </>
        )}

        <span className="h-2.5 w-[1px] shrink-0 bg-[#262629]" />

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title={`生图模型 · 打开偏好设置 (${modLabels.settings})`}
          className="dcc-mono flex items-center gap-1.5 truncate hover:text-[#DCDCE0] transition-colors"
        >
          <span className={`truncate ${isFallbackActive ? "text-[#E8BA7E]" : ""}`}>
            {imageModel
              ? isAutoModel
                ? isFallbackActive
                  ? `自动 → ${imageModel.name}（备用）`
                  : `自动 → ${imageModel.name}`
                : imageModel.name
              : "未配模型"}{modelPrice ? ` · ${modelPrice}` : ""} · {specLabel} · {formatLabel}
          </span>
        </button>
      </div>

      {/* Right shortcut quick-reference */}
      <div className="hidden lg:flex shrink-0 items-center pl-4">
        <span className="dcc-mono whitespace-nowrap text-[11px] text-[#686870]">
          Alt+1~6 切工序  ·  G 网格  ·  \ 对比  ·  F 擦脸  ·  {modLabels.settings} 设置
        </span>
      </div>
    </footer>
  );
}

"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FolderOpen, History, Settings, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { KadaProvider, useKadaStore } from "@/store/kada-store";
import type { Account } from "@/lib/server/accounts";
import type { PublicReleaseNote, ShipboxClientConfig } from "@/types/shipbox";
import { isSaveFilePickerSupported } from "@/lib/export-save";
import {
  AUTO_IMAGE_MODEL_ID,
  formatModelImagePrice,
  isAutoImageModelId,
  listSelectableImageModels,
  resolveImageModelForSpec,
} from "@/lib/model-routing";
import { DccButton, DccCheckbox, PanelSection } from "@/components/ui/dcc-primitives";
import { AccountControls } from "@/components/shell/AccountControls";
import { ShipboxFeedbackProvider } from "@/components/shell/ShipboxFeedbackBridge";
import { ShiguangFeedbackButton } from "@/components/shell/ShiguangFeedbackButton";
import { ReleaseNotesModal, useUnseenReleaseNotes } from "@/components/shell/ReleaseNotesModal";
import { AppUpdateBanner } from "@/components/shell/AppUpdateBanner";
import { PwaInstallButton } from "@/components/shell/PwaInstallButton";
import { NotifyPreferencesSection } from "@/components/shell/NotifyPreferencesSection";
import { ShiguangStudioWorkspace } from "@/components/workspaces/shiguang/ShiguangStudioWorkspace";

const TOOL_BASE_LAYOUT =
  "relative h-[24px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[3px] border border-transparent text-[11.5px] text-[#A8A8B2] transition-colors hover:bg-[#242429] hover:text-[#F0F0F4] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]";
const TOOL_TEXT = `inline-flex ${TOOL_BASE_LAYOUT} px-2`;
const TOOL_TEXT_SM = `hidden sm:inline-flex ${TOOL_BASE_LAYOUT} px-2`;
const TOOL_ICON = `inline-flex ${TOOL_BASE_LAYOUT} w-[24px]`;
const TOOL_DIVIDER = "mx-1 h-3.5 w-[1px] shrink-0 bg-[#2A2A2E]";

function ShiguangBrandMark() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="h-4 w-4 shrink-0"
    >
      <rect
        x={2.5}
        y={3.5}
        width={9}
        height={13}
        rx={1.5}
        stroke="#C89352"
        strokeWidth={1.6}
      />
      <rect
        x={8.5}
        y={3.5}
        width={9}
        height={13}
        rx={1.5}
        stroke="#E6C394"
        strokeWidth={1.6}
        strokeOpacity={0.85}
      />
    </svg>
  );
}

function ShiguangSettingsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return <ShiguangSettingsModalContent onClose={onClose} />;
}

function ShiguangSettingsModalContent({ onClose }: { onClose: () => void }) {
  const {
    accountId,
    settings,
    updateSettings,
    managedModels,
    refreshModels,
  } = useKadaStore();
  const [refreshing, setRefreshing] = useState(false);

  const selectableImageModels = listSelectableImageModels(managedModels);
  const isAutoModel = isAutoImageModelId(settings.imageModelId);
  const effectiveImageModel = resolveImageModelForSpec({
    requestedModelId: settings.imageModelId,
    resolution: settings.resolution,
    ratio: settings.ratio,
    mode: "shiguang-cutout",
    models: managedModels,
  });
  const preferredImageModel = isAutoModel
    ? resolveImageModelForSpec({
        requestedModelId: settings.imageModelId,
        resolution: settings.resolution,
        ratio: settings.ratio,
        mode: "shiguang-cutout",
        models: managedModels.map((m) => ({ ...m, coolingDown: false })),
      })
    : undefined;
  const isFallbackActive = Boolean(
    isAutoModel &&
      effectiveImageModel &&
      preferredImageModel &&
      preferredImageModel.modelId !== effectiveImageModel.modelId,
  );
  const effectivePrice = formatModelImagePrice(effectiveImageModel?.pricePerImageMicroCny);
  const savePickerSupported = isSaveFilePickerSupported();

  const handleRefreshModels = async () => {
    setRefreshing(true);
    try {
      await refreshModels();
    } finally {
      setRefreshing(false);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      data-kada-overlay="true"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/65 p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="偏好设置"
        data-kada-overlay="true"
        className="flex w-[480px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-36px)] flex-col overflow-hidden rounded-[3px] border border-[#2A2A2E] bg-[#1B1B1D] text-[#E4E4E8] shadow-[0_20px_50px_rgba(0,0,0,0.78)]"
      >
        <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-3">
          <span className="text-[12px] font-medium text-[#F0F0F4]">
            偏好设置
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-[2px] text-[#8E8E96] transition-colors hover:bg-[#26262A] hover:text-[#F0F0F4] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <PanelSection title="生图模型" defaultOpen>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="sg-image-model" className="text-[11px] text-[#A4A4AC]">
                  生图模型
                </label>
                <select
                  id="sg-image-model"
                  className="kada-account-input w-72 max-w-[75%]"
                  value={isAutoModel ? AUTO_IMAGE_MODEL_ID : settings.imageModelId}
                  onChange={(event) => updateSettings({ imageModelId: event.target.value })}
                  disabled={selectableImageModels.length === 0}
                >
                  {selectableImageModels.length === 0 && (
                    <option value="">暂无可用生图模型</option>
                  )}
                  {selectableImageModels.length > 0 && (
                    <option value={AUTO_IMAGE_MODEL_ID}>
                      {effectiveImageModel
                        ? `自动匹配（当前：${effectiveImageModel.name}${effectivePrice ? ` · ${effectivePrice}` : ""}${isFallbackActive ? " · 备用" : ""}）`
                        : "自动匹配（推荐）"}
                    </option>
                  )}
                  {selectableImageModels.map(({ name, modelId, coolingDown, pricePerImageMicroCny }) => {
                    const price = formatModelImagePrice(pricePerImageMicroCny);
                    return (
                      <option key={modelId} value={modelId}>
                        {name}{price ? ` · ${price}` : ""}{coolingDown ? "（通道繁忙）" : ""}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className={`text-[11px] ${isFallbackActive ? "text-[#E8BA7E]" : "text-[#9E9EA6]"}`}>
                  {isAutoModel && effectiveImageModel
                    ? isFallbackActive
                      ? `当前首选通道繁忙，已自动使用备用：${effectiveImageModel.name}${effectivePrice ? `（${effectivePrice}）` : ""}（通道恢复后将自动切回）。`
                      : `当前自动匹配：${effectiveImageModel.name}${effectivePrice ? `（${effectivePrice}）` : ""}（可用模型由管理员配置）。`
                    : effectiveImageModel
                      ? `当前已选用：${effectiveImageModel.name}${effectivePrice ? `（${effectivePrice}）` : ""}（可用模型由管理员配置）。`
                      : "可用模型由管理员配置。"}
                </p>
                <DccButton size="xs" loading={refreshing} onClick={() => void handleRefreshModels()}>
                  刷新模型
                </DccButton>
              </div>
            </div>
          </PanelSection>

          <PanelSection title="导出保存" defaultOpen>
            <div className="space-y-1">
              <DccCheckbox
                checked={settings.askExportLocation}
                disabled={!savePickerSupported}
                onChange={(askExportLocation) => updateSettings({ askExportLocation })}
                label="导出时询问保存位置"
              />
              {!savePickerSupported && (
                <p className="pl-5 text-[10px] text-[#7E7E86]">
                  当前浏览器暂不支持自选保存位置，将使用浏览器默认下载位置。
                </p>
              )}
            </div>
          </PanelSection>

          <NotifyPreferencesSection accountId={accountId} />
        </div>

        <div className="flex h-[36px] shrink-0 items-center justify-end border-t border-[#0B0B0C] bg-[#18181A] px-3">
          <DccButton variant="primary" size="xs" onClick={onClose}>
            完成
          </DccButton>
        </div>
      </div>
    </div>,
    document.body
  );
}

function ShiguangStandaloneViewport({
  account,
  shipboxConfig,
  releaseNotes,
  initialBuildId,
}: {
  account: Account;
  shipboxConfig: ShipboxClientConfig | null;
  releaseNotes: readonly PublicReleaseNote[];
  initialBuildId: string;
}) {
  const {
    settings,
    managedModels,
    directoryPickerSupported,
    outputDirHandle,
    openOrderFolder,
    persistAllForExit,
    settingsOpen,
    setSettingsOpen,
  } = useKadaStore();

  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const { hasUnseen: hasUnseenReleaseNotes, markSeen: markReleaseNotesSeen } =
    useUnseenReleaseNotes(releaseNotes);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        if (releaseNotesOpen) {
          e.preventDefault();
          setReleaseNotesOpen(false);
          return;
        }
        if (settingsOpen) {
          e.preventDefault();
          setSettingsOpen(false);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [releaseNotesOpen, settingsOpen, setSettingsOpen]);

  const selectableImageModels = listSelectableImageModels(managedModels);
  const isAutoModel = isAutoImageModelId(settings.imageModelId);
  const effectiveImageModel = resolveImageModelForSpec({
    requestedModelId: settings.imageModelId,
    resolution: settings.resolution,
    ratio: settings.ratio,
    mode: "shiguang-cutout",
    models: managedModels,
  });
  const preferredImageModel = isAutoModel
    ? resolveImageModelForSpec({
        requestedModelId: settings.imageModelId,
        resolution: settings.resolution,
        ratio: settings.ratio,
        mode: "shiguang-cutout",
        models: managedModels.map((m) => ({ ...m, coolingDown: false })),
      })
    : undefined;
  const isFallbackActive = Boolean(
    isAutoModel &&
      effectiveImageModel &&
      preferredImageModel &&
      preferredImageModel.modelId !== effectiveImageModel.modelId,
  );
  const effectivePrice = formatModelImagePrice(effectiveImageModel?.pricePerImageMicroCny);
  const modelLabel =
    selectableImageModels.length === 0
      ? "未配置生图模型"
      : isAutoModel && effectiveImageModel
        ? isFallbackActive
          ? `自动 → ${effectiveImageModel.name}（备用）${effectivePrice ? ` · ${effectivePrice}` : ""}`
          : `自动 → ${effectiveImageModel.name}${effectivePrice ? ` · ${effectivePrice}` : ""}`
        : effectiveImageModel
          ? `${effectiveImageModel.name}${effectivePrice ? ` · ${effectivePrice}` : ""}`
          : "生图模型";

  const handleOpenFolder = async () => {
    try {
      await openOrderFolder();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "打开客单目录失败");
    }
  };

  const handleOpenReleaseNotes = () => {
    markReleaseNotesSeen();
    setReleaseNotesOpen(true);
  };

  return (
    <ShipboxFeedbackProvider
      config={shipboxConfig}
      account={account}
      workspace="shiguang"
    >
      <div className="h-screen w-screen overflow-hidden flex flex-col select-none bg-[#131315] text-[#E4E4E8]">
        <header className="flex h-[36px] shrink-0 items-center justify-between gap-3 border-b border-[#0B0B0C] bg-[#18181A] px-3 select-none">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex shrink-0 items-center gap-1.5">
              <ShiguangBrandMark />
              <span className="text-[12.5px] font-semibold tracking-[0.06em] text-[#F0F0F4]">
                时光对望
              </span>
            </div>

            <span aria-hidden="true" className={`hidden sm:block ${TOOL_DIVIDER}`} />

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="切换生图模型与偏好设置 (⌘,)"
              className="hidden sm:inline-flex h-[22px] max-w-[280px] items-center gap-1.5 rounded-[3px] border border-[#2C2C32] bg-[#141416] px-2 text-[11px] text-[#B8B8C2] transition-colors hover:border-[#C89352]/60 hover:text-[#F0F0F4] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#C89352]" />
              <span className="truncate">{modelLabel}</span>
            </button>

            {directoryPickerSupported && (
              <button
                type="button"
                onClick={() => void handleOpenFolder()}
                title={outputDirHandle ? `当前客单目录：${outputDirHandle.name}` : "打开客单目录"}
                className="hidden md:inline-flex h-[22px] max-w-[180px] shrink-0 items-center gap-1 rounded-[3px] border border-[#2C2C32] bg-[#141416] px-2 text-[11px] text-[#C8C8D2] transition-colors hover:border-[#C89352]/60 hover:text-[#F0F0F4] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
              >
                <FolderOpen className="h-3 w-3 shrink-0 text-[#C89352]" />
                <span className="truncate">
                  {outputDirHandle ? outputDirHandle.name : "打开客单目录"}
                </span>
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <PwaInstallButton className={TOOL_TEXT_SM} />

            {releaseNotes.length > 0 && (
              <button
                type="button"
                onClick={handleOpenReleaseNotes}
                title="更新日志"
                aria-label="打开更新日志"
                className={TOOL_ICON}
              >
                <History className="h-3.5 w-3.5 shrink-0" />
                {hasUnseenReleaseNotes && (
                  <span
                    aria-label="有新的更新日志"
                    className="absolute right-[3px] top-[3px] h-[5px] w-[5px] rounded-full bg-[#C89352]"
                  />
                )}
              </button>
            )}

            <ShiguangFeedbackButton className={TOOL_TEXT_SM} />

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="偏好设置 (⌘,)"
              aria-label="偏好设置"
              className={TOOL_TEXT}
            >
              <Settings className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">偏好设置</span>
            </button>

            {account.role === "admin" && (
              <a href="/admin" title="管理后台" className={TOOL_TEXT_SM}>
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>管理后台</span>
              </a>
            )}

            <span aria-hidden="true" className={TOOL_DIVIDER} />

            <AccountControls
              variant="ghost"
              username={account.username}
              beforeSignOut={persistAllForExit}
            />
          </div>
        </header>

        <AppUpdateBanner
          initialBuildId={initialBuildId}
          brandName="时光对望"
          onBeforeReload={persistAllForExit}
          onOpenReleaseNotes={releaseNotes.length > 0 ? handleOpenReleaseNotes : undefined}
        />

        <main className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
          <ShiguangStudioWorkspace standalone />
        </main>

        <ShiguangSettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
        />

        <ReleaseNotesModal
          open={releaseNotesOpen}
          onClose={() => setReleaseNotesOpen(false)}
          notes={releaseNotes}
          brandName="时光对望"
        />
      </div>
    </ShipboxFeedbackProvider>
  );
}

export function ShiguangStandaloneApp({
  account,
  shipboxConfig,
  releaseNotes,
  initialBuildId,
}: {
  account: Account;
  shipboxConfig: ShipboxClientConfig | null;
  releaseNotes: readonly PublicReleaseNote[];
  initialBuildId: string;
}) {
  return (
    <KadaProvider accountId={account.id} initialWorkspace="shiguang">
      <ShiguangStandaloneViewport
        account={account}
        shipboxConfig={shipboxConfig}
        releaseNotes={releaseNotes}
        initialBuildId={initialBuildId}
      />
    </KadaProvider>
  );
}

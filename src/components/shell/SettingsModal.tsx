"use client";

import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import {
  type AutoSaveSubfolderMode,
  type CanvasBgMode,
  type OutputFormatOption,
} from "@/types/kada";
import { getStorageUsageEstimate, resolveAutoSaveSubdirs } from "@/lib/idb";
import { useModifierLabels } from "@/lib/multi-select";
import {
  DccButton,
  DccCheckbox,
  PanelSection,
  SegmentedControl,
} from "@/components/ui/dcc-primitives";
import { NotifyPreferencesSection } from "./NotifyPreferencesSection";

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  if (!open) return null;
  return <SettingsModalContent onClose={onClose} />;
}

function SettingsModalContent({ onClose }: { onClose: () => void }) {
  const {
    accountId,
    orderName,
    activeWorkspace,
    settings,
    updateSettings,
    resetSettings,
    managedModels,
    refreshModels,
    directoryPickerSupported,
    outputDirHandle,
    outputDirPermission,
    lastAutoSaveInfo,
    watchDirHandle,
    watchFolderActive,
    setWatchFolderActive,
    selectOutputDirectory,
    requestOutputDirectoryPermission,
    clearOutputDirectory,
    selectWatchDirectory,
    clearWatchDirectory,
    resetOrderSession,
  } = useKadaStore();
  const modLabels = useModifierLabels();

  const [refreshing, setRefreshing] = useState(false);
  const [storageEstimate, setStorageEstimate] = useState<{
    usedBytes: number;
    quotaBytes: number;
  } | null>(null);
  const [confirmClearSession, setConfirmClearSession] = useState(false);

  const refreshStorageEstimate = useCallback(async () => {
    const est = await getStorageUsageEstimate();
    setStorageEstimate(est);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getStorageUsageEstimate().then((est) => {
      if (!cancelled) setStorageEstimate(est);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const imageModels = managedModels.filter(({ kind }) => kind === "image");
  const agentModel = managedModels.find(({ kind }) => kind === "agent");

  async function refreshModelList() {
    setRefreshing(true);
    try {
      await refreshModels();
    } finally {
      setRefreshing(false);
    }
  }

  const handlePickOutputDir = async () => {
    try {
      const handle = await selectOutputDirectory();
      if (handle) {
        toast.success(`已挂载本地输出目录: ${handle.name}，后续生图将自动归类落盘`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "选择输出目录失败");
    }
  };

  const handleRestoreOutputPermission = async () => {
    const granted = await requestOutputDirectoryPermission();
    if (granted) {
      toast.success(`已恢复写入授权: ${outputDirHandle?.name || "本地输出目录"}`);
    } else {
      toast.warning("未获得写入授权，请重新选择目录或检查系统目录权限");
    }
  };

  const previewSubdirs = resolveAutoSaveSubdirs(
    settings.autoSaveSubfolderMode,
    orderName,
    activeWorkspace
  );
  const previewPath = [
    outputDirHandle?.name || "本机输出目录",
    ...previewSubdirs,
    `客片名_v1_AI初片.${settings.outputFormat}`,
  ].join(" / ");
  const needsOutputReauth =
    Boolean(outputDirHandle) &&
    (outputDirPermission === "prompt" || outputDirPermission === "denied");

  const handlePickWatchDir = async () => {
    try {
      const handle = await selectWatchDirectory();
      if (handle) {
        toast.success(`已开启热文件夹监听: ${handle.name}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "选择监听目录失败");
    }
  };

  const handleClearSession = async () => {
    if (!confirmClearSession) {
      setConfirmClearSession(true);
      return;
    }
    await resetOrderSession();
    setConfirmClearSession(false);
    await refreshStorageEstimate();
    toast.success("已清空当前会话历史与缓存原图");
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
        className="flex w-[540px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-36px)] flex-col overflow-hidden rounded-[3px] border border-[#2A2A2E] bg-[#1B1B1D] text-[#E4E4E8] shadow-[0_20px_50px_rgba(0,0,0,0.78)]"
      >
        {/* Modal Header */}
        <div className="flex h-[34px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-3">
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-medium text-[#F0F0F4]">
              偏好设置
            </span>
            <span className="dcc-mono text-[10px] text-[#686870]">{modLabels.settings}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#F0F0F4] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Scrollable Sections */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <PanelSection title="团队模型" defaultOpen>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="kada-image-model" className="text-[#A4A4AC]">生图模型</label>
              <select id="kada-image-model" className="kada-account-input w-64 max-w-[70%]"
                value={settings.imageModelId} onChange={(event) => updateSettings({ imageModelId: event.target.value })}
                disabled={imageModels.length === 0}>
                {imageModels.length === 0 && <option value="">暂无可用生图模型</option>}
                {imageModels.map(({ name, modelId }) => <option key={modelId} value={modelId}>{name}</option>)}
              </select>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#A4A4AC]">创意助手</span>
              <span>{agentModel?.name || "本地提示词编译"}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] text-[#9E9EA6]">可用模型由管理员配置。</p>
              <DccButton size="xs" loading={refreshing} onClick={refreshModelList}>刷新模型</DccButton>
            </div>
          </PanelSection>

          {/* 3. 本地工作区与自动监听 */}
          <PanelSection title="本地工作区与自动监听" defaultOpen>
            <div className="space-y-2.5">
              {/* Output directory */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#DCDCE0]">
                      <span>本机自动落盘目录</span>
                      {outputDirHandle && outputDirPermission === "granted" && settings.autoSaveToDisk && (
                        <span className="inline-flex items-center gap-0.5 rounded-[2px] border border-[#2D5943] bg-[#162920] px-1 py-[1px] text-[9.5px] text-[#7DD6A4]">
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          <span>自动归类就绪</span>
                        </span>
                      )}
                      {needsOutputReauth && (
                        <span className="inline-flex items-center gap-0.5 rounded-[2px] border border-[#6E4D24] bg-[#2B2014] px-1 py-[1px] text-[9.5px] text-[#F0C284]">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          <span>需重新授权</span>
                        </span>
                      )}
                    </div>
                    <div className="dcc-mono truncate text-[10px] text-[#7E7E86]">
                      {outputDirHandle
                        ? `已挂载: ${outputDirHandle.name}${
                            lastAutoSaveInfo?.savedCount
                              ? ` · 本次已自动保存 ${lastAutoSaveInfo.savedCount} 张`
                              : ""
                          }`
                        : directoryPickerSupported
                          ? "未挂载（当前使用浏览器下载；挂载后生图完成即自动入目录）"
                          : "当前浏览器不支持本地直写，将继续使用浏览器下载"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {needsOutputReauth && (
                      <DccButton
                        variant="accent"
                        size="xs"
                        icon={<ShieldCheck className="h-3 w-3" />}
                        onClick={() => void handleRestoreOutputPermission()}
                      >
                        恢复授权
                      </DccButton>
                    )}
                    <DccButton
                      variant="secondary"
                      size="xs"
                      disabled={!directoryPickerSupported}
                      icon={<FolderOpen className="h-3 w-3" />}
                      onClick={() => void handlePickOutputDir()}
                    >
                      {outputDirHandle ? "更换目录" : "选择本地目录"}
                    </DccButton>
                    {outputDirHandle && (
                      <DccButton
                        variant="ghost"
                        size="xs"
                        onClick={() => void clearOutputDirectory()}
                      >
                        断开
                      </DccButton>
                    )}
                  </div>
                </div>

                {directoryPickerSupported ? (
                  <>
                    <DccCheckbox
                      checked={settings.autoSaveToDisk}
                      onChange={(autoSaveToDisk) =>
                        updateSettings({ autoSaveToDisk })
                      }
                      label="生图及精修完成后自动归类保存到本机目录（免手动下载）"
                    />

                    <div className="space-y-1.5 rounded-[2px] border border-[#242429] bg-[#141416] p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] text-[#A4A4AC]">子文件夹归类方式</span>
                        <SegmentedControl<AutoSaveSubfolderMode>
                          size="xs"
                          value={settings.autoSaveSubfolderMode}
                          onChange={(autoSaveSubfolderMode) =>
                            updateSettings({ autoSaveSubfolderMode })
                          }
                          options={[
                            { value: "fx", label: "特效" },
                            { value: "order-workspace", label: "客单/工序" },
                            { value: "order", label: "仅按客单" },
                            { value: "workspace", label: "仅按工序" },
                            { value: "flat", label: "不建子目录" },
                          ]}
                        />
                      </div>
                      <div
                        className="dcc-mono truncate text-[10px] text-[#8E8E96]"
                        title={previewPath}
                      >
                        落盘路径: <span className="text-[#C8C8D0]">{previewPath}</span>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="rounded-[2px] border border-[#4A3820] bg-[#211B13] px-2.5 py-2 text-[10.5px] leading-relaxed text-[#DEC39C]">
                    当前浏览器（如 Safari、Firefox 或隐私模式）未开放本机文件夹直写权限。如需生图完成后自动归类写入本机文件夹，请使用桌面版 Chrome 或 Edge；当前仍可在成片墙使用「下载」或「打包下载」。
                  </div>
                )}
              </div>

              <div className="h-[1px] bg-[#222226]" />

              {/* Watch directory */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#DCDCE0]">
                      热文件夹联机监听
                    </div>
                    <div className="dcc-mono truncate text-[10px] text-[#7E7E86]">
                      {watchDirHandle
                        ? `目录: ${watchDirHandle.name} · ${
                            watchFolderActive ? "监听中" : "已暂停"
                          }`
                        : "未选择监听目录"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <DccButton
                      variant="secondary"
                      size="xs"
                      icon={<FolderOpen className="h-3 w-3" />}
                      onClick={handlePickWatchDir}
                    >
                      选择监听目录
                    </DccButton>
                    {watchDirHandle && (
                      <DccButton
                        variant="ghost"
                        size="xs"
                        onClick={() => void clearWatchDirectory()}
                      >
                        断开
                      </DccButton>
                    )}
                  </div>
                </div>
                <DccCheckbox
                  checked={watchFolderActive}
                  disabled={!watchDirHandle}
                  onChange={(checked) => setWatchFolderActive(checked)}
                  label="自动将新增照片导入客片池"
                />
              </div>

              <div className="h-[1px] bg-[#222226]" />

              {/* Storage & session clear */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] text-[#8E8E96]">
                  <HardDrive className="h-3.5 w-3.5 shrink-0 text-[#6E6E76]" />
                  <span>本地缓存占用:</span>
                  <span className="dcc-mono text-[#C8C8D0]">
                    {storageEstimate
                      ? `${formatBytes(storageEstimate.usedBytes)} / ${formatBytes(
                          storageEstimate.quotaBytes
                        )}`
                      : "计算中..."}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {confirmClearSession && (
                    <DccButton
                      variant="ghost"
                      size="xs"
                      onClick={() => setConfirmClearSession(false)}
                    >
                      取消
                    </DccButton>
                  )}
                  <DccButton
                    variant="danger"
                    size="xs"
                    icon={<Trash2 className="h-3 w-3" />}
                    onClick={handleClearSession}
                  >
                    {confirmClearSession ? "确认清空会话" : "清空会话历史"}
                  </DccButton>
                </div>
              </div>
            </div>
          </PanelSection>

          {/* 4. 默认画布与导出规格 */}
          <PanelSection title="默认画布与导出规格" defaultOpen>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#A4A4AC]">画布底色</span>
                <SegmentedControl<CanvasBgMode>
                  size="sm"
                  value={settings.canvasBg}
                  onChange={(canvasBg) => updateSettings({ canvasBg })}
                  options={[
                    { value: "dark", label: "暗房黑 #131315" },
                    { value: "neutral", label: "中性灰 #232326" },
                    { value: "light", label: "审片浅灰" },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#A4A4AC]">默认导出格式</span>
                  <SegmentedControl<OutputFormatOption>
                    size="sm"
                    value={settings.outputFormat}
                    onChange={(outputFormat) => updateSettings({ outputFormat })}
                    options={[
                      { value: "jpg", label: "JPG 高清" },
                      { value: "png", label: "PNG 无损" },
                      { value: "webp", label: "WebP" },
                    ]}
                  />
                </div>
                <p className="text-[10px] leading-relaxed text-[#7E7E86]">
                  默认按最高画质（100%）导出 JPG，内部精修链路保持无损 PNG 避免反复压缩；需要无损交付时可切换 PNG。
                </p>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#A4A4AC]">默认并发路数</span>
                <SegmentedControl<"1" | "2" | "3" | "4" | "5" | "6">
                  size="sm"
                  value={String(settings.concurrency) as "1" | "2" | "3" | "4" | "5" | "6"}
                  onChange={(val) =>
                    updateSettings({ concurrency: Number(val) })
                  }
                  options={[
                    { value: "1", label: "1" },
                    { value: "2", label: "2" },
                    { value: "3", label: "3" },
                    { value: "4", label: "4" },
                    { value: "5", label: "5" },
                    { value: "6", label: "6" },
                  ]}
                />
              </div>
            </div>
          </PanelSection>

          <NotifyPreferencesSection accountId={accountId} />
        </div>

        {/* Modal Footer */}
        <div className="flex h-[36px] shrink-0 items-center justify-between border-t border-[#0B0B0C] bg-[#18181A] px-3">
          <DccButton
            variant="ghost"
            size="xs"
            icon={<RotateCcw className="h-3 w-3" />}
            onClick={() => {
              resetSettings();
              toast.success("已恢复默认偏好设置");
            }}
          >
            恢复默认
          </DccButton>
          <DccButton variant="primary" size="xs" onClick={onClose}>
            完成
          </DccButton>
        </div>
      </div>
    </div>,
    document.body
  );
}

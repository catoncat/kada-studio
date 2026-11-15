"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import {
  BUILTIN_IMAGE_MODELS,
  BUILTIN_TEXT_MODELS,
  DEFAULT_KADA_SETTINGS,
  GATEWAY_PRESET_OPTIONS,
  HOSTED_QUOTA_IMAGE_MODELS,
  formatModelDisplayName,
  type CanvasBgMode,
  type GatewayPingStatus,
  type KadaSettings,
  type OutputFormatOption,
} from "@/types/kada";
import { isOpenAiImagesModel } from "@/lib/prompt-compiler";
import { getStorageUsageEstimate } from "@/lib/idb";
import {
  DccButton,
  DccCheckbox,
  DccSelect,
  PanelSection,
  SegmentedControl,
  type DccSelectOption,
} from "@/components/ui/dcc-primitives";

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
    settings,
    updateSettings,
    resetSettings,
    gatewayStatus,
    pingGateway,
    outputDirHandle,
    watchDirHandle,
    watchFolderActive,
    setWatchFolderActive,
    selectOutputDirectory,
    clearOutputDirectory,
    selectWatchDirectory,
    clearWatchDirectory,
    resetOrderSession,
  } = useKadaStore();

  const [showKey, setShowKey] = useState(false);
  const [showAccessCode, setShowAccessCode] = useState(false);
  const [isPinging, setIsPinging] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState("");
  const [customModelKind, setCustomModelKind] = useState<"image" | "text">(
    "image"
  );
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

  const availableModelIds = useMemo(() => {
    const statusWithIds = gatewayStatus as GatewayPingStatus & {
      availableModelIds?: string[];
    };
    if (
      statusWithIds?.ok &&
      typeof statusWithIds.modelCount === "number" &&
      Array.isArray(statusWithIds.availableModelIds)
    ) {
      return statusWithIds.availableModelIds;
    }
    return null;
  }, [gatewayStatus]);

  const availableModelSet = useMemo(
    () => (availableModelIds !== null ? new Set(availableModelIds) : null),
    [availableModelIds]
  );

  const customTextModels = useMemo(
    () => settings.customTextModels ?? [],
    [settings.customTextModels]
  );

  const customImageSet = useMemo(
    () => new Set(settings.customModels.map((x) => x.trim()).filter(Boolean)),
    [settings.customModels]
  );

  const customTextSet = useMemo(
    () => new Set(customTextModels.map((x) => x.trim()).filter(Boolean)),
    [customTextModels]
  );

  const classifyModel = useCallback(
    (id: string): "image" | "text" => {
      if (customImageSet.has(id)) return "image";
      if (customTextSet.has(id)) return "text";
      const builtinImageIds = new Set(BUILTIN_IMAGE_MODELS.map((m) => m.id));
      if (
        builtinImageIds.has(id) ||
        isOpenAiImagesModel(id) ||
        /image|flux|banana|seedream|sdxl|midjourney|recraft|kolors|ideogram|imagen|hidream|jimeng/i.test(
          id
        )
      ) {
        return "image";
      }
      return "text";
    },
    [customImageSet, customTextSet]
  );

  const hostedAllowedModelIds = useMemo(() => {
    if (
      gatewayStatus.allowedBuiltinModelIds &&
      gatewayStatus.allowedBuiltinModelIds.length > 0
    ) {
      return gatewayStatus.allowedBuiltinModelIds;
    }
    return HOSTED_QUOTA_IMAGE_MODELS.map((m) => m.id);
  }, [gatewayStatus.allowedBuiltinModelIds]);

  const isRestrictedHostedQuota = useMemo(
    () =>
      Boolean(
        !settings.apiKey.trim() &&
          (gatewayStatus.accessCodeRequired ||
            (gatewayStatus.allowedBuiltinModelIds &&
              gatewayStatus.allowedBuiltinModelIds.length > 0))
      ),
    [
      settings.apiKey,
      gatewayStatus.accessCodeRequired,
      gatewayStatus.allowedBuiltinModelIds,
    ]
  );

  const showAccessCodeSection = Boolean(
    gatewayStatus.accessCodeRequired || settings.accessCode.trim()
  );

  const imageModelOptions: DccSelectOption[] = useMemo(() => {
    const map = new Map<string, string>();
    if (isRestrictedHostedQuota) {
      const onlineSet =
        availableModelIds !== null ? new Set(availableModelIds) : null;
      const onlineAllowed = onlineSet
        ? hostedAllowedModelIds.filter((id) => onlineSet.has(id))
        : [];
      const list =
        onlineAllowed.length > 0 ? onlineAllowed : hostedAllowedModelIds;
      for (const id of list) {
        const displayName = formatModelDisplayName(id);
        const baseLabel =
          displayName === id ? id : `${displayName} (${id})`;
        map.set(id, onlineSet?.has(id) ? `${baseLabel} · 在线` : baseLabel);
      }
    } else if (availableModelIds !== null) {
      for (const id of availableModelIds) {
        if (classifyModel(id) === "image") {
          map.set(
            id,
            customImageSet.has(id)
              ? `自定义 · ${id} · 在线`
              : `${formatModelDisplayName(id)} (${id}) · 在线`
          );
        }
      }
      if (
        !settings.apiKey.trim() &&
        gatewayStatus.serverDefaultImageModel &&
        !map.has(gatewayStatus.serverDefaultImageModel)
      ) {
        const sid = gatewayStatus.serverDefaultImageModel;
        map.set(sid, `${formatModelDisplayName(sid)} (${sid})`);
      }
      for (const rawCustom of settings.customModels) {
        const id = rawCustom.trim();
        if (!id || map.has(id)) continue;
        map.set(id, `自定义 · ${id}`);
      }
    } else {
      if (
        !settings.apiKey.trim() &&
        gatewayStatus.serverDefaultImageModel
      ) {
        const sid = gatewayStatus.serverDefaultImageModel;
        map.set(sid, `${formatModelDisplayName(sid)} (${sid})`);
      }
      for (const m of BUILTIN_IMAGE_MODELS) {
        if (!map.has(m.id)) {
          map.set(m.id, `${m.name} (${m.id})`);
        }
      }
      for (const rawCustom of settings.customModels) {
        const id = rawCustom.trim();
        if (!id || map.has(id)) continue;
        map.set(id, `自定义 · ${id}`);
      }
    }

    return Array.from(map.entries()).map(([value, label]) => ({
      value,
      label,
    }));
  }, [
    isRestrictedHostedQuota,
    hostedAllowedModelIds,
    settings.apiKey,
    settings.customModels,
    gatewayStatus.serverDefaultImageModel,
    availableModelIds,
    classifyModel,
    customImageSet,
  ]);

  const textModelOptions: DccSelectOption[] = useMemo(() => {
    const map = new Map<string, string>();
    if (availableModelIds !== null) {
      for (const id of availableModelIds) {
        if (classifyModel(id) === "text") {
          map.set(
            id,
            customTextSet.has(id)
              ? `自定义 · ${id} · 在线`
              : `${formatModelDisplayName(id)} (${id}) · 在线`
          );
        }
      }
    } else {
      for (const m of BUILTIN_TEXT_MODELS) {
        map.set(m.id, `${m.name} (${m.id})`);
      }
      for (const rawCustom of customTextModels) {
        const id = rawCustom.trim();
        if (!id || map.has(id)) continue;
        map.set(id, `自定义 · ${id}`);
      }
    }

    return Array.from(map.entries()).map(([value, label]) => ({
      value,
      label,
    }));
  }, [customTextModels, availableModelIds, classifyModel, customTextSet]);

  useEffect(() => {
    if (!availableModelSet) return;
    const patch: Partial<KadaSettings> = {};
    if (
      imageModelOptions.length > 0 &&
      !imageModelOptions.some((o) => o.value === settings.imageModelId)
    ) {
      patch.imageModelId = imageModelOptions[0].value;
    }
    if (
      textModelOptions.length > 0 &&
      !textModelOptions.some((o) => o.value === settings.textModelId)
    ) {
      patch.textModelId = textModelOptions[0].value;
    }
    if (Object.keys(patch).length > 0) {
      updateSettings(patch);
    }
  }, [
    availableModelSet,
    imageModelOptions,
    textModelOptions,
    settings.imageModelId,
    settings.textModelId,
    updateSettings,
  ]);

  const handlePing = async (overrideSettings?: KadaSettings) => {
    setIsPinging(true);
    try {
      await pingGateway(overrideSettings || settings);
    } finally {
      setIsPinging(false);
    }
  };

  const handleAddCustomModel = () => {
    const trimmed = customModelDraft.trim();
    if (!trimmed) return;
    if (customModelKind === "text") {
      if (
        customTextModels.includes(trimmed) &&
        !settings.customModels.includes(trimmed)
      ) {
        toast.info(`Agent 模型 ${trimmed} 已在列表中`);
        setCustomModelDraft("");
        return;
      }
      const patch: Partial<KadaSettings> = {
        customModels: settings.customModels.filter((m) => m !== trimmed),
        customTextModels: customTextModels.includes(trimmed)
          ? customTextModels
          : [...customTextModels, trimmed],
      };
      if (settings.imageModelId === trimmed) {
        patch.imageModelId =
          imageModelOptions.find((o) => o.value !== trimmed)?.value ??
          DEFAULT_KADA_SETTINGS.imageModelId;
      }
      updateSettings(patch);
    } else {
      if (
        settings.customModels.includes(trimmed) &&
        !customTextModels.includes(trimmed)
      ) {
        toast.info(`生图模型 ${trimmed} 已在列表中`);
        setCustomModelDraft("");
        return;
      }
      const patch: Partial<KadaSettings> = {
        customModels: settings.customModels.includes(trimmed)
          ? settings.customModels
          : [...settings.customModels, trimmed],
        customTextModels: customTextModels.filter((m) => m !== trimmed),
      };
      if (settings.textModelId === trimmed) {
        patch.textModelId =
          textModelOptions.find((o) => o.value !== trimmed)?.value ??
          DEFAULT_KADA_SETTINGS.textModelId;
      }
      updateSettings(patch);
    }
    setCustomModelDraft("");
  };

  const handleRemoveCustomModel = (
    modelId: string,
    kind: "image" | "text"
  ) => {
    const patch: Partial<typeof settings> =
      kind === "text"
        ? { customTextModels: customTextModels.filter((m) => m !== modelId) }
        : { customModels: settings.customModels.filter((m) => m !== modelId) };
    if (kind === "image" && settings.imageModelId === modelId) {
      patch.imageModelId =
        imageModelOptions.find((o) => o.value !== modelId)?.value ??
        DEFAULT_KADA_SETTINGS.imageModelId;
    }
    if (kind === "text" && settings.textModelId === modelId) {
      patch.textModelId =
        textModelOptions.find((o) => o.value !== modelId)?.value ??
        DEFAULT_KADA_SETTINGS.textModelId;
    }
    updateSettings(patch);
  };

  const handlePickOutputDir = async () => {
    try {
      const handle = await selectOutputDirectory();
      if (handle) {
        toast.success(`已挂载本地输出目录: ${handle.name}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "选择输出目录失败");
    }
  };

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
            <span className="dcc-mono text-[10px] text-[#686870]">⌘,</span>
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
          {/* 1. AI 接口与网关模式 */}
          <PanelSection title="AI 接口与网关模式" defaultOpen>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#A4A4AC]">路由模式</span>
                <SegmentedControl<"proxy" | "direct">
                  size="sm"
                  value={settings.apiMode}
                  onChange={(apiMode) => updateSettings({ apiMode })}
                  options={[
                    { value: "proxy", label: "同源代理 (/api/proxy)" },
                    { value: "direct", label: "浏览器直连 (BYOK)" },
                  ]}
                />
              </div>

              <div className="space-y-1.5">
                <div className="grid grid-cols-[84px_1fr] items-center gap-2">
                  <label
                    htmlFor="kada-endpoint-input"
                    className="text-[11px] text-[#A4A4AC]"
                  >
                    接口 Base URL
                  </label>
                  <input
                    id="kada-endpoint-input"
                    type="text"
                    value={settings.endpoint}
                    onChange={(e) =>
                      updateSettings({ endpoint: e.target.value })
                    }
                    placeholder="https://api.siliconflow.cn/v1（留空则使用服务端环境变量）"
                    className="dcc-mono h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] placeholder:text-[#55555D] hover:border-[#38383E] focus:border-[#C89352] focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1 pl-[92px]">
                  <span className="text-[10px] text-[#6E6E76]">快捷预设:</span>
                  {GATEWAY_PRESET_OPTIONS.map((preset) => {
                    const isActive =
                      settings.endpoint.trim().replace(/\/+$/, "") ===
                      preset.endpoint;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={`${preset.endpoint} — ${preset.hint}`}
                        onClick={() =>
                          updateSettings({ endpoint: preset.endpoint })
                        }
                        className={`rounded-[2px] border px-1.5 py-[1px] text-[10px] transition-colors ${
                          isActive
                            ? "border-[#C89352]/70 bg-[#C89352]/15 text-[#F0C87D]"
                            : "border-[#26262A] bg-[#141416] text-[#8E8E96] hover:border-[#3A3A40] hover:text-[#DCDCE2]"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-[84px_1fr] items-center gap-2">
                <label
                  htmlFor="kada-apikey-input"
                  className="text-[11px] text-[#A4A4AC]"
                >
                  API Key
                </label>
                <div className="relative flex items-center">
                  <input
                    id="kada-apikey-input"
                    type={showKey ? "text" : "password"}
                    value={settings.apiKey}
                    onChange={(e) => updateSettings({ apiKey: e.target.value })}
                    placeholder={
                      settings.apiMode === "direct"
                        ? "直连模式必填 sk-..."
                        : "填写 sk-...（或留空使用 .env.local 服务端密钥）"
                    }
                    className="dcc-mono h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] pl-2 pr-7 text-[11px] text-[#E4E4E8] placeholder:text-[#55555D] hover:border-[#38383E] focus:border-[#C89352] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                    className="absolute right-1 inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] text-[#7E7E86] hover:text-[#E4E4E8]"
                  >
                    {showKey ? (
                      <EyeOff className="h-3 w-3" />
                    ) : (
                      <Eye className="h-3 w-3" />
                    )}
                  </button>
                </div>
              </div>

              {showAccessCodeSection && (
                <div
                  className={
                    settings.apiMode === "proxy"
                      ? "rounded-[2px] border border-[#C89352]/40 bg-[#17171A] p-2 space-y-1.5"
                      : "space-y-1"
                  }
                >
                  <div className="grid grid-cols-[84px_1fr] items-center gap-2">
                    <label
                      htmlFor="kada-access-code-input"
                      className={
                        settings.apiMode === "proxy"
                          ? "text-[11px] font-medium text-[#E5B567]"
                          : "text-[11px] text-[#A4A4AC]"
                      }
                    >
                      团队访问口令
                    </label>
                    <div className="relative flex items-center">
                      <input
                        id="kada-access-code-input"
                        type={showAccessCode ? "text" : "password"}
                        value={settings.accessCode}
                        onChange={(e) =>
                          updateSettings({ accessCode: e.target.value })
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handlePing({
                              ...settings,
                              accessCode: e.currentTarget.value,
                            });
                          }
                        }}
                        placeholder="输入口令解锁共享 AI 额度（按回车测速验证）"
                        className="dcc-mono h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] pl-2 pr-7 text-[11px] text-[#E4E4E8] placeholder:text-[#55555D] hover:border-[#38383E] focus:border-[#C89352] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAccessCode((v) => !v)}
                        aria-label={
                          showAccessCode
                            ? "隐藏团队访问口令"
                            : "显示团队访问口令"
                        }
                        className="absolute right-1 inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] text-[#7E7E86] hover:text-[#E4E4E8]"
                      >
                        {showAccessCode ? (
                          <EyeOff className="h-3 w-3" />
                        ) : (
                          <Eye className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div className="pl-[92px] text-[10px]">
                    {gatewayStatus.accessCodeRequired ? (
                      gatewayStatus.accessCodeVerified ? (
                        <span className="text-[#98C379]">
                          ✓ 共享生图额度已解锁
                        </span>
                      ) : (
                        <span className="text-[#E5B567]">
                          需输入口令解锁共享额度，或自填上方 API Key
                        </span>
                      )
                    ) : gatewayStatus.checkedAt !== null && gatewayStatus.ok ? (
                      <span className="text-[#98C379]">
                        ✓ 共享生图额度已解锁
                      </span>
                    ) : (
                      <span className="text-[#7E7E86]">
                        需输入口令解锁共享额度，或自填上方 API Key
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <DccButton
                  variant="secondary"
                  size="xs"
                  loading={isPinging}
                  icon={<Activity className="h-3 w-3" />}
                  onClick={() => void handlePing()}
                >
                  连通测速
                </DccButton>
                <div className="min-w-0 flex-1 text-right text-[11px]">
                  {gatewayStatus.checkedAt === null ? (
                    <span className="text-[#6E6E76]">尚未测速</span>
                  ) : gatewayStatus.ok ? (
                    <span className="dcc-mono text-[#98C379]">
                      {gatewayStatus.latencyMs}ms · 可用
                      {typeof gatewayStatus.modelCount === "number"
                        ? ` (${gatewayStatus.modelCount} 模型)`
                        : ""}
                    </span>
                  ) : (
                    <span
                      className="truncate inline-block max-w-full align-bottom text-[#E08084]"
                      title={gatewayStatus.message}
                    >
                      {gatewayStatus.latencyMs !== null
                        ? `${gatewayStatus.latencyMs}ms · `
                        : ""}
                      {gatewayStatus.message}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </PanelSection>

          {/* 2. 模型分离路由 */}
          <PanelSection title="模型分离路由" defaultOpen>
            <div className="space-y-2">
              <div className="grid grid-cols-[128px_1fr] items-center gap-2">
                <span className="text-[11px] text-[#A4A4AC]">
                  默认图像生成模型
                </span>
                {availableModelSet !== null && imageModelOptions.length === 0 ? (
                  <div className="dcc-mono flex h-[24px] items-center rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#9E9EA6]">
                    当前网关未开放生图模型
                  </div>
                ) : (
                  <DccSelect
                    ariaLabel="默认图像生成模型"
                    value={settings.imageModelId}
                    onChange={(imageModelId) => updateSettings({ imageModelId })}
                    options={imageModelOptions}
                    className="w-full"
                  />
                )}
              </div>

              <div className="grid grid-cols-[128px_1fr] items-center gap-2">
                <span className="text-[11px] text-[#A4A4AC]">
                  视觉理解 / Agent 模型
                </span>
                {availableModelSet !== null && textModelOptions.length === 0 ? (
                  <div className="dcc-mono flex h-[24px] items-center rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#9E9EA6]">
                    内置本地编译器
                  </div>
                ) : (
                  <DccSelect
                    ariaLabel="视觉理解 / Agent 模型"
                    value={settings.textModelId}
                    onChange={(textModelId) => updateSettings({ textModelId })}
                    options={textModelOptions}
                    className="w-full"
                  />
                )}
              </div>

              <div className="grid grid-cols-[128px_1fr] items-start gap-2 pt-0.5">
                <span className="pt-1 text-[11px] text-[#A4A4AC]">
                  自定义模型 ID
                </span>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <SegmentedControl<"image" | "text">
                      size="xs"
                      value={customModelKind}
                      onChange={setCustomModelKind}
                      options={[
                        { value: "image", label: "生图" },
                        { value: "text", label: "Agent" },
                      ]}
                    />
                    <input
                      type="text"
                      value={customModelDraft}
                      onChange={(e) => setCustomModelDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddCustomModel();
                        }
                      }}
                      placeholder="输入模型 ID"
                      className="dcc-mono h-[24px] flex-1 rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] placeholder:text-[#55555D] hover:border-[#38383E] focus:border-[#C89352] focus:outline-none"
                    />
                    <DccButton
                      variant="secondary"
                      size="xs"
                      icon={<Plus className="h-3 w-3" />}
                      onClick={handleAddCustomModel}
                      className="h-[24px]"
                    >
                      添加
                    </DccButton>
                  </div>
                  {(settings.customModels.length > 0 ||
                    customTextModels.length > 0) && (
                    <div className="flex flex-wrap gap-1">
                      {settings.customModels.map((modelId) => (
                        <span
                          key={`img-${modelId}`}
                          className="dcc-mono inline-flex items-center gap-1 rounded-[2px] border border-[#262629] bg-[#111113] px-1.5 py-[2px] text-[10px] text-[#C8C8D0]"
                        >
                          <span className="text-[#C89352]">生图</span>
                          <span>{modelId}</span>
                          <button
                            type="button"
                            onClick={() =>
                              handleRemoveCustomModel(modelId, "image")
                            }
                            aria-label={`删除模型 ${modelId}`}
                            className="text-[#6E6E76] hover:text-[#E08084]"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                      {customTextModels.map((modelId) => (
                        <span
                          key={`txt-${modelId}`}
                          className="dcc-mono inline-flex items-center gap-1 rounded-[2px] border border-[#262629] bg-[#111113] px-1.5 py-[2px] text-[10px] text-[#C8C8D0]"
                        >
                          <span className="text-[#8E8E96]">Agent</span>
                          <span>{modelId}</span>
                          <button
                            type="button"
                            onClick={() =>
                              handleRemoveCustomModel(modelId, "text")
                            }
                            aria-label={`删除模型 ${modelId}`}
                            className="text-[#6E6E76] hover:text-[#E08084]"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </PanelSection>

          {/* 3. 本地工作区与自动监听 */}
          <PanelSection title="本地工作区与自动监听" defaultOpen>
            <div className="space-y-2.5">
              {/* Output directory */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#DCDCE0]">输出目录</div>
                    <div className="dcc-mono truncate text-[10px] text-[#7E7E86]">
                      {outputDirHandle
                        ? `已挂载: ${outputDirHandle.name}`
                        : "未挂载（将使用浏览器默认下载）"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <DccButton
                      variant="secondary"
                      size="xs"
                      icon={<FolderOpen className="h-3 w-3" />}
                      onClick={handlePickOutputDir}
                    >
                      选择本地输出目录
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
                <DccCheckbox
                  checked={settings.autoSaveToDisk}
                  onChange={(autoSaveToDisk) =>
                    updateSettings({ autoSaveToDisk })
                  }
                  label="生成后自动落盘保存"
                />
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

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#A4A4AC]">默认导出格式</span>
                <SegmentedControl<OutputFormatOption>
                  size="sm"
                  value={settings.outputFormat}
                  onChange={(outputFormat) => updateSettings({ outputFormat })}
                  options={[
                    { value: "png", label: "PNG" },
                    { value: "jpg", label: "JPG" },
                    { value: "webp", label: "WebP" },
                  ]}
                />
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

"use client";

import React, { useRef, useState } from "react";
import { Bell, Trash2, Upload, Volume2 } from "lucide-react";
import {
  BUILTIN_NOTIFY_TONES,
  loadNotifyPreferences,
  playNotifySound,
  removeCustomNotifySound,
  requestDesktopNotifyPermission,
  saveCustomNotifySound,
  saveNotifyPreferences,
  type NotifyPreferences,
  type NotifyToneId,
} from "@/lib/workbench-notify";
import {
  DccButton,
  DccCheckbox,
  DccSelect,
  PanelSection,
} from "@/components/ui/dcc-primitives";

export interface NotifyPreferencesSectionProps {
  accountId: string;
}

export function NotifyPreferencesSection({
  accountId,
}: NotifyPreferencesSectionProps) {
  const [prefs, setPrefs] = useState<NotifyPreferences>(() =>
    loadNotifyPreferences(accountId)
  );
  const [statusMsg, setStatusMsg] = useState("");
  const [statusErr, setStatusErr] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const commit = (patch: Partial<NotifyPreferences>, msg?: string) => {
    const next = saveNotifyPreferences(accountId, { ...prefs, ...patch });
    setPrefs(next);
    if (msg) {
      setStatusErr(false);
      setStatusMsg(msg);
    }
    return next;
  };

  const handlePreview = async (override?: Partial<NotifyPreferences>) => {
    try {
      setStatusErr(false);
      await playNotifySound(accountId, override ?? prefs);
    } catch {
      setStatusErr(true);
      setStatusMsg("声音播放失败，请检查音频格式与系统音量。");
    }
  };

  const handleUploadCustom = async (file?: File | null) => {
    if (!file || uploading) return;
    setUploading(true);
    setStatusErr(false);
    setStatusMsg("正在校验音频...");
    try {
      const name = await saveCustomNotifySound(accountId, file);
      const next = commit(
        { soundEnabled: true, tone: "custom", customSoundName: name },
        `已保存自定义提示音：${name}`
      );
      await handlePreview(next);
    } catch (err) {
      setStatusErr(true);
      setStatusMsg(
        err instanceof Error
          ? err.message
          : "音频无法解码，请使用 MP3、WAV 或 M4A（≤ 15 秒 / ≤ 5 MB）。"
      );
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveCustom = async () => {
    try {
      await removeCustomNotifySound(accountId);
      commit(
        {
          customSoundName: undefined,
          tone: prefs.tone === "custom" ? "glass" : prefs.tone,
        },
        "已移除自定义提示音"
      );
    } catch {
      setStatusErr(true);
      setStatusMsg("移除自定义音频失败，请重试。");
    }
  };

  const handleToggleDesktop = async (enabled: boolean) => {
    if (!enabled) {
      commit({ desktopEnabled: false }, "已关闭桌面提醒");
      return;
    }
    const perm = await requestDesktopNotifyPermission();
    if (perm === "granted") {
      commit({ desktopEnabled: true }, "已开启后台桌面提醒");
    } else if (perm === "unsupported") {
      setStatusErr(true);
      setStatusMsg("当前浏览器不支持桌面提醒，仍可使用完成提示音。");
    } else {
      commit({ desktopEnabled: false });
      setStatusErr(true);
      setStatusMsg("浏览器未授予通知权限，请在站点设置中允许通知。");
    }
  };

  const toneOptions: Array<{ value: NotifyToneId; label: string }> = [
    ...BUILTIN_NOTIFY_TONES.map((t) => ({ value: t.id, label: t.name })),
    ...(prefs.customSoundName
      ? [{ value: "custom" as const, label: `自定义 · ${prefs.customSoundName}` }]
      : []),
  ];

  return (
    <PanelSection title="完成提示音与桌面提醒" defaultOpen={false}>
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac"
        className="sr-only"
        onChange={(e) => {
          void handleUploadCustom(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <div className="space-y-2.5">
        <p className="text-[10px] leading-relaxed text-[#8E8E96]">
          切去 PS 修片或回复微信时，生图完成后自动发声并提醒，防止漏单。音频仅保存在本机浏览器。
        </p>

        <DccCheckbox
          checked={prefs.soundEnabled}
          onChange={(soundEnabled) =>
            commit({ soundEnabled }, soundEnabled ? "已开启完成提示音" : "已关闭完成提示音")
          }
          label="出片完成时播放提示音"
        />

        <div className="flex items-center gap-1.5">
          <span className="w-[56px] shrink-0 text-[11px] text-[#A4A4AC]">
            提示音
          </span>
          <DccSelect<NotifyToneId>
            ariaLabel="完成提示音"
            value={prefs.tone}
            disabled={uploading}
            onChange={(tone) => {
              const next = commit({ tone }, "已更新提示音");
              void handlePreview(next);
            }}
            className="flex-1"
            options={toneOptions}
          />
          <DccButton
            variant="secondary"
            size="xs"
            icon={<Volume2 className="h-3 w-3" />}
            onClick={() => void handlePreview()}
          >
            试听
          </DccButton>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="kada-notify-vol" className="w-[56px] shrink-0 text-[11px] text-[#A4A4AC]">
            音量
          </label>
          <input
            id="kada-notify-vol"
            type="range"
            min={0}
            max={100}
            value={Math.round(prefs.volume * 100)}
            onChange={(e) =>
              setPrefs((prev) => ({
                ...prev,
                volume: Number(e.target.value) / 100,
              }))
            }
            onMouseUp={() => {
              const next = commit({ volume: prefs.volume });
              void handlePreview(next);
            }}
            onKeyUp={() => {
              const next = commit({ volume: prefs.volume });
              void handlePreview(next);
            }}
            className="flex-1 accent-[#C89352]"
          />
          <span className="dcc-mono w-[34px] text-right text-[10px] text-[#B4B4BC]">
            {Math.round(prefs.volume * 100)}%
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[10px] text-[#7E7E86]">
            {prefs.customSoundName
              ? `自定义：${prefs.customSoundName}`
              : "支持 MP3 / WAV / M4A（≤ 15 秒 / ≤ 5 MB）"}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <DccButton
              variant="secondary"
              size="xs"
              loading={uploading}
              icon={<Upload className="h-3 w-3" />}
              onClick={() => fileInputRef.current?.click()}
            >
              上传音频
            </DccButton>
            {prefs.customSoundName && (
              <DccButton
                variant="ghost"
                size="xs"
                icon={<Trash2 className="h-3 w-3" />}
                onClick={() => void handleRemoveCustom()}
              >
                移除
              </DccButton>
            )}
          </div>
        </div>

        <div className="h-[1px] bg-[#222226]" />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Bell className="h-3 w-3 text-[#C89352]" />
            <DccCheckbox
              checked={prefs.desktopEnabled}
              onChange={(checked) => void handleToggleDesktop(checked)}
              label="后台标签页弹出系统桌面提醒"
            />
          </div>
        </div>

        {statusMsg && (
          <p
            role="status"
            className={`text-[10px] ${
              statusErr ? "text-[#F0A0A4]" : "text-[#C89352]"
            }`}
          >
            {statusMsg}
          </p>
        )}
      </div>
    </PanelSection>
  );
}

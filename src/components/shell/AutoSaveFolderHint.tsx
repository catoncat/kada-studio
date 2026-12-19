"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, FolderOpen, PauseCircle } from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import {
  formatAutoSaveFolderPath,
  formatAutoSaveSubdirLabel,
} from "@/lib/idb";
import type { WorkspaceId } from "@/types/kada";

export interface AutoSaveFolderHintProps {
  workspace?: WorkspaceId;
  /** Prefer importing folder photos when empty, or mounting folder for existing items. */
  preferFolderImport?: boolean;
  className?: string;
}

export function AutoSaveFolderHint({
  workspace,
  preferFolderImport = false,
  className = "",
}: AutoSaveFolderHintProps): React.JSX.Element {
  const {
    orderName,
    activeWorkspace,
    settings,
    updateSettings,
    directoryPickerSupported,
    outputDirHandle,
    outputDirPermission,
    selectOutputDirectory,
    importPhotosFromFolder,
    requestOutputDirectoryPermission,
    setSettingsOpen,
  } = useKadaStore();

  const targetWs = workspace ?? activeWorkspace;
  const subdirLabel = formatAutoSaveSubdirLabel(
    settings.autoSaveSubfolderMode,
    orderName,
    targetWs
  );
  const fullPath = outputDirHandle
    ? formatAutoSaveFolderPath(
        outputDirHandle.name,
        settings.autoSaveSubfolderMode,
        orderName,
        targetWs
      )
    : "";
  const shortTarget = subdirLabel || "当前目录";

  if (!directoryPickerSupported) {
    return (
      <div
        className={`flex items-center gap-1.5 text-[10px] text-[#7E7E86] ${className}`}
      >
        <FolderOpen className="h-3 w-3 shrink-0 text-[#686870]" />
        <span className="truncate">当前浏览器仅支持手动下载成片</span>
      </div>
    );
  }

  if (outputDirHandle) {
    const needsAuth =
      outputDirPermission === "prompt" || outputDirPermission === "denied";
    if (needsAuth) {
      return (
        <button
          type="button"
          onClick={async () => {
            const ok = await requestOutputDirectoryPermission();
            if (ok) {
              toast.success(`已恢复写入授权，成片将自动存入「${fullPath}」`);
            } else {
              setSettingsOpen(true);
            }
          }}
          title={`「${fullPath}」写入授权已过期，点击恢复`}
          className={`flex w-full min-w-0 items-center gap-1.5 rounded-[2px] border border-[#6E4D24]/60 bg-[#2B2014]/70 px-2 py-1 text-left text-[10px] text-[#F0C284] hover:border-[#C89352] hover:text-[#FFE0B5] transition-colors ${className}`}
        >
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span className="truncate">
            待授权：点此恢复自动存「{fullPath}」
          </span>
        </button>
      );
    }

    if (!settings.autoSaveToDisk) {
      return (
        <button
          type="button"
          onClick={() => {
            updateSettings({ autoSaveToDisk: true });
            toast.success(`已开启自动保存：成片将写入「${fullPath}」`);
          }}
          title={`点击重新开启自动保存至「${fullPath}」`}
          className={`flex w-full min-w-0 items-center gap-1.5 rounded-[2px] px-1 py-0.5 text-left text-[10px] text-[#8E8E96] hover:text-[#DCDCE0] transition-colors ${className}`}
        >
          <PauseCircle className="h-3 w-3 shrink-0 text-[#7E7E86]" />
          <span className="truncate">
            已暂停自动存「{fullPath}」· 点此开启
          </span>
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={() => setSettingsOpen(true)}
        title={`成片完成后自动写入「${fullPath}」（点击调整）`}
        className={`flex w-full min-w-0 items-center gap-1.5 rounded-[2px] px-1 py-0.5 text-left text-[10px] text-[#8AD2A8] hover:text-[#B8F0CE] transition-colors ${className}`}
      >
        <CheckCircle2 className="h-3 w-3 shrink-0 text-[#58C48B]" />
        <span className="truncate">自动存入「{fullPath}」</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={async () => {
        try {
          if (preferFolderImport) {
            await importPhotosFromFolder();
          } else {
            const handle = await selectOutputDirectory();
            if (handle) {
              const target = formatAutoSaveFolderPath(
                handle.name,
                settings.autoSaveSubfolderMode,
                orderName,
                targetWs
              );
              toast.success(`已设置自动保存：成片将存入「${target}」`);
            }
          }
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "选择文件夹失败");
        }
      }}
      title={`网页需授权一次文件夹，成片才会自动存入原图文件夹内的「${shortTarget}」`}
      className={`flex w-full min-w-0 items-center gap-1.5 rounded-[2px] border border-dashed border-[#34343B] bg-[#141416] px-2 py-1 text-left text-[10px] text-[#A4A4AC] hover:border-[#C89352]/70 hover:text-[#E8C088] transition-colors ${className}`}
    >
      <FolderOpen className="h-3 w-3 shrink-0 text-[#C89352]" />
      <span className="truncate">
        未选文件夹 · 点此自动存入「{shortTarget}」
      </span>
    </button>
  );
}

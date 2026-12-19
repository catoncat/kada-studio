"use client";

import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  PauseCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { formatAutoSaveFolderPath } from "@/lib/idb";
import type { TaskScope, WorkspaceId } from "@/types/kada";

export interface AutoSaveFolderHintProps {
  workspace?: WorkspaceId;
  taskScope: TaskScope;
  hasInput?: boolean;
  assignToOrder?: boolean;
  onToggleAssignToOrder?: () => void;
  className?: string;
}

export function AutoSaveFolderHint({
  workspace,
  taskScope,
  hasInput = true,
  assignToOrder = false,
  onToggleAssignToOrder,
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
    openOrderFolder,
    ensureOrderWritePermission,
    setSettingsOpen,
  } = useKadaStore();

  const targetWs = workspace ?? activeWorkspace;
  const displayOrderName = orderName || outputDirHandle?.name || "";
  const fullPath = outputDirHandle
    ? formatAutoSaveFolderPath(
        outputDirHandle.name,
        settings.autoSaveSubfolderMode,
        displayOrderName,
        targetWs
      )
    : "";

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

  // State D: No order folder bound
  if (!outputDirHandle) {
    return (
      <div
        className={`flex w-full min-w-0 items-center justify-between gap-1.5 rounded-[2px] border border-dashed border-[#34343B] bg-[#141416] px-2 py-1 text-[10px] text-[#A4A4AC] ${className}`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <FolderOpen className="h-3 w-3 shrink-0 text-[#7E7E86]" />
          <span className="truncate">临时快修：生成后手动下载</span>
        </div>
        <button
          type="button"
          onClick={() => void openOrderFolder().catch(() => {})}
          className="shrink-0 text-[#E8C088] hover:text-[#FFFFFF] transition-colors"
        >
          绑定客单
        </button>
      </div>
    );
  }

  // State C: Order folder IS bound, and user HAS loaded external scratch images
  if (taskScope === "scratch" && hasInput) {
    return (
      <div
        className={`flex w-full min-w-0 items-center justify-between gap-1.5 rounded-[2px] border border-[#6E4D24]/60 bg-[#241B11]/80 px-2 py-1 text-[10px] text-[#F0C284] ${className}`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span className="truncate" title={`外部快修图不会写入「${displayOrderName}」`}>
            外部快修图：不写入「{displayOrderName}」
          </span>
        </div>
        {onToggleAssignToOrder && (
          <button
            type="button"
            onClick={onToggleAssignToOrder}
            className="shrink-0 rounded-[2px] border border-[#C89352]/60 bg-[#C89352]/16 px-1.5 py-[1px] text-[9.5px] font-medium text-[#FCE0B8] hover:bg-[#C89352]/28 transition-colors"
          >
            归入本单
          </button>
        )}
      </div>
    );
  }

  // State B: Order task, but handle permission is prompt/denied (e.g. after F5 reload)
  const needsAuth =
    outputDirPermission === "prompt" || outputDirPermission === "denied";
  if (needsAuth) {
    return (
      <div
        className={`flex w-full min-w-0 items-center justify-between gap-1.5 rounded-[2px] border border-[#6E4D24]/65 bg-[#2B2014]/75 px-2 py-1 text-[10px] text-[#F0C284] ${className}`}
      >
        <button
          type="button"
          onClick={async () => {
            const ok = await ensureOrderWritePermission();
            if (ok) {
              toast.success(`已恢复写入授权，成片将自动存入「${fullPath}」`);
            } else {
              setSettingsOpen(true);
            }
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:text-[#FFE0B5] transition-colors"
        >
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span className="truncate">
            点击生成恢复「{fullPath}」写入授权
          </span>
        </button>
        {assignToOrder && onToggleAssignToOrder && (
          <button
            type="button"
            onClick={onToggleAssignToOrder}
            className="shrink-0 text-[9.5px] text-[#A4A4AC] hover:text-[#FFFFFF]"
          >
            改回临时
          </button>
        )}
      </div>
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
        className={`flex w-full min-w-0 items-center gap-1.5 rounded-[2px] px-1 py-0.5 text-left text-[10px] text-[#8E8E96] hover:text-[#DCDCE0] transition-colors ${className}`}
      >
        <PauseCircle className="h-3 w-3 shrink-0 text-[#7E7E86]" />
        <span className="truncate">
          已暂停自动存「{fullPath}」· 点此开启
        </span>
      </button>
    );
  }

  // Empty input while order folder is bound: calm readiness line instead of warning
  if (!hasInput) {
    return (
      <button
        type="button"
        onClick={() => setSettingsOpen(true)}
        title={`本单素材完成后将自动存入「${fullPath}」（点击调整）`}
        className={`flex w-full min-w-0 items-center gap-1.5 px-1 py-0.5 text-left text-[10px] text-[#8E8E96] hover:text-[#DCDCE0] transition-colors ${className}`}
      >
        <FolderOpen className="h-3 w-3 shrink-0 text-[#58C48B]/80" />
        <span className="truncate">本单素材将自动存入「{fullPath}」</span>
      </button>
    );
  }

  // State A: Order task + granted + autoSaveToDisk enabled
  return (
    <div
      className={`flex w-full min-w-0 items-center justify-between gap-1.5 px-1 py-0.5 text-[10px] text-[#8AD2A8] ${className}`}
    >
      <button
        type="button"
        onClick={() => setSettingsOpen(true)}
        title={`成片完成后自动存入「${fullPath}」（点击调整）`}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:text-[#B8F0CE] transition-colors"
      >
        <CheckCircle2 className="h-3 w-3 shrink-0 text-[#58C48B]" />
        <span className="truncate">自动存入「{fullPath}」</span>
      </button>
      {assignToOrder && onToggleAssignToOrder && (
        <button
          type="button"
          onClick={onToggleAssignToOrder}
          className="shrink-0 text-[9.5px] text-[#9E9EA6] hover:text-[#FFFFFF]"
        >
          改回临时
        </button>
      )}
    </div>
  );
}

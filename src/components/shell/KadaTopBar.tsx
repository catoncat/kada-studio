"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  FolderOpen,
  HelpCircle,
  History,
  MessageSquarePlus,
  Pencil,
  Radio,
  RefreshCw,
  Settings,
  ShieldCheck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { formatAutoSaveFolderPath } from "@/lib/idb";
import { WORKSPACE_ITEMS } from "@/types/kada";
import { DccButton, DccCheckbox } from "@/components/ui/dcc-primitives";
import { JobsQueuePopover } from "@/components/shell/JobsQueuePopover";
import { AccountControls } from "@/components/shell/AccountControls";
import { PwaInstallButton } from "@/components/shell/PwaInstallButton";
import { useShipboxFeedback } from "@/components/shell/ShipboxFeedbackBridge";
import type { Account } from "@/lib/server/accounts";

const TOOL_BASE =
  "relative inline-flex h-[22px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[2px] border border-transparent text-[11px] text-[#A4A4AC] transition-colors hover:bg-[#222226] hover:text-[#E4E4E8] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]";
const TOOL_TEXT = `${TOOL_BASE} px-2`;
const TOOL_ICON = `${TOOL_BASE} w-[22px]`;
const TOOL_ICON_SIZE = "h-[12px] w-[12px] shrink-0";
const TOOL_DIVIDER = "mx-1.5 h-3.5 w-[1px] shrink-0 bg-[#2A2A2E]";

export function KadaTopBar({
  account,
  hasReleaseNotes = false,
  hasUnseenReleaseNotes = false,
  onOpenReleaseNotes,
}: {
  account: Account;
  hasReleaseNotes?: boolean;
  hasUnseenReleaseNotes?: boolean;
  onOpenReleaseNotes?: () => void;
}) {
  const shipbox = useShipboxFeedback();
  const {
    orderName,
    setOrderName,
    openOrderFolder,
    rescanOrderFolder,
    closeOrderSession,
    resetOrderSession,
    persistOrderSession,
    activeWorkspace,
    setActiveWorkspace,
    rawPool,
    deliverables,
    scratchDeliverables,
    settings,
    directoryPickerSupported,
    outputDirHandle,
    outputDirPermission,
    ensureOrderWritePermission,
    watchFolderActive,
    setWatchFolderActive,
    setSettingsOpen,
    setGuideOpen,
  } = useKadaStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(orderName);
  const [scanning, setScanning] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isEditingName) {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }
  }, [isEditingName]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setIsEditingName(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        setIsEditingName(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [menuOpen]);

  const displayOrderName = orderName || outputDirHandle?.name || "";
  const savePathLabel = outputDirHandle
    ? formatAutoSaveFolderPath(
        outputDirHandle.name,
        settings.autoSaveSubfolderMode,
        displayOrderName,
        activeWorkspace
      )
    : "";
  const needsAuth =
    Boolean(outputDirHandle) &&
    (outputDirPermission === "prompt" || outputDirPermission === "denied");
  const isAutoSaveActive =
    Boolean(outputDirHandle) &&
    settings.autoSaveToDisk &&
    outputDirPermission === "granted";

  const commitOrderName = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== displayOrderName) {
      setOrderName(trimmed);
    }
    setIsEditingName(false);
  };

  const handleOpenFolder = async () => {
    setMenuOpen(false);
    try {
      await openOrderFolder();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "打开客单文件夹失败");
    }
  };

  const handleRescan = async () => {
    setScanning(true);
    try {
      await rescanOrderFolder();
    } finally {
      setScanning(false);
    }
  };

  const handleCloseOrder = async () => {
    setMenuOpen(false);
    await closeOrderSession();
    toast.info("已关闭当前客单，回到临时快修模式");
  };

  const handleClearUnbound = async () => {
    await resetOrderSession();
    toast.success("已清空临时快修会话");
  };

  return (
    <header className="flex h-[34px] shrink-0 items-center justify-between gap-3 border-b border-[#0B0B0C] bg-[#18181A] px-2.5 select-none">
      {/* Left: Brand + Unified Order Session Anchor + Workspace Tabs */}
      <div className="flex min-w-0 items-center h-full">
        {/* Brand mark */}
        <div className="flex shrink-0 items-center gap-1.5 pr-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icon.svg"
            alt="KADA"
            width={16}
            height={16}
            className="h-4 w-4 shrink-0"
          />
          <span className="text-[12px] font-semibold tracking-[0.12em] text-[#F0F0F4]">
            KADA
          </span>
        </div>

        <span className="mx-1 h-3.5 w-[1px] shrink-0 bg-[#262629]" />

        {/* Single Global Order Session Anchor */}
        <div ref={menuRef} className="relative flex min-w-0 items-center gap-1 px-1">
          {!outputDirHandle ? (
            <>
              {directoryPickerSupported ? (
                <button
                  type="button"
                  data-testid="topbar-open-order"
                  onClick={() => void handleOpenFolder()}
                  title="打开客单文件夹：自动扫描 1~2 层原片（跳过特效目录），所有工序成片默认存入该文件夹的「特效」"
                  className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[2px] border border-[#C89352]/60 bg-[#C89352]/14 px-2 text-[11px] font-medium text-[#F0CFA0] hover:border-[#C89352] hover:bg-[#C89352]/24 hover:text-[#FFFFFF] transition-colors whitespace-nowrap"
                >
                  <FolderOpen className="h-3 w-3 shrink-0" />
                  <span>打开客单文件夹</span>
                </button>
              ) : null}
              <span
                data-testid="topbar-scratch-badge"
                className="inline-flex h-[20px] shrink-0 items-center rounded-[2px] border border-[#2C2C32] bg-[#141416] px-1.5 text-[10px] text-[#8E8E96] whitespace-nowrap"
                title="未绑定客单文件夹，生成结果仅保留在临时快修画布供手动下载"
              >
                临时快修
              </span>
              {(rawPool.length > 0 ||
                deliverables.length > 0 ||
                scratchDeliverables.length > 0) && (
                <button
                  type="button"
                  onClick={() => void handleClearUnbound()}
                  title="清空当前临时内容"
                  aria-label="清空临时内容"
                  className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[2px] text-[#7E7E86] hover:bg-[#222226] hover:text-[#E4E4E8]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                data-testid="topbar-order-capsule"
                onClick={() => setMenuOpen((v) => !v)}
                title={`当前客单：${displayOrderName} · 保存至「${savePathLabel}」`}
                className={`inline-flex h-[22px] min-w-0 max-w-[230px] items-center gap-1.5 rounded-[2px] border px-2 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352] ${
                  needsAuth
                    ? "border-[#6E4D24] bg-[#2B2014] text-[#F0C284] hover:border-[#C89352]"
                    : "border-[#2D3D35] bg-[#16211B] text-[#E4E4E8] hover:border-[#3D5E4C]"
                }`}
              >
                <FolderOpen
                  className={`h-3 w-3 shrink-0 ${
                    needsAuth ? "text-[#F0C284]" : "text-[#58C48B]"
                  }`}
                />
                <span className="truncate font-medium">{displayOrderName}</span>
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    needsAuth
                      ? "bg-[#E8BA7E]"
                      : isAutoSaveActive
                        ? "bg-[#58C48B]"
                        : "bg-[#6E6E76]"
                  }`}
                />
                {watchFolderActive && (
                  <Radio
                    className="h-2.5 w-2.5 shrink-0 text-[#58C48B]"
                    aria-label="正在监听新增原片"
                  />
                )}
                <ChevronDown className="h-3 w-3 shrink-0 text-[#8E8E96]" />
              </button>

              {menuOpen && (
                <div
                  role="dialog"
                  aria-label="客单文件夹管理"
                  className="absolute left-0 top-[29px] z-50 w-[272px] rounded-[3px] border border-[#2C2C32] bg-[#1B1B1D] p-2.5 shadow-[0_14px_32px_rgba(0,0,0,0.75)] space-y-2"
                >
                  <div className="space-y-1 border-b border-[#25252A] pb-2">
                    <div className="flex items-center justify-between gap-2">
                      {isEditingName ? (
                        <input
                          ref={nameInputRef}
                          type="text"
                          aria-label="客单名称"
                          value={nameDraft}
                          onChange={(e) => setNameDraft(e.target.value)}
                          onBlur={commitOrderName}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitOrderName();
                            if (e.key === "Escape") setIsEditingName(false);
                          }}
                          className="h-[22px] min-w-0 flex-1 rounded-[2px] border border-[#C89352] bg-[#111113] px-1.5 text-[11px] text-[#E4E4E8] focus:outline-none"
                        />
                      ) : (
                        <div className="flex min-w-0 items-center gap-1">
                          <span className="truncate text-[11.5px] font-medium text-[#F0F0F4]">
                            {displayOrderName}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setNameDraft(displayOrderName);
                              setIsEditingName(true);
                            }}
                            title="修改显示名称"
                            className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[2px] text-[#7E7E86] hover:bg-[#26262A] hover:text-[#E4E4E8]"
                          >
                            <Pencil className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      )}
                      <span className="dcc-mono shrink-0 text-[10px] text-[#8E8E96]">
                        {rawPool.length}P
                      </span>
                    </div>

                    <div
                      className={`dcc-mono truncate text-[10px] ${
                        needsAuth ? "text-[#F0C284]" : "text-[#8AD2A8]"
                      }`}
                      title={savePathLabel}
                    >
                      {needsAuth
                        ? `待授权 · ${savePathLabel}`
                        : isAutoSaveActive
                          ? `自动存入：${savePathLabel}`
                          : `已暂停自动保存 · ${savePathLabel}`}
                    </div>

                    {needsAuth && (
                      <DccButton
                        size="xs"
                        variant="accent"
                        icon={<AlertTriangle className="h-3 w-3" />}
                        className="mt-1 w-full"
                        onClick={async () => {
                          const ok = await ensureOrderWritePermission();
                          if (ok) toast.success(`已恢复「${savePathLabel}」写入授权`);
                        }}
                      >
                        恢复写入授权
                      </DccButton>
                    )}
                  </div>

                  <div className="space-y-1">
                    <DccButton
                      size="xs"
                      variant="secondary"
                      icon={<FolderOpen className="h-3 w-3 text-[#C89352]" />}
                      className="w-full justify-start"
                      onClick={() => void handleOpenFolder()}
                    >
                      切换其他客单文件夹
                    </DccButton>
                    <DccButton
                      size="xs"
                      variant="secondary"
                      loading={scanning}
                      icon={<RefreshCw className="h-3 w-3" />}
                      className="w-full justify-start"
                      onClick={() => void handleRescan()}
                    >
                      重新扫描新增原片
                    </DccButton>
                    <div className="rounded-[2px] border border-[#242429] bg-[#141416] px-2 py-1.5">
                      <DccCheckbox
                        checked={watchFolderActive}
                        onChange={(checked) => setWatchFolderActive(checked)}
                        label="实时监听该目录新增原片（跳过特效）"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[#25252A] pt-2">
                    <span className="text-[10px] text-[#7E7E86]">
                      切换/关闭不影响后台已在跑任务
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCloseOrder()}
                      className="shrink-0 text-[10.5px] text-[#F0A0A4] hover:text-[#FFCFD1]"
                    >
                      关闭客单
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <span className="mx-1.5 h-3.5 w-[1px] shrink-0 bg-[#262629]" />

        {/* Flush Workspace Tabs */}
        <nav
          aria-label="工作台工序切换"
          className="flex h-full items-stretch shrink-0"
        >
          {WORKSPACE_ITEMS.map((item) => {
            const active = activeWorkspace === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                title={`${item.label} (Alt+${item.shortcut}) · ${item.shortDesc}`}
                onClick={() => setActiveWorkspace(item.id)}
                className={[
                  "relative flex h-[34px] items-center px-3 text-[12px] font-medium whitespace-nowrap rounded-none transition-colors",
                  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#C89352]",
                  active
                    ? "bg-[#252529] text-[#F0F0F4]"
                    : "bg-transparent text-[#9A9AA2] hover:bg-[#1E1E21] hover:text-[#D4D4DA]",
                ].join(" ")}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-[#C89352]"
                  />
                )}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Right: status ledger | account | help & preferences */}
      <div className="flex shrink-0 items-center gap-0.5">
        {(rawPool.length > 0 ||
          deliverables.length > 0 ||
          scratchDeliverables.length > 0) && (
          <span className="dcc-mono whitespace-nowrap px-1.5 text-[11px] text-[#8E8E96]">
            {rawPool.length > 0 || deliverables.length > 0
              ? `客片 ${rawPool.length} · 成片 ${deliverables.length}`
              : ""}
            {scratchDeliverables.length > 0
              ? `${rawPool.length > 0 || deliverables.length > 0 ? " · " : ""}临时 ${scratchDeliverables.length}`
              : ""}
          </span>
        )}
        <JobsQueuePopover />

        <span aria-hidden="true" className={TOOL_DIVIDER} />

        {account.role === "admin" && (
          <a href="/admin" title="管理后台" className={TOOL_TEXT}>
            <ShieldCheck className={TOOL_ICON_SIZE} />
            <span>管理后台</span>
          </a>
        )}
        <AccountControls
          variant="ghost"
          username={account.username}
          beforeSignOut={persistOrderSession}
        />

        <span aria-hidden="true" className={TOOL_DIVIDER} />

        <PwaInstallButton className={TOOL_TEXT} iconClassName={TOOL_ICON_SIZE} />

        {shipbox.enabled && (
          <button
            type="button"
            onClick={() => shipbox.openFeedback("mark")}
            title="在当前页面圈出问题，工具条里可查看反馈记录"
            aria-label="反馈当前页面"
            className={TOOL_TEXT}
          >
            <MessageSquarePlus className={TOOL_ICON_SIZE} />
            <span>反馈</span>
            {shipbox.cartCount > 0 && (
              <span className="dcc-mono rounded-full bg-[#C89352] px-1 text-[10px] font-semibold leading-[14px] text-[#131315]">
                {shipbox.cartCount}
              </span>
            )}
            {shipbox.unreadCount > 0 && shipbox.cartCount === 0 && (
              <span
                aria-label={`${shipbox.unreadCount} 条未读反馈回复`}
                className="absolute right-[3px] top-[3px] h-[5px] w-[5px] rounded-full bg-[#C89352]"
              />
            )}
          </button>
        )}

        {hasReleaseNotes && onOpenReleaseNotes && (
          <button
            type="button"
            onClick={onOpenReleaseNotes}
            title="更新日志"
            aria-label="打开更新日志"
            className={TOOL_ICON}
          >
            <History className={TOOL_ICON_SIZE} />
            {hasUnseenReleaseNotes && (
              <span
                aria-label="有新的更新日志"
                className="absolute right-[3px] top-[3px] h-[5px] w-[5px] rounded-full bg-[#C89352]"
              />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => setGuideOpen(true)}
          title="使用说明书 (?)"
          aria-label="打开使用说明书"
          className={TOOL_TEXT}
        >
          <HelpCircle className={TOOL_ICON_SIZE} />
          <span>使用指南</span>
        </button>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="偏好设置 (⌘,)"
          aria-label="偏好设置"
          className={TOOL_ICON}
        >
          <Settings className={TOOL_ICON_SIZE} />
        </button>
      </div>
    </header>
  );
}

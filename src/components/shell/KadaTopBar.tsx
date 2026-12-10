"use client";

import React, { useEffect, useRef, useState } from "react";
import { FilePlus2, HelpCircle, History, Loader2, MessageSquarePlus, Pencil, Settings } from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { WORKSPACE_ITEMS } from "@/types/kada";
import { DccButton } from "@/components/ui/dcc-primitives";
import { JobsQueuePopover } from "@/components/shell/JobsQueuePopover";

import { AccountControls } from "@/components/shell/AccountControls";
import { useShipboxFeedback } from "@/components/shell/ShipboxFeedbackBridge";
import type { Account } from "@/lib/server/accounts";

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
    resetOrderSession,
    persistOrderSession,
    activeWorkspace,
    setActiveWorkspace,
    rawPool,
    deliverables,
    loadSampleStudioOrder,
    isLoadingSampleOrder,
    setSettingsOpen,
    setGuideOpen,
  } = useKadaStore();

  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(orderName);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [confirmNewOpen, setConfirmNewOpen] = useState(false);
  const confirmPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isEditingName) {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }
  }, [isEditingName]);

  useEffect(() => {
    if (!confirmNewOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        confirmPopoverRef.current &&
        !confirmPopoverRef.current.contains(e.target as Node)
      ) {
        setConfirmNewOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirmNewOpen(false);
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [confirmNewOpen]);

  const commitOrderName = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== orderName) {
      setOrderName(trimmed);
    } else {
      setNameDraft(orderName);
    }
    setIsEditingName(false);
  };

  const handleOrderNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitOrderName();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setNameDraft(orderName);
      setIsEditingName(false);
    }
  };

  const handleRequestNewOrder = async () => {
    const hasSessionData = rawPool.length > 0 || deliverables.length > 0;
    if (!hasSessionData) {
      await resetOrderSession();
      toast.success("已初始化新客单工作区");
      return;
    }
    setConfirmNewOpen((v) => !v);
  };

  const handleConfirmResetOrder = async () => {
    setConfirmNewOpen(false);
    await resetOrderSession();
    toast.success("已清空当前客单并新建空白客单");
  };

  const handleLoadSample = async () => {
    try {
      const res = await loadSampleStudioOrder();
      toast.success(`已载入演示客单 (${res.rawPool.length} 张原图 + 三视图身份卡)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "载入演示客单失败");
    }
  };

  return (
    <header className="flex h-[34px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-2.5 select-none">
      {/* Left: Brand + Order Switcher + 5 Flush Workspace Tabs */}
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

        {/* Inline Editable Order Name + New Order Confirm */}
        <div className="relative flex shrink-0 items-center gap-0.5 px-1">
          {isEditingName ? (
            <input
              ref={nameInputRef}
              type="text"
              aria-label="客单名称"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitOrderName}
              onKeyDown={handleOrderNameKeyDown}
              className="h-[22px] w-[144px] rounded-[2px] border border-[#C89352] bg-[#111113] px-1.5 text-[11px] text-[#E4E4E8] focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setNameDraft(orderName);
                setIsEditingName(true);
              }}
              title="点击编辑客单名称"
              className="group inline-flex h-[22px] max-w-[152px] items-center gap-1 rounded-[2px] px-1.5 text-[11px] text-[#B4B4BC] hover:bg-[#222226] hover:text-[#F0F0F4] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
            >
              <span className="truncate">{orderName}</span>
              <Pencil className="h-2.5 w-2.5 shrink-0 text-[#686870] opacity-0 group-hover:opacity-100 transition-opacity" />
            </button>
          )}

          <div ref={confirmPopoverRef} className="relative flex items-center">
            <button
              type="button"
              onClick={handleRequestNewOrder}
              title="新建 / 清空客单"
              aria-label="新建或清空客单"
              className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#222226] hover:text-[#E4E4E8] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
            </button>

            {confirmNewOpen && (
              <div
                role="dialog"
                aria-label="确认新建客单"
                className="absolute left-0 top-[29px] z-50 w-[224px] rounded-[3px] border border-[#2A2A2E] bg-[#1B1B1D] p-2.5 shadow-[0_12px_28px_rgba(0,0,0,0.7)]"
              >
                <div className="text-[11px] font-medium text-[#E4E4E8]">
                  新建空白客单？
                </div>
                <div className="mt-1 text-[10px] leading-[14px] text-[#8E8E96]">
                  将清空当前客片池（{rawPool.length}）与成片墙（{deliverables.length}），门店自建主题保留。
                </div>
                <div className="mt-2.5 flex items-center justify-end gap-1.5">
                  <DccButton
                    variant="ghost"
                    size="xs"
                    onClick={() => setConfirmNewOpen(false)}
                  >
                    取消
                  </DccButton>
                  <DccButton
                    variant="danger"
                    size="xs"
                    onClick={handleConfirmResetOrder}
                  >
                    确认新建
                  </DccButton>
                </div>
              </div>
            )}
          </div>
        </div>

        <span className="mx-1.5 h-3.5 w-[1px] shrink-0 bg-[#262629]" />

        {/* 5 Flush 4-char Workspace Tabs */}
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

      {/* Right: Asset Readout / Sample Loader + Jobs Queue + Settings */}
      <div className="flex shrink-0 items-center gap-1.5">
        {rawPool.length === 0 && (
          <button
            type="button"
            disabled={isLoadingSampleOrder}
            onClick={handleLoadSample}
            title="一键载入 8 张儿童摄影棚拍客片与女童三视图身份卡"
            className="inline-flex h-[22px] items-center gap-1 rounded-[2px] border border-[#2C2C30] bg-[#202024] px-2 text-[11px] text-[#C8C8D0] hover:border-[#424248] hover:bg-[#26262B] hover:text-[#F0F0F4] disabled:opacity-45 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
          >
            {isLoadingSampleOrder && (
              <Loader2 className="h-3 w-3 animate-spin text-[#C89352]" />
            )}
            <span>载入演示客单</span>
          </button>
        )}
        {(rawPool.length > 0 || deliverables.length > 0) && (
          <span className="dcc-mono whitespace-nowrap px-1.5 text-[11px] text-[#9A9AA2]">
            客片 {rawPool.length} · 成片 {deliverables.length}
          </span>
        )}

        <span className="h-3 w-[1px] bg-[#262629]" />

        <JobsQueuePopover />

        {account.role === "admin" && (
          <a href="/admin" className="inline-flex h-[22px] items-center whitespace-nowrap rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-raised)] px-2 text-[11px] hover:bg-[var(--kada-hover)]">
            管理后台
          </a>
        )}
        <AccountControls username={account.username} beforeSignOut={persistOrderSession} />

        {shipbox.enabled && (
          <button
            type="button"
            onClick={() => shipbox.openFeedback("sheet")}
            title="提交问题反馈或查看处理进度"
            aria-label="打开反馈"
            className="relative inline-flex h-[22px] items-center gap-1 rounded-[2px] border border-[#2C2C30] bg-[#202024] px-2 text-[11px] text-[#E4E4E8] hover:border-[#C89352]/70 hover:bg-[#26262B] hover:text-[#F4CE98] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 text-[#C89352]" />
            <span>反馈</span>
            {shipbox.cartCount > 0 && (
              <span className="dcc-mono rounded-full bg-[#C89352] px-1 text-[10px] font-semibold leading-[14px] text-[#131315]">
                {shipbox.cartCount}
              </span>
            )}
            {shipbox.unreadCount > 0 && shipbox.cartCount === 0 && (
              <span
                aria-label={`${shipbox.unreadCount} 条未读反馈回复`}
                className="h-1.5 w-1.5 rounded-full bg-[#C89352]"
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
            className="relative inline-flex h-[24px] w-[24px] items-center justify-center rounded-[2px] text-[#9A9AA2] hover:bg-[#242428] hover:text-[#F0F0F4] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
          >
            <History className="h-3.5 w-3.5" />
            {hasUnseenReleaseNotes && (
              <span
                aria-label="有新的更新日志"
                className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#C89352]"
              />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => setGuideOpen(true)}
          title="使用说明书 (?)"
          aria-label="打开使用说明书"
          className="inline-flex h-[22px] items-center gap-1 rounded-[2px] border border-[#2C2C30] bg-[#202024] px-2 text-[11px] text-[#E4E4E8] hover:border-[#C89352]/70 hover:bg-[#26262B] hover:text-[#F4CE98] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
        >
          <HelpCircle className="h-3.5 w-3.5 text-[#C89352]" />
          <span>使用指南</span>
        </button>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="偏好设置 (⌘,)"
          aria-label="偏好设置"
          className="inline-flex h-[24px] w-[24px] items-center justify-center rounded-[2px] text-[#9A9AA2] hover:bg-[#242428] hover:text-[#F0F0F4] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}

"use client";

import React from "react";
import { MessageSquareText, Pencil } from "lucide-react";
import type { Account } from "@/lib/server/accounts";
import type { ShipboxClientConfig } from "@/types/shipbox";
import {
  ShipboxFeedbackProvider,
  useShipboxFeedback,
} from "@/components/shell/ShipboxFeedbackBridge";

function AdminFeedbackTrigger() {
  const { enabled, unreadCount, cartCount, openFeedback } = useShipboxFeedback();
  if (!enabled) return null;

  const btnCls =
    "relative inline-flex items-center gap-1.5 rounded-[2px] border border-[var(--kada-border-strong)] px-3 py-2 text-sm text-[var(--kada-text)] hover:bg-[var(--kada-hover)]";

  return (
    <div className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => openFeedback("mark")}
        title="在当前页面圈出问题"
        className={btnCls}
      >
        <Pencil className="size-4 text-[var(--kada-amber)]" />
        <span>标注</span>
        {cartCount > 0 && (
          <span className="dcc-mono rounded-full bg-[var(--kada-amber)] px-1.5 text-[10px] font-semibold text-[#131315]">
            {cartCount}
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={() => openFeedback("history")}
        title="查看我的反馈与处理进度"
        className={btnCls}
      >
        <MessageSquareText className="size-4 text-[var(--kada-amber)]" />
        <span>我的反馈</span>
        {unreadCount > 0 && (
          <span className="dcc-mono rounded-full bg-[var(--kada-amber)] px-1.5 text-[10px] font-semibold text-[#131315]">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
    </div>
  );
}

export function AdminFeedbackButton({
  account,
  config,
  activeTab,
}: {
  account: Account;
  config: ShipboxClientConfig | null;
  activeTab: string;
}) {
  if (!config) return null;
  return (
    <ShipboxFeedbackProvider
      account={account}
      config={config}
      workspace={`admin:${activeTab}`}
    >
      <AdminFeedbackTrigger />
    </ShipboxFeedbackProvider>
  );
}

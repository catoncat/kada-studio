"use client";

import React from "react";
import { MessageSquarePlus } from "lucide-react";
import type { Account } from "@/lib/server/accounts";
import type { ShipboxClientConfig } from "@/types/shipbox";
import {
  ShipboxFeedbackProvider,
  useShipboxFeedback,
} from "@/components/shell/ShipboxFeedbackBridge";

function AdminFeedbackTrigger() {
  const { enabled, unreadCount, cartCount, openFeedback } = useShipboxFeedback();
  if (!enabled) return null;

  return (
    <button
      type="button"
      onClick={() => openFeedback("sheet")}
      className="relative inline-flex items-center gap-1.5 rounded-[2px] border border-[var(--kada-border-strong)] px-3 py-2 text-sm text-[var(--kada-text)] hover:bg-[var(--kada-hover)]"
    >
      <MessageSquarePlus className="size-4 text-[var(--kada-amber)]" />
      <span>反馈</span>
      {cartCount > 0 && (
        <span className="dcc-mono rounded-full bg-[var(--kada-amber)] px-1.5 text-[10px] font-semibold text-[#131315]">
          {cartCount}
        </span>
      )}
      {unreadCount > 0 && cartCount === 0 && (
        <span
          aria-label={`${unreadCount} 条未读回复`}
          className="h-2 w-2 rounded-full bg-[var(--kada-amber)]"
        />
      )}
    </button>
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

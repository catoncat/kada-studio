"use client";

import React from "react";
import { MessageSquarePlus } from "lucide-react";
import { useShipboxFeedback } from "@/components/shell/ShipboxFeedbackBridge";

export function ShiguangFeedbackButton({ className }: { className: string }) {
  const feedback = useShipboxFeedback();
  if (!feedback.enabled) return null;
  return (
    <button
      type="button"
      onClick={() => feedback.openFeedback("mark")}
      title="在当前页面圈出问题，工具条里可查看反馈记录"
      aria-label="反馈当前页面"
      className={className}
    >
      <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
      <span>反馈</span>
      {feedback.cartCount > 0 && (
        <span className="rounded-full bg-[#C89352] px-1 text-[10px] font-semibold leading-[14px] text-[#131315]">
          {feedback.cartCount}
        </span>
      )}
      {feedback.unreadCount > 0 && feedback.cartCount === 0 && (
        <span
          aria-label={`${feedback.unreadCount} 条未读反馈回复`}
          className="absolute right-[3px] top-[3px] h-[5px] w-[5px] rounded-full bg-[#C89352]"
        />
      )}
    </button>
  );
}

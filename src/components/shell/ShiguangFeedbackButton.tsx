"use client";

import React from "react";
import { MessageSquareText, Pencil } from "lucide-react";
import { useShipboxFeedback } from "@/components/shell/ShipboxFeedbackBridge";

export function ShiguangFeedbackButton({
  className,
  iconClassName = "h-3.5 w-3.5 shrink-0",
}: {
  className: string;
  iconClassName?: string;
}) {
  const feedback = useShipboxFeedback();
  if (!feedback.enabled) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => feedback.openFeedback("mark")}
        title="在当前页面圈出问题"
        aria-label="标注当前页面"
        className={className}
      >
        <Pencil className={iconClassName} />
        <span>标注</span>
        {feedback.cartCount > 0 && (
          <span className="dcc-mono rounded-full bg-[#C89352] px-1 text-[10px] font-semibold leading-[14px] text-[#131315]">
            {feedback.cartCount}
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={() => feedback.openFeedback("history")}
        title="查看我的反馈与处理进度"
        aria-label={
          feedback.unreadCount > 0
            ? `我的反馈，${feedback.unreadCount} 条未读回复`
            : "我的反馈"
        }
        className={className}
      >
        <MessageSquareText className={iconClassName} />
        <span>我的反馈</span>
        {feedback.unreadCount > 0 && (
          <span className="dcc-mono rounded-full bg-[#C89352] px-1 text-[10px] font-semibold leading-[14px] text-[#131315]">
            {feedback.unreadCount > 99 ? "99+" : feedback.unreadCount}
          </span>
        )}
      </button>
    </>
  );
}

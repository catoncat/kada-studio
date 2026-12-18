"use client";

import React, { useEffect } from "react";
import { Check, Eye, Loader2, RotateCcw, X } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";

export type ThemePreviewStatus = "generating" | "ready" | "error";

export interface ThemePreviewModalProps {
  themeName: string;
  variantName: string;
  photoName: string;
  photoUrl: string;
  status: ThemePreviewStatus;
  statusMessage?: string;
  previewUrl?: string;
  errorMessage?: string;
  resultUnknown?: boolean;
  onRetry: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ThemePreviewModal({
  themeName,
  variantName,
  photoName,
  photoUrl,
  status,
  statusMessage,
  previewUrl,
  errorMessage,
  resultUnknown,
  onRetry,
  onCancel,
  onConfirm,
}: ThemePreviewModalProps): React.JSX.Element {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onCancel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="主题效果预览"
      data-testid="theme-preview-modal"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-[860px] flex-col overflow-hidden rounded-[4px] border border-[#2C2C32] bg-[#1B1B1D] shadow-2xl">
        <div className="flex h-[42px] shrink-0 items-center justify-between gap-3 border-b border-[#0B0B0C] bg-[#161618] px-3">
          <div className="flex min-w-0 items-center gap-2">
            <Eye className="h-3.5 w-3.5 shrink-0 text-[#C89352]" />
            <span className="truncate text-[12px] font-medium text-[#E8C088]">
              效果预览 · {themeName}
              {variantName ? ` · ${variantName}` : ""}
            </span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="关闭预览"
            title="关闭预览（不保存）"
            className="flex h-[22px] w-[22px] items-center justify-center rounded-[2px] text-[#9E9EA6] hover:bg-[#242428] hover:text-[#FFFFFF] transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col overflow-hidden rounded-[2px] border border-[#262629] bg-[#111113]">
              <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden">
                <ThumbnailImg
                  src={photoUrl}
                  maxSide={900}
                  alt={photoName}
                  className="h-full w-full object-contain"
                />
                <span className="dcc-mono absolute left-1.5 top-1.5 rounded-[2px] bg-[#111113]/88 px-1.5 py-[2px] text-[9px] leading-none text-[#DCDCE0]">
                  原图
                </span>
              </div>
              <div className="truncate border-t border-[#202024] px-2 py-1 text-[10px] text-[#B4B4BC]">
                {photoName}
              </div>
            </div>

            <div className="flex flex-col overflow-hidden rounded-[2px] border border-[#C89352]/55 bg-[#111113]">
              <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden">
                {status === "ready" && previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewUrl}
                    alt={`${themeName} 套用预览`}
                    data-testid="theme-preview-img"
                    className="h-full w-full object-contain"
                  />
                ) : status === "generating" ? (
                  <div className="flex flex-col items-center justify-center gap-2 px-4 text-center">
                    <Loader2 className="h-5 w-5 animate-spin text-[#C89352]" />
                    <span className="text-[11px] text-[#E8C088]">
                      {statusMessage || "正在生成套用效果预览..."}
                    </span>
                    <span className="text-[10px] leading-relaxed text-[#7E7E86]">
                      正在按所选主题生成预览图，请稍候
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 px-4 text-center">
                    <span className="text-[11px] text-[#F0A0A4]">
                      预览生成失败
                    </span>
                    {errorMessage ? (
                      <span className="break-all text-[10px] leading-relaxed text-[#9E9EA6]">
                        {errorMessage}
                      </span>
                    ) : null}
                  </div>
                )}
                <span className="dcc-mono absolute left-1.5 top-1.5 rounded-[2px] bg-[#111113]/88 px-1.5 py-[2px] text-[9px] leading-none text-[#E8C088]">
                  套用后预览
                </span>
              </div>
              <div className="truncate border-t border-[#202024] px-2 py-1 text-[10px] text-[#E8C088]">
                {themeName}
                {variantName ? ` · ${variantName}` : ""}
              </div>
            </div>
          </div>

          <p className="mt-2 rounded-[2px] border border-[#242428] bg-[#141416] px-2 py-1.5 text-[10px] leading-relaxed text-[#8E8E96]">
            {resultUnknown
              ? "上游请求结果不确定，网关可能已生成并扣费，请先核对记录后再决定是否重试。"
              : "预览会调用一次生图；取消或关闭不会写入成片墙，也不改动现有作品，确认套用后才会保存为成片。"}
          </p>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#0B0B0C] bg-[#18181A] px-3 py-2">
          <span className="truncate text-[10px] text-[#7E7E86]">
            确认后按原流程保存成片
          </span>
          <div className="flex items-center gap-1.5">
            {status === "error" && !resultUnknown ? (
              <DccButton
                size="sm"
                variant="secondary"
                icon={<RotateCcw className="h-3 w-3" />}
                onClick={onRetry}
              >
                重新预览
              </DccButton>
            ) : null}
            <DccButton size="sm" variant="secondary" onClick={onCancel}>
              取消
            </DccButton>
            <DccButton
              size="sm"
              variant="accent"
              disabled={status !== "ready"}
              icon={<Check className="h-3 w-3" />}
              onClick={onConfirm}
            >
              确认套用
            </DccButton>
          </div>
        </div>
      </div>
    </div>
  );
}

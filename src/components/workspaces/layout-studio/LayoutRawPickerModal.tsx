"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import type { RawPhotoItem } from "@/types/kada";
import { DccButton } from "@/components/ui/dcc-primitives";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";
import {
  isEditableEventTarget,
  isSelectAllShortcut,
  useListMultiSelect,
  useModifierLabels,
} from "@/lib/multi-select";

export interface LayoutRawPickerModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  rawPool: RawPhotoItem[];
  multiple: boolean;
  maxSelect?: number;
  initialSelectedUrls?: string[];
  onConfirm: (items: RawPhotoItem[]) => void;
}

export function LayoutRawPickerModal(props: LayoutRawPickerModalProps) {
  if (!props.open) return null;
  return <LayoutRawPickerModalContent {...props} />;
}

function LayoutRawPickerModalContent({
  onClose,
  title,
  subtitle,
  rawPool,
  multiple,
  maxSelect = 5,
  initialSelectedUrls = [],
  onConfirm,
}: LayoutRawPickerModalProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    rawPool
      .filter((r) => initialSelectedUrls.includes(r.dataUrl))
      .slice(0, multiple ? maxSelect : 1)
      .map((r) => r.id)
  );
  const modLabels = useModifierLabels();
  const orderedIds = useMemo(() => rawPool.map((r) => r.id), [rawPool]);
  const rawPickerMultiSelect = useListMultiSelect({
    orderedIds,
    selectedIds,
    onChange: setSelectedIds,
    maxSelect: multiple ? maxSelect : 1,
    plainClickBehavior: multiple ? "toggle" : "replace",
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (
        multiple &&
        isSelectAllShortcut(e) &&
        !isEditableEventTarget(e.target) &&
        orderedIds.length > 0
      ) {
        e.preventDefault();
        e.stopPropagation();
        rawPickerMultiSelect.selectAll();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, multiple, orderedIds.length, rawPickerMultiSelect]);

  if (typeof document === "undefined") return null;

  const handleConfirm = () => {
    const picked = selectedIds
      .map((id) => rawPool.find((r) => r.id === id))
      .filter((r): r is RawPhotoItem => Boolean(r));
    onConfirm(picked);
    onClose();
  };

  return createPortal(
    <div
      data-kada-overlay="true"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[82vh] w-[min(760px,94vw)] flex-col overflow-hidden rounded-[3px] border border-[#2C2C32] bg-[#18181A] text-[#E4E4E8] shadow-[0_20px_50px_rgba(0,0,0,0.78)]"
      >
        <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#1B1B1D] px-3">
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-medium text-[#F0F0F4]">{title}</span>
            {subtitle && (
              <span className="text-[10px] text-[#8E8E96]">{subtitle}</span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭客片选取"
            className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#F0F0F4]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {rawPool.length === 0 ? (
            <div className="py-12 text-center text-[11px] text-[#7E7E86]">
              当前客单原图池为空，请先在右栏直接上传照片，或点击顶栏「载入演示客单」。
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
              {rawPool.map((item, idx) => {
                const selectedOrder = selectedIds.indexOf(item.id);
                const checked = selectedOrder >= 0;
                const disabled =
                  multiple && !checked && selectedIds.length >= maxSelect;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={disabled}
                    onClick={(e) => {
                      if (!multiple) {
                        setSelectedIds([item.id]);
                        return;
                      }
                      rawPickerMultiSelect.handleItemClick(item.id, e);
                    }}
                    className={`group relative flex flex-col overflow-hidden rounded-[2px] border bg-[#111113] text-left transition-colors ${
                      checked
                        ? "border-[#C89352] shadow-[0_0_0_1px_rgba(200,147,82,0.45)]"
                        : "border-[#262629] hover:border-[#42424A]"
                    } ${disabled ? "cursor-not-allowed opacity-45" : ""}`}
                  >
                    <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#0E0E10]">
                      <ThumbnailImg
                        src={item.dataUrl}
                        maxSide={260}
                        alt={item.name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                      <span className="dcc-mono absolute bottom-1 left-1 rounded-[1px] bg-[#0B0B0C]/80 px-1 text-[9px] text-[#C8C8D0]">
                        #{String(idx + 1).padStart(2, "0")}
                      </span>
                      {checked && (
                        <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#C89352] px-1 text-[9px] font-semibold text-[#111113]">
                          {multiple ? selectedOrder + 1 : <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                        </span>
                      )}
                    </div>
                    <div className="truncate px-1.5 py-1 text-[10px] text-[#B4B4BC]">
                      {item.name}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex h-[38px] shrink-0 items-center justify-between border-t border-[#0B0B0C] bg-[#1B1B1D] px-3">
          <span className="dcc-mono text-[10px] text-[#8E8E96]">
            已选 {selectedIds.length}
            {multiple ? ` / ${maxSelect} · Shift 连选 · ${modLabels.selectAll} 全选` : " 张"}
          </span>
          <div className="flex items-center gap-1.5">
            <DccButton variant="ghost" size="xs" onClick={onClose}>
              取消
            </DccButton>
            <DccButton
              variant="primary"
              size="xs"
              disabled={selectedIds.length === 0}
              onClick={handleConfirm}
            >
              确认带入
            </DccButton>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, FolderUp, Search, Trash2, Upload, X } from "lucide-react";
import {
  LAYOUT_TEMPLATE_CATEGORIES,
  type LayoutTemplateCategory,
  type LayoutTemplateItem,
} from "@/data/layout-templates";
import { DccButton } from "@/components/ui/dcc-primitives";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";

export interface LayoutTemplateGalleryModalProps {
  open: boolean;
  onClose: () => void;
  templates: LayoutTemplateItem[];
  selectedId: string;
  onSelect: (template: LayoutTemplateItem) => void;
  onTriggerImportFiles: () => void;
  onTriggerImportFolder: () => void;
  onDeleteCustom: (id: string) => void;
  onClearCustom: () => void;
  customCount: number;
}

export function LayoutTemplateGalleryModal({
  open,
  onClose,
  templates,
  selectedId,
  onSelect,
  onTriggerImportFiles,
  onTriggerImportFolder,
  onDeleteCustom,
  onClearCustom,
  customCount,
}: LayoutTemplateGalleryModalProps) {
  const [category, setCategory] = useState<LayoutTemplateCategory | "all">("all");
  const [keyword, setKeyword] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return templates.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.subtitle ?? "").toLowerCase().includes(q)
      );
    });
  }, [templates, category, keyword]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      data-kada-overlay="true"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/72 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="选择特色版参考款式"
        className="flex h-[min(86vh,820px)] w-[min(1160px,96vw)] flex-col overflow-hidden rounded-[3px] border border-[#2C2C32] bg-[#18181A] text-[#E4E4E8] shadow-[0_24px_60px_rgba(0,0,0,0.8)]"
      >
        <div className="flex h-[38px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#1B1B1D] px-3">
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-medium text-[#F0F0F4]">
              特色版参考款式库
            </span>
            <span className="dcc-mono text-[10px] text-[#8E8E96]">
              共 {templates.length} 款 · 门店导入 {customCount} 款
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <DccButton
              variant="secondary"
              size="xs"
              icon={<Upload className="h-3 w-3" />}
              onClick={onTriggerImportFiles}
            >
              导入图片
            </DccButton>
            <DccButton
              variant="secondary"
              size="xs"
              icon={<FolderUp className="h-3 w-3" />}
              onClick={onTriggerImportFolder}
            >
              导入文件夹
            </DccButton>
            {customCount > 0 && (
              <DccButton
                variant={confirmClear ? "danger" : "ghost"}
                size="xs"
                icon={<Trash2 className="h-3 w-3" />}
                onClick={() => {
                  if (!confirmClear) {
                    setConfirmClear(true);
                    return;
                  }
                  setConfirmClear(false);
                  onClearCustom();
                }}
              >
                {confirmClear ? "确认清空自建" : "清空自建"}
              </DccButton>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭款式库"
              className="ml-1 inline-flex h-[24px] w-[24px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#F0F0F4]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#242428] bg-[#161618] px-3 py-2">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setCategory("all")}
              className={`rounded-[2px] border px-2 py-0.5 text-[11px] transition-colors ${
                category === "all"
                  ? "border-[#C89352] bg-[#C89352]/15 text-[#F4CE98]"
                  : "border-[#262629] bg-[#1D1D20] text-[#9A9AA2] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
              }`}
            >
              全部 ({templates.length})
            </button>
            {LAYOUT_TEMPLATE_CATEGORIES.map((cat) => {
              const count = templates.filter((t) => t.category === cat).length;
              if (count === 0) return null;
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`rounded-[2px] border px-2 py-0.5 text-[11px] transition-colors ${
                    active
                      ? "border-[#C89352] bg-[#C89352]/15 text-[#F4CE98]"
                      : "border-[#262629] bg-[#1D1D20] text-[#9A9AA2] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>

          <div className="relative w-[220px]">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#6E6E76]" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索款式编号或名称..."
              className="h-[26px] w-full rounded-[2px] border border-[#2A2A2E] bg-[#111113] pl-6 pr-2 text-[11px] text-[#E4E4E8] placeholder:text-[#606068] focus:border-[#C89352] focus:outline-none"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {filtered.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-[#7E7E86]">
              <p className="text-[12px]">没有匹配的参考款式</p>
              <p className="text-[11px]">
                可将门店 80 款跨页样片（JPG / PNG / WebP）直接批量导入本机库。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
              {filtered.map((item) => {
                const active = item.id === selectedId;
                return (
                  <div
                    key={item.id}
                    className={`group relative flex flex-col overflow-hidden rounded-[2px] border bg-[#131315] transition-colors ${
                      active
                        ? "border-[#C89352] shadow-[0_0_0_1px_rgba(200,147,82,0.5)]"
                        : "border-[#262629] hover:border-[#4A4A52]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(item);
                        onClose();
                      }}
                      className="flex flex-1 flex-col text-left"
                    >
                      <div className="relative aspect-[2/1] w-full overflow-hidden bg-[#0E0E10]">
                        {item.source === "builtin-blueprint" ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <ThumbnailImg
                            src={item.imageUrl}
                            maxSide={480}
                            alt={item.name}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        )}
                        <span className="absolute left-1.5 top-1.5 rounded-[2px] bg-[#0B0B0C]/80 px-1.5 py-[1px] text-[9px] text-[#D4D4DC]">
                          {item.source === "builtin-blueprint"
                            ? "构图样板"
                            : item.source === "server-ref"
                              ? `${item.category} · 共享`
                              : item.category}
                        </span>
                        {active && (
                          <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#C89352] text-[#111113]">
                            <Check className="h-2.5 w-2.5" strokeWidth={3} />
                          </span>
                        )}
                      </div>
                      <div className="px-2 py-1.5">
                        <div className="truncate text-[11px] font-medium text-[#E4E4E8]">
                          {item.name}
                        </div>
                        {item.subtitle && (
                          <div className="mt-0.5 truncate text-[10px] text-[#7E7E86]">
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                    </button>
                    {item.source === "custom" && (
                      <button
                        type="button"
                        aria-label={`删除 ${item.name}`}
                        title="删除此自建款式"
                        onClick={() => onDeleteCustom(item.id)}
                        className="absolute bottom-1.5 right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-[2px] border border-[#2E2E34] bg-[#18181A]/90 text-[#8E8E96] opacity-0 transition-opacity hover:border-[#E06C75]/70 hover:text-[#F0A0A4] group-hover:opacity-100"
                      >
                        <Trash2 className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

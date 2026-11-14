"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Search, X } from "lucide-react";
import {
  GLOBAL_PRESETS,
  PRESET_CATEGORIES,
  getPresetPrompt,
  type StylePreset,
} from "@/data/presets";
import { SegmentedControl } from "@/components/ui/dcc-primitives";

export type PresetApplyMode = "append-full" | "append-tag" | "replace";

export interface StylePresetPopoverProps {
  open: boolean;
  onClose: () => void;
  onApplyPreset: (
    text: string,
    mode: PresetApplyMode,
    preset: StylePreset
  ) => void;
}

function formatCategoryLabel(name: string): string {
  if (name === "custom") return "自定义常用";
  return name;
}

export function StylePresetPopover({
  open,
  onClose,
  onApplyPreset,
}: StylePresetPopoverProps): React.JSX.Element | null {
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [query, setQuery] = useState<string>("");
  const [applyMode, setApplyMode] = useState<PresetApplyMode>("append-full");
  const [hoveredPreset, setHoveredPreset] = useState<StylePreset | null>(null);
  const [lastAppliedId, setLastAppliedId] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const categoryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of PRESET_CATEGORIES) {
      map.set(cat.id, formatCategoryLabel(cat.name));
    }
    return map;
  }, []);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of GLOBAL_PRESETS) {
      counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    }
    return counts;
  }, []);

  const filteredPresets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GLOBAL_PRESETS.filter((preset) => {
      if (selectedCategory !== "all" && preset.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const catLabel = (categoryNameMap.get(preset.category) ?? "").toLowerCase();
      return (
        preset.name.toLowerCase().includes(q) ||
        (preset.prompt?.toLowerCase().includes(q) ?? false) ||
        catLabel.includes(q)
      );
    });
  }, [selectedCategory, query, categoryNameMap]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const handleTriggerPreset = (preset: StylePreset) => {
    const payload =
      applyMode === "append-tag" ? preset.name : getPresetPrompt(preset);
    onApplyPreset(payload, applyMode, preset);
    setLastAppliedId(preset.id);
    if (applyMode === "replace") {
      onClose();
    }
  };

  const previewText = hoveredPreset
    ? applyMode === "append-tag"
      ? hoveredPreset.name
      : getPresetPrompt(hoveredPreset)
    : "悬停任意风格词可预览完整提示词描述 · 点击即写入当前提示词框";

  return createPortal(
    <div
      data-kada-overlay="true"
      className="fixed inset-0 z-[75]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="风格词库检索器"
        className="fixed right-3 top-[80px] z-[76] flex h-[432px] max-h-[calc(100vh-108px)] w-[520px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[3px] border border-[#2E2E34] bg-[#18181A] text-[#E4E4E8] shadow-[0_16px_40px_rgba(0,0,0,0.78)]"
      >
      {/* Top Header & Search Bar */}
      <div className="flex h-[32px] shrink-0 items-center justify-between gap-2 border-b border-[#0B0B0C] bg-[#1B1B1D] px-2.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-medium text-[#E4E4E8]">
            商业风格词库
          </span>
          <span className="dcc-mono rounded-[2px] border border-[#262629] bg-[#111113] px-1.5 py-[1px] text-[10px] text-[#9E9EA6]">
            {PRESET_CATEGORIES.length} 分类 · {GLOBAL_PRESETS.length} 词条
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <SegmentedControl<PresetApplyMode>
            size="xs"
            value={applyMode}
            onChange={setApplyMode}
            options={[
              {
                value: "append-full",
                label: "追加完整词",
                title: "向当前提示词末尾追加完整商业摄影描述",
              },
              {
                value: "append-tag",
                label: "追加短词",
                title: "仅向当前提示词末尾追加精炼风格词名",
              },
              {
                value: "replace",
                label: "覆盖替换",
                title: "用所选预设完整描述覆盖当前提示词并收起面板",
              },
            ]}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭风格词库"
            className="inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#E4E4E8] transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Instant Search Strip */}
      <div className="flex h-[32px] shrink-0 items-center gap-2 border-b border-[#0B0B0C] bg-[#151517] px-2.5">
        <div className="relative flex flex-1 items-center">
          <Search className="pointer-events-none absolute left-2 h-3 w-3 text-[#6E6E76]" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入关键词秒筛风格、场景、光影、镜头、色调..."
            className="h-[22px] w-full rounded-[2px] border border-[#262629] bg-[#111113] pl-6 pr-6 text-[11px] text-[#E4E4E8] placeholder:text-[#686870] focus:border-[#C89352] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="清空搜索词"
              className="absolute right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-[2px] text-[#7E7E86] hover:text-[#E4E4E8]"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
        <span className="dcc-mono shrink-0 text-[10px] text-[#8E8E96]">
          命中 {filteredPresets.length} 条
        </span>
      </div>

      {/* Split Body: 34 Categories + Preset Matrix */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Category Rail */}
        <aside className="w-[132px] shrink-0 overflow-y-auto border-r border-[#0B0B0C] bg-[#161618] p-1">
          <button
            type="button"
            onClick={() => setSelectedCategory("all")}
            className={`flex h-[24px] w-full items-center justify-between rounded-[2px] px-2 text-left text-[11px] transition-colors ${
              selectedCategory === "all"
                ? "bg-[#28282D] text-[#F0F0F4] border-l-2 border-[#C89352]"
                : "text-[#9E9EA6] hover:bg-[#1E1E22] hover:text-[#DCDCE0]"
            }`}
          >
            <span className="truncate">全部风格</span>
            <span className="dcc-mono text-[10px] text-[#6E6E76]">
              {GLOBAL_PRESETS.length}
            </span>
          </button>

          {PRESET_CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.id;
            const count = categoryCounts.get(cat.id) ?? 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`mt-[1px] flex h-[24px] w-full items-center justify-between rounded-[2px] px-2 text-left text-[11px] transition-colors ${
                  active
                    ? "bg-[#28282D] text-[#F0F0F4] border-l-2 border-[#C89352]"
                    : "text-[#9E9EA6] hover:bg-[#1E1E22] hover:text-[#DCDCE0]"
                }`}
              >
                <span className="truncate">{formatCategoryLabel(cat.name)}</span>
                <span className="dcc-mono ml-1 shrink-0 text-[10px] text-[#6E6E76]">
                  {count}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Filtered Presets Grid */}
        <div className="flex-1 overflow-y-auto bg-[#131315] p-2">
          {filteredPresets.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
              <span className="text-[11px] text-[#8E8E96]">
                未找到匹配的风格词条
              </span>
              {selectedCategory !== "all" && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory("all")}
                  className="mt-1 rounded-[2px] border border-[#2C2C30] bg-[#1B1B1D] px-2 py-0.5 text-[11px] text-[#C89352] hover:border-[#C89352]"
                >
                  切回「全部风格」重新检索
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1">
              {filteredPresets.map((preset) => {
                const justApplied = lastAppliedId === preset.id;
                const catLabel = categoryNameMap.get(preset.category) ?? "";
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onMouseEnter={() => setHoveredPreset(preset)}
                    onFocus={() => setHoveredPreset(preset)}
                    onClick={() => handleTriggerPreset(preset)}
                    title={getPresetPrompt(preset)}
                    className={`group flex min-h-[28px] items-center justify-between gap-1.5 rounded-[2px] border px-2 py-1 text-left transition-colors ${
                      justApplied
                        ? "border-[#C89352] bg-[#C89352]/12 text-[#F0F0F4]"
                        : "border-[#242428] bg-[#1B1B1D] text-[#DCDCE0] hover:border-[#C89352]/65 hover:bg-[#232328]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] leading-[14px]">
                        {preset.name}
                      </div>
                      {selectedCategory === "all" && catLabel && (
                        <div className="truncate text-[10px] leading-[13px] text-[#6E6E76]">
                          {catLabel}
                        </div>
                      )}
                    </div>
                    {justApplied ? (
                      <Check className="h-3 w-3 shrink-0 text-[#C89352]" />
                    ) : (
                      <span className="shrink-0 text-[10px] text-[#686870] opacity-0 group-hover:opacity-100 transition-opacity">
                        +写入
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Honest Compiled Clause Preview Footer */}
      <div className="shrink-0 border-t border-[#0B0B0C] bg-[#111113] px-2.5 py-1.5">
        <div className="line-clamp-2 text-[10px] leading-[14px] text-[#9E9EA6]">
          <span className="mr-1 text-[#C89352]">编译预览:</span>
          {previewText}
        </div>
      </div>
      </div>
    </div>,
    document.body
  );
}

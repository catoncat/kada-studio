"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Film, Search, Star, X } from "lucide-react";
import { useKadaStore } from "@/store/kada-store";
import {
  getDeliveryRevIndex,
  type DeliverableCard,
  type DeliverableRevision,
} from "@/types/kada";
import { DccButton, SegmentedControl } from "./dcc-primitives";
import { ThumbnailImg } from "./ThumbnailImg";
import {
  isEditableEventTarget,
  isSelectAllShortcut,
  useListMultiSelect,
  useModifierLabels,
} from "@/lib/multi-select";

export interface PickedDeliverableItem {
  card: DeliverableCard;
  revision: DeliverableRevision;
  revIndex: number;
}

export interface DeliverablePickerModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  multiple?: boolean;
  maxSelect?: number;
  confirmLabel?: string;
  onConfirm: (picked: PickedDeliverableItem[]) => void;
}

type FilterTab = "all" | "starred";

export function DeliverablePickerModal({
  open,
  onClose,
  title = "从成片中选择",
  subtitle,
  multiple = false,
  maxSelect,
  confirmLabel,
  onConfirm,
}: DeliverablePickerModalProps) {
  if (!open) return null;

  return (
    <DeliverablePickerModalContent
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      multiple={multiple}
      maxSelect={maxSelect}
      confirmLabel={confirmLabel}
      onConfirm={onConfirm}
    />
  );
}

function DeliverablePickerModalContent({
  onClose,
  title,
  subtitle,
  multiple,
  maxSelect,
  confirmLabel,
  onConfirm,
}: Omit<DeliverablePickerModalProps, "open">) {
  const { deliverables } = useKadaStore();

  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    if (!multiple && deliverables.length > 0) {
      return [deliverables[0].id];
    }
    return [];
  });
  const [revOverrides, setRevOverrides] = useState<Record<string, number>>({});
  const modLabels = useModifierLabels();

  const starredCount = useMemo(
    () => deliverables.filter((d) => d.starred).length,
    [deliverables]
  );

  const filteredDeliverables = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deliverables.filter((card) => {
      if (filterTab === "starred" && !card.starred) return false;
      if (!q) return true;
      return (
        card.title.toLowerCase().includes(q) ||
        card.sourceName.toLowerCase().includes(q)
      );
    });
  }, [deliverables, filterTab, searchQuery]);

  const filteredIds = useMemo(
    () => filteredDeliverables.map((d) => d.id),
    [filteredDeliverables]
  );

  const pickerMultiSelect = useListMultiSelect({
    orderedIds: filteredIds,
    selectedIds,
    onChange: setSelectedIds,
    maxSelect: multiple ? maxSelect : 1,
    plainClickBehavior: multiple ? "toggle" : "replace",
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (
        multiple &&
        isSelectAllShortcut(e) &&
        !isEditableEventTarget(e.target) &&
        filteredIds.length > 0
      ) {
        e.preventDefault();
        e.stopPropagation();
        pickerMultiSelect.selectAll();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [onClose, multiple, filteredIds.length, pickerMultiSelect]);

  const getChosenRevIndex = (card: DeliverableCard): number => {
    const override = revOverrides[card.id];
    if (
      typeof override === "number" &&
      override >= 0 &&
      override < card.revisions.length
    ) {
      return override;
    }
    return getDeliveryRevIndex(card);
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const toggleCardSelection = (cardId: string) => {
    if (!multiple) {
      setSelectedIds([cardId]);
      return;
    }
    setSelectedIds((prev) => {
      if (prev.includes(cardId)) {
        return prev.filter((id) => id !== cardId);
      }
      if (typeof maxSelect === "number" && maxSelect > 0 && prev.length >= maxSelect) {
        return [...prev.slice(1), cardId];
      }
      return [...prev, cardId];
    });
  };

  const handleSelectAllFiltered = () => {
    if (!multiple) return;
    const filteredIds = filteredDeliverables.map((d) => d.id);
    const allSelected =
      filteredIds.length > 0 && filteredIds.every((id) => selectedSet.has(id));
    if (allSelected) {
      const filteredSet = new Set(filteredIds);
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
      return;
    }
    const merged = [...selectedIds];
    for (const id of filteredIds) {
      if (!merged.includes(id)) {
        if (typeof maxSelect === "number" && maxSelect > 0 && merged.length >= maxSelect) {
          break;
        }
        merged.push(id);
      }
    }
    setSelectedIds(merged);
  };

  const buildPickedItems = (ids: string[]): PickedDeliverableItem[] => {
    const byId = new Map(deliverables.map((d) => [d.id, d]));
    const result: PickedDeliverableItem[] = [];
    for (const id of ids) {
      const card = byId.get(id);
      if (!card || card.revisions.length === 0) continue;
      const revIndex = getChosenRevIndex(card);
      const revision = card.revisions[revIndex] ?? card.revisions[0];
      if (!revision) continue;
      result.push({ card, revision, revIndex });
    }
    return result;
  };

  const handleConfirm = () => {
    const picked = buildPickedItems(selectedIds);
    if (picked.length === 0) return;
    onConfirm(picked);
    onClose();
  };

  const handleDoubleClickCard = (card: DeliverableCard) => {
    if (multiple) return;
    const picked = buildPickedItems([card.id]);
    if (picked.length === 0) return;
    onConfirm(picked);
    onClose();
  };

  if (typeof document === "undefined") return null;

  const allFilteredSelected =
    multiple &&
    filteredDeliverables.length > 0 &&
    filteredDeliverables.every((d) => selectedSet.has(d.id));

  const resolvedConfirmLabel =
    confirmLabel ??
    (multiple && selectedIds.length > 0
      ? `确认选择 (${selectedIds.length})`
      : "确认选择");

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-kada-overlay="true"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="flex max-h-[84vh] w-full max-w-[780px] flex-col overflow-hidden rounded-[3px] border border-[#2C2C32] bg-[#18181B] text-[#E4E4E8] shadow-[0_24px_64px_rgba(0,0,0,0.78)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#242429] bg-[#1D1D21] px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-[13px] font-semibold text-[#F0F0F4]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 truncate text-[11px] text-[#8E8E96]">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭选择弹窗"
            className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#2A2A30] hover:text-[#E4E4E8] transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Filter & Search Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222226] bg-[#151518] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <SegmentedControl<FilterTab>
              size="sm"
              value={filterTab}
              onChange={setFilterTab}
              options={[
                { value: "all", label: "全部成片", count: deliverables.length },
                { value: "starred", label: "仅精选旗标", count: starredCount },
              ]}
            />
            {multiple && filteredDeliverables.length > 0 && (
              <DccButton
                variant="secondary"
                size="sm"
                onClick={handleSelectAllFiltered}
              >
                {allFilteredSelected ? "取消全选当前" : "全选当前"}
              </DccButton>
            )}
          </div>

          <div className="relative w-full sm:w-[220px]">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6E76]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索标题或文件名..."
              className="h-[26px] w-full rounded-[2px] border border-[#28282E] bg-[#111113] pl-7 pr-6 text-[11px] text-[#E4E4E8] placeholder:text-[#686870] focus:border-[#C89352] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="清空搜索"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#6E6E76] hover:text-[#DCDCE0]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* Grid Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {deliverables.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-[2px] border border-dashed border-[#2A2A30] bg-[#141416] py-14 text-center">
              <Film className="h-6 w-6 text-[#64646C]" />
              <div className="text-[12px] text-[#C4C4CC]">成片墙暂无成片</div>
              <div className="text-[11px] text-[#7E7E86]">
                先在任意工作台生成成片或导入外部底图后，即可在此选取
              </div>
            </div>
          ) : filteredDeliverables.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 rounded-[2px] border border-dashed border-[#2A2A30] bg-[#141416] py-12 text-center">
              <div className="text-[12px] text-[#C4C4CC]">
                没有符合条件的成片
              </div>
              <div className="text-[11px] text-[#7E7E86]">
                可尝试切换「全部成片」或清空搜索关键词
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {filteredDeliverables.map((card) => {
                const isSelected = selectedSet.has(card.id);
                const deliveryIdx = getDeliveryRevIndex(card);
                const chosenIdx = getChosenRevIndex(card);
                const chosenRev =
                  card.revisions[chosenIdx] ?? card.revisions[0];

                return (
                  <div
                    key={card.id}
                    onClick={(e) => {
                      if (!multiple) {
                        setSelectedIds([card.id]);
                        return;
                      }
                      pickerMultiSelect.handleItemClick(card.id, e);
                    }}
                    onDoubleClick={() => handleDoubleClickCard(card)}
                    className={[
                      "group relative flex cursor-pointer flex-col overflow-hidden rounded-[2px] border transition-colors select-none",
                      isSelected
                        ? "border-[#C89352] bg-[#241F19] ring-1 ring-[#C89352]/40"
                        : "border-[#28282E] bg-[#141416] hover:border-[#3E3E46] hover:bg-[#19191D]",
                    ].join(" ")}
                  >
                    {/* Thumbnail */}
                    <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#0E0E10]">
                      {chosenRev?.dataUrl ? (
                        <ThumbnailImg
                          src={chosenRev.dataUrl}
                          maxSide={320}
                          alt={card.title}
                          className="h-full w-full object-cover"
                          draggable={false}
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[11px] text-[#66666E]">
                          无图像
                        </div>
                      )}

                      {/* Top-left selection indicator */}
                      <div
                        className={[
                          "absolute left-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-[2px] border transition-colors",
                          isSelected
                            ? "border-[#C89352] bg-[#C89352] text-[#111113]"
                            : "border-[#4A4A52] bg-[#111113]/80 text-transparent group-hover:border-[#8E8E96]",
                        ].join(" ")}
                      >
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                      </div>

                      {/* Top-right star badge */}
                      {card.starred && (
                        <span
                          title="已标记精选旗标"
                          className="absolute right-1.5 top-1.5 inline-flex h-4 w-4 items-center justify-center rounded-[2px] bg-[#111113]/85 text-[#E5B567]"
                        >
                          <Star className="h-2.5 w-2.5 fill-current" />
                        </span>
                      )}

                      {/* Bottom-right active revision tag */}
                      <div className="dcc-mono absolute bottom-1.5 right-1.5 rounded-[2px] bg-[#111113]/85 px-1.5 py-[1px] text-[10px] text-[#DCDCE0]">
                        {chosenIdx === deliveryIdx ? "★ " : ""}v{chosenIdx + 1}
                      </div>
                    </div>

                    {/* Card Meta + Revision Pills */}
                    <div className="flex flex-col gap-1.5 p-2">
                      <div className="truncate text-[11px] font-medium text-[#E4E4E8]">
                        {card.title}
                      </div>
                      <div className="truncate text-[10px] text-[#7E7E86]">
                        {chosenRev?.label || card.sourceName}
                      </div>

                      {card.revisions.length > 1 && (
                        <div
                          className="flex flex-wrap items-center gap-1 pt-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {card.revisions.map((rev, idx) => {
                            const activePill = idx === chosenIdx;
                            const isDelivery = idx === deliveryIdx;
                            return (
                              <button
                                key={rev.revId}
                                type="button"
                                title={`v${idx + 1} · ${rev.label}${isDelivery ? " (★ 交付版本)" : ""}`}
                                onClick={() => {
                                  setRevOverrides((prev) => ({
                                    ...prev,
                                    [card.id]: idx,
                                  }));
                                  if (!selectedSet.has(card.id)) {
                                    toggleCardSelection(card.id);
                                  }
                                }}
                                className={[
                                  "dcc-mono inline-flex items-center gap-0.5 rounded-[2px] border px-1 py-[1px] text-[10px] leading-none transition-colors",
                                  activePill
                                    ? "border-[#C89352] bg-[#2A231B] text-[#F0D0A8]"
                                    : "border-[#2A2A30] bg-[#111113] text-[#8E8E96] hover:border-[#3E3E46] hover:text-[#DCDCE0]",
                                ].join(" ")}
                              >
                                {isDelivery && (
                                  <span className="text-[#C89352]">★</span>
                                )}
                                <span>v{idx + 1}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#242429] bg-[#1B1B1E] px-4 py-2.5">
          <div className="text-[11px] text-[#8E8E96]">
            {selectedIds.length > 0 ? (
              <span>
                已选{" "}
                <strong className="dcc-mono text-[#E4E4E8]">
                  {selectedIds.length}
                </strong>{" "}
                张{!multiple && "（双击卡片可直接确认）"}
              </span>
            ) : (
              <span>
                {multiple
                  ? maxSelect
                    ? `支持 Shift 连选 / ${modLabels.selectAll} 全选（最多 ${maxSelect} 张），默认取 ★ 交付版`
                    : `支持 Shift 连选、${modLabels.primaryClick}切换、${modLabels.selectAll} 全选，默认取 ★ 交付版`
                  : "单击选中一张成片（双击直接确认）"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {multiple && selectedIds.length > 0 && (
              <DccButton
                variant="ghost"
                size="sm"
                onClick={() => setSelectedIds([])}
              >
                清空选择
              </DccButton>
            )}
            <DccButton variant="secondary" size="sm" onClick={onClose}>
              取消
            </DccButton>
            <DccButton
              variant="accent"
              size="sm"
              disabled={selectedIds.length === 0}
              onClick={handleConfirm}
            >
              {resolvedConfirmLabel}
            </DccButton>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

"use client";

import React, { useMemo, useState } from "react";
import { Check, FolderInput, Images, Sparkles } from "lucide-react";
import {
  getDeliveryRevision,
  type DeliverableCard,
  type RawPhotoItem,
} from "@/types/kada";
import { DccButton, EmptyDropZone } from "@/components/ui/dcc-primitives";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";

const PAGE_SIZE = 60;

export interface CreativeIntakeStageProps {
  creativeMode: "text-edit" | "multi-image";
  orderName: string;
  isOrderBound: boolean;
  rawPool: RawPhotoItem[];
  selectedRawIds: string[];
  deliverables: DeliverableCard[];
  onPickRawItems: (items: RawPhotoItem[]) => void;
  onPickDeliverableCards: (cards: DeliverableCard[]) => void;
  onDropExternalFiles: (files: File[]) => void;
}

export function CreativeIntakeStage({
  creativeMode,
  orderName,
  isOrderBound,
  rawPool,
  selectedRawIds,
  deliverables,
  onPickRawItems,
  onPickDeliverableCards,
  onDropExternalFiles,
}: CreativeIntakeStageProps): React.JSX.Element {
  const hasOrderData = rawPool.length > 0 || deliverables.length > 0;
  const [tab, setTab] = useState<"raw" | "deliverable">(() =>
    rawPool.length > 0 ? "raw" : "deliverable"
  );
  const [pickedRawIds, setPickedRawIds] = useState<string[]>([]);
  const [pickedDelivIds, setPickedDelivIds] = useState<string[]>([]);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  const effectiveTab =
    tab === "raw" && rawPool.length === 0 && deliverables.length > 0
      ? "deliverable"
      : tab === "deliverable" && deliverables.length === 0 && rawPool.length > 0
        ? "raw"
        : tab;

  const selectedRawItems = useMemo(() => {
    if (selectedRawIds.length === 0) return [];
    const set = new Set(selectedRawIds);
    return rawPool.filter((r) => set.has(r.id));
  }, [rawPool, selectedRawIds]);

  const toggleRaw = (id: string) => {
    setPickedRawIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleDeliv = (id: string) => {
    setPickedDelivIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const modeTitle =
    creativeMode === "text-edit" ? "文字改图 · 选底图" : "多图生图 · 选原图";

  if (!hasOrderData) {
    return (
      <div className="flex flex-1 min-h-0 items-center justify-center p-6">
        <div className="w-full max-w-[460px] space-y-3 rounded-[3px] border border-[#262629] bg-[#18181A] p-5 shadow-xl">
          <div className="space-y-1 text-center">
            <div className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#F0F0F4]">
              <Sparkles className="h-3.5 w-3.5 text-[#C89352]" />
              <span>{modeTitle}</span>
            </div>
            <p className="text-[11px] leading-[1.5] text-[#8E8E96]">
              {isOrderBound
                ? `当前客单「${orderName}」暂无原片，可先拖入外部照片临时快修`
                : "直接拖入待改照片临时快修，或在顶栏打开客单文件夹自动存「特效」"}
            </p>
          </div>
          <EmptyDropZone
            compact
            onFiles={onDropExternalFiles}
            title="拖入待改底图开始创作"
            subtitle="支持 JPG · PNG · WebP 批量拖入（松手即入待改队列）"
          />
        </div>
      </div>
    );
  }

  const shownRaws = rawPool.slice(0, visibleLimit);
  const shownDelivs = deliverables.slice(0, visibleLimit);
  const activePickedCount =
    effectiveTab === "raw" ? pickedRawIds.length : pickedDelivIds.length;

  return (
    <div
      data-testid="creative-intake-stage"
      className="flex flex-1 min-h-0 flex-col overflow-hidden p-4 gap-3"
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25252A] pb-2.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#F0F0F4]">
            <Sparkles className="h-3.5 w-3.5 text-[#C89352]" />
            <span>{modeTitle}</span>
          </div>
          <div className="flex items-center rounded-[2px] border border-[#2C2C32] bg-[#141416] p-[2px]">
            <button
              type="button"
              onClick={() => {
                setTab("raw");
                setVisibleLimit(PAGE_SIZE);
              }}
              className={`inline-flex h-[22px] items-center gap-1 rounded-[2px] px-2.5 text-[11px] transition-colors ${
                effectiveTab === "raw"
                  ? "bg-[#2A2A2F] text-[#F0F0F4] font-medium"
                  : "text-[#8E8E96] hover:text-[#DCDCE0]"
              }`}
            >
              <FolderInput className="h-3 w-3" />
              <span>客单原片 ({rawPool.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("deliverable");
                setVisibleLimit(PAGE_SIZE);
              }}
              className={`inline-flex h-[22px] items-center gap-1 rounded-[2px] px-2.5 text-[11px] transition-colors ${
                effectiveTab === "deliverable"
                  ? "bg-[#2A2A2F] text-[#F0F0F4] font-medium"
                  : "text-[#8E8E96] hover:text-[#DCDCE0]"
              }`}
            >
              <Images className="h-3 w-3" />
              <span>已出成片回炉 ({deliverables.length})</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {effectiveTab === "raw" && selectedRawItems.length > 0 && (
            <DccButton
              size="xs"
              variant="secondary"
              icon={<Check className="h-3 w-3 text-[#C89352]" />}
              onClick={() => onPickRawItems(selectedRawItems)}
            >
              一键带入主题成片已选 ({selectedRawItems.length} 张)
            </DccButton>
          )}
          <DccButton
            size="xs"
            variant="primary"
            disabled={activePickedCount === 0}
            onClick={() => {
              if (effectiveTab === "raw") {
                const set = new Set(pickedRawIds);
                onPickRawItems(rawPool.filter((r) => set.has(r.id)));
                setPickedRawIds([]);
              } else {
                const set = new Set(pickedDelivIds);
                onPickDeliverableCards(deliverables.filter((d) => set.has(d.id)));
                setPickedDelivIds([]);
              }
            }}
          >
            加入待改底图 ({activePickedCount})
          </DccButton>
        </div>
      </div>

      {/* Scrollable thumbnail grid */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {effectiveTab === "raw" ? (
          <div className="space-y-3">
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10">
              {shownRaws.map((item) => {
                const checked = pickedRawIds.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => toggleRaw(item.id)}
                    onDoubleClick={() => onPickRawItems([item])}
                    title={`${item.relativePath || item.name}（单击多选，双击直接加入）`}
                    className={`group relative aspect-[3/4] overflow-hidden rounded-[2px] border bg-[#111113] text-left transition-colors ${
                      checked
                        ? "border-[#C89352] ring-1 ring-[#C89352]"
                        : "border-[#262629] hover:border-[#42424A]"
                    }`}
                  >
                    <ThumbnailImg
                      src={item.dataUrl}
                      alt={item.name}
                      className="h-full w-full object-cover"
                    />
                    <span
                      className={`absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-[2px] border text-[9px] ${
                        checked
                          ? "border-[#C89352] bg-[#C89352] text-[#131315]"
                          : "border-white/35 bg-black/55 text-transparent group-hover:text-white/60"
                      }`}
                    >
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                    <span className="dcc-mono absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/85 to-transparent px-1 pb-0.5 pt-2 text-[9px] text-[#DCDCE0]">
                      {item.name}
                    </span>
                  </button>
                );
              })}
            </div>
            {rawPool.length > visibleLimit && (
              <div className="flex justify-center pt-1">
                <DccButton
                  size="xs"
                  variant="secondary"
                  onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                >
                  加载更多（剩余 {rawPool.length - visibleLimit} 张）
                </DccButton>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-8">
              {shownDelivs.map((card) => {
                const rev = getDeliveryRevision(card);
                const thumb = rev?.thumbDataUrl || rev?.dataUrl || "";
                const checked = pickedDelivIds.includes(card.id);
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => toggleDeliv(card.id)}
                    onDoubleClick={() => onPickDeliverableCards([card])}
                    title={`${card.title}（单击多选，双击回炉修改）`}
                    className={`group relative aspect-[3/4] overflow-hidden rounded-[2px] border bg-[#111113] text-left transition-colors ${
                      checked
                        ? "border-[#C89352] ring-1 ring-[#C89352]"
                        : "border-[#262629] hover:border-[#42424A]"
                    }`}
                  >
                    {thumb ? (
                      <ThumbnailImg
                        src={thumb}
                        alt={card.title}
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                    <span
                      className={`absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-[2px] border text-[9px] ${
                        checked
                          ? "border-[#C89352] bg-[#C89352] text-[#131315]"
                          : "border-white/35 bg-black/55 text-transparent group-hover:text-white/60"
                      }`}
                    >
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                    <span className="dcc-mono absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/85 to-transparent px-1 pb-0.5 pt-2 text-[9px] text-[#DCDCE0]">
                      {card.title}
                    </span>
                  </button>
                );
              })}
            </div>
            {deliverables.length > visibleLimit && (
              <div className="flex justify-center pt-1">
                <DccButton
                  size="xs"
                  variant="secondary"
                  onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                >
                  加载更多（剩余 {deliverables.length - visibleLimit} 张）
                </DccButton>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quiet external drop strip */}
      <EmptyDropZone
        compact
        onFiles={onDropExternalFiles}
        title="或直接拖入外部散图到此（临时快修，不会混入本客单目录）"
        className="shrink-0 py-2.5"
      />
    </div>
  );
}

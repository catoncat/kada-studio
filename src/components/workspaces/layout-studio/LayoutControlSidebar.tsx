"use client";

import React, { useState } from "react";
import { Check, Images, Sparkles, Upload, UserCheck, X } from "lucide-react";
import type { LayoutTemplateItem } from "@/data/layout-templates";
import {
  LAYOUT_TRANSFER_OPTIONS,
  type LayoutPoseDensity,
  type LayoutTransferKind,
} from "@/lib/layout-studio-prompts";
import {
  DccButton,
  PanelSection,
  SegmentedControl,
} from "@/components/ui/dcc-primitives";
import {
  ImageOutputControls,
  type ImageOutputValue,
} from "@/components/ui/ImageOutputControls";
import { AutoSaveFolderHint } from "@/components/shell/AutoSaveFolderHint";
import type { AssetSourceKind, TaskScope } from "@/types/kada";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";

export interface ChildPhotoSlot {
  id: string;
  name: string;
  dataUrl: string;
  rawId?: string;
  sourceKind?: AssetSourceKind;
}

export interface TransferRefSlot {
  name: string;
  dataUrl: string;
}

export interface LayoutControlSidebarProps {
  selectedTemplate: LayoutTemplateItem | null;
  onOpenGallery: () => void;
  childPhotos: ChildPhotoSlot[];
  maxChildPhotos: number;
  rawPoolCount: number;
  deliverablesCount: number;
  identitySlotCount: number;
  onTriggerChildUpload: () => void;
  onDropChildFiles: (files: FileList) => void;
  onOpenChildRawPicker: () => void;
  onFillFromIdentityCard: () => void;
  onRemoveChildPhoto: (id: string) => void;
  onClearChildPhotos: () => void;
  transferRef: TransferRefSlot | null;
  transferKinds: LayoutTransferKind[];
  onTriggerTransferUpload: () => void;
  onRemoveTransferRef: () => void;
  onOpenTransferDeliverablePicker: () => void;
  onOpenTransferRawPicker: () => void;
  onToggleTransferKind: (kind: LayoutTransferKind) => void;
  poseDensity: LayoutPoseDensity;
  onPoseDensityChange: (density: LayoutPoseDensity) => void;
  headline: string;
  onHeadlineChange: (value: string) => void;
  subline: string;
  onSublineChange: (value: string) => void;
  extraNotes: string;
  onExtraNotesChange: (value: string) => void;
  outputSpec: ImageOutputValue;
  onOutputSpecChange: (next: ImageOutputValue) => void;
  hasActiveModel: boolean;
  modelSupportsExact2to1: boolean;
  submitting: boolean;
  onGenerate: () => void;
  taskScope: TaskScope;
  assignToOrder?: boolean;
  onToggleAssignToOrder?: () => void;
}

export function LayoutControlSidebar({
  selectedTemplate,
  onOpenGallery,
  childPhotos,
  maxChildPhotos,
  rawPoolCount,
  deliverablesCount,
  identitySlotCount,
  onTriggerChildUpload,
  onDropChildFiles,
  onOpenChildRawPicker,
  onFillFromIdentityCard,
  onRemoveChildPhoto,
  onClearChildPhotos,
  transferRef,
  transferKinds,
  onTriggerTransferUpload,
  onRemoveTransferRef,
  onOpenTransferDeliverablePicker,
  onOpenTransferRawPicker,
  onToggleTransferKind,
  poseDensity,
  onPoseDensityChange,
  headline,
  onHeadlineChange,
  subline,
  onSublineChange,
  extraNotes,
  onExtraNotesChange,
  outputSpec,
  onOutputSpecChange,
  hasActiveModel,
  modelSupportsExact2to1,
  submitting,
  onGenerate,
  taskScope,
  assignToOrder = false,
  onToggleAssignToOrder,
}: LayoutControlSidebarProps) {
  const [isChildDragOver, setIsChildDragOver] = useState(false);

  return (
    <aside
      aria-label="特色版生成控制"
      className="flex w-[288px] shrink-0 flex-col border-l border-[#0B0B0C] bg-[#18181A]"
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        {selectedTemplate && (
          <div className="border-b border-[#222226] p-2.5">
            <div className="mb-1 flex items-center justify-between text-[10px] text-[#8E8E96]">
              <span>当前参考款式</span>
              <button
                type="button"
                onClick={onOpenGallery}
                className="text-[#C89352] hover:underline"
              >
                更换
              </button>
            </div>
            <button
              type="button"
              onClick={onOpenGallery}
              className="flex w-full items-center gap-2 rounded-[2px] border border-[#2A2A2E] bg-[#131315] p-1.5 text-left hover:border-[#C89352]/70"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={selectedTemplate.imageUrl}
                alt={selectedTemplate.name}
                className="h-[38px] w-[76px] shrink-0 rounded-[1px] bg-[#0E0E10] object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] font-medium text-[#E4E4E8]">
                  {selectedTemplate.name}
                </div>
                <div className="truncate text-[10px] text-[#7E7E86]">
                  {selectedTemplate.category} · 约 2:1 横向跨页
                </div>
              </div>
            </button>
          </div>
        )}

        <PanelSection
          title="孩子照片（同一娃）"
          badge={`${childPhotos.length}/${maxChildPhotos}`}
          defaultOpen
          rightAction={
            childPhotos.length > 0 ? (
              <button
                type="button"
                onClick={onClearChildPhotos}
                className="text-[10px] text-[#7E7E86] hover:text-[#F0A0A4]"
              >
                清空
              </button>
            ) : undefined
          }
        >
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsChildDragOver(true);
            }}
            onDragLeave={() => setIsChildDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsChildDragOver(false);
              if (e.dataTransfer.files?.length) onDropChildFiles(e.dataTransfer.files);
            }}
            onClick={onTriggerChildUpload}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onTriggerChildUpload();
              }
            }}
            className={`cursor-pointer rounded-[2px] border border-dashed px-2.5 text-center transition-colors ${
              childPhotos.length > 0 ? "py-2" : "py-4"
            } ${
              isChildDragOver
                ? "border-[#C89352] bg-[#C89352]/10"
                : "border-[#34343B] bg-[#131315] hover:border-[#C89352]/70"
            }`}
          >
            <div className="text-[11px] font-medium text-[#E4E4E8]">
              {childPhotos.length > 0
                ? `已选 ${childPhotos.length} 张 · 点击继续添加`
                : "+ 添加孩子照片"}
            </div>
            <div className="mt-0.5 text-[10px] text-[#7E7E86]">
              正面、左右 45° 与侧面 · 1–5 张锁脸更稳
            </div>
          </div>

          <div className="flex items-center gap-1">
            <DccButton
              variant="secondary"
              size="xs"
              icon={<Images className="h-3 w-3" />}
              disabled={rawPoolCount === 0}
              onClick={onOpenChildRawPicker}
              className="flex-1"
            >
              客片池 ({rawPoolCount})
            </DccButton>
            <DccButton
              variant="secondary"
              size="xs"
              icon={<UserCheck className="h-3 w-3" />}
              disabled={identitySlotCount === 0}
              onClick={onFillFromIdentityCard}
              className="flex-1"
            >
              带入三视图 ({identitySlotCount})
            </DccButton>
          </div>

          {childPhotos.length > 0 && (
            <div className="grid grid-cols-3 gap-1.5 pt-0.5">
              {childPhotos.map((photo, idx) => (
                <div
                  key={photo.id}
                  className="group relative aspect-square overflow-hidden rounded-[2px] border border-[#2A2A2E] bg-[#0E0E10]"
                >
                  <ThumbnailImg
                    src={photo.dataUrl}
                    maxSide={180}
                    alt={photo.name}
                    className="h-full w-full object-cover"
                  />
                  <span className="dcc-mono absolute bottom-0.5 left-0.5 rounded-[1px] bg-[#0B0B0C]/80 px-1 text-[9px] text-[#C8C8D0]">
                    #{idx + 1}
                  </span>
                  <button
                    type="button"
                    aria-label={`移除第 ${idx + 1} 张孩子照片`}
                    onClick={() => onRemoveChildPhoto(photo.id)}
                    className="absolute right-0.5 top-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#0B0B0C]/85 text-[#DCDCE0] hover:bg-[#E06C75] hover:text-white"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </PanelSection>

        <PanelSection
          title="参考图迁移 · 可选"
          badge={transferRef ? `${transferKinds.length}项` : undefined}
          defaultOpen
        >
          {transferRef ? (
            <div className="flex items-center gap-2 rounded-[2px] border border-[#2E2E34] bg-[#131315] p-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={transferRef.dataUrl}
                alt={transferRef.name}
                className="h-11 w-11 shrink-0 rounded-[1px] object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] text-[#E4E4E8]">
                  {transferRef.name}
                </div>
                <button
                  type="button"
                  onClick={onTriggerTransferUpload}
                  className="text-[10px] text-[#C89352] hover:underline"
                >
                  更换参考图
                </button>
              </div>
              <button
                type="button"
                aria-label="移除迁移参考图"
                onClick={onRemoveTransferRef}
                className="inline-flex h-5 w-5 items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#F0A0A4]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              <button
                type="button"
                onClick={onTriggerTransferUpload}
                className="flex w-full items-center gap-2 rounded-[2px] border border-dashed border-[#34343B] bg-[#131315] px-2.5 py-2 text-left hover:border-[#C89352]/70"
              >
                <Upload className="h-3.5 w-3.5 shrink-0 text-[#C89352]" />
                <div className="min-w-0">
                  <div className="text-[11px] text-[#E4E4E8]">添加迁移参考图</div>
                  <div className="text-[10px] text-[#7E7E86]">
                    借另一张样片的服装、造型、光影或背景
                  </div>
                </div>
              </button>
              {(rawPoolCount > 0 || deliverablesCount > 0) && (
                <div className="flex items-center gap-1">
                  {deliverablesCount > 0 && (
                    <DccButton
                      variant="ghost"
                      size="xs"
                      onClick={onOpenTransferDeliverablePicker}
                      className="flex-1"
                    >
                      从成片选 ({deliverablesCount})
                    </DccButton>
                  )}
                  {rawPoolCount > 0 && (
                    <DccButton
                      variant="ghost"
                      size="xs"
                      onClick={onOpenTransferRawPicker}
                      className="flex-1"
                    >
                      从客片池选
                    </DccButton>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            {LAYOUT_TRANSFER_OPTIONS.map((opt) => {
              const checked = transferKinds.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={checked}
                  onClick={() => onToggleTransferKind(opt.id)}
                  className={`flex items-start gap-1.5 rounded-[2px] border px-2 py-1.5 text-left transition-colors ${
                    checked
                      ? "border-[#C89352]/80 bg-[#C89352]/12 text-[#F0F0F4]"
                      : "border-[#262629] bg-[#131315] text-[#9A9AA2] hover:border-[#3A3A40]"
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-3 w-3 shrink-0 items-center justify-center rounded-[2px] border ${
                      checked
                        ? "border-[#C89352] bg-[#C89352] text-[#111113]"
                        : "border-[#4A4A52]"
                    }`}
                  >
                    {checked && <Check className="h-2 w-2" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[11px] font-medium leading-tight">
                      {opt.label}
                    </span>
                    <span className="mt-0.5 block text-[9px] leading-tight text-[#7E7E86]">
                      {opt.hint}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-[10px] leading-relaxed text-[#7E7E86]">
            版面仍按左侧参考款式生成；迁移图只影响勾选项目，不影响孩子五官。
          </p>
        </PanelSection>

        <PanelSection title="文案与美姿 · 可选" defaultOpen={false}>
          <div className="space-y-2">
            <div className="space-y-1">
              <span className="block text-[10px] text-[#9E9EA6]">整版美姿数量</span>
              <SegmentedControl<LayoutPoseDensity>
                fullWidth
                size="xs"
                value={poseDensity}
                onChange={onPoseDensityChange}
                options={[
                  { value: "6-8", label: "6–8 个美姿" },
                  { value: "4-6", label: "4–6 个美姿" },
                ]}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="layout-headline" className="block text-[10px] text-[#9E9EA6]">
                指定主标题（留空 AI 自动写）
              </label>
              <input
                id="layout-headline"
                type="text"
                maxLength={50}
                value={headline}
                onChange={(e) => onHeadlineChange(e.target.value)}
                placeholder="例如：小小的你，温柔了时光"
                className="h-[26px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] placeholder:text-[#5A5A62] focus:border-[#C89352] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="layout-subline" className="block text-[10px] text-[#9E9EA6]">
                指定副标题 / 落款（留空自动）
              </label>
              <input
                id="layout-subline"
                type="text"
                maxLength={70}
                value={subline}
                onChange={(e) => onSublineChange(e.target.value)}
                placeholder="例如：满月纪念 · 2026"
                className="h-[26px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] placeholder:text-[#5A5A62] focus:border-[#C89352] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="layout-notes" className="block text-[10px] text-[#9E9EA6]">
                补充要求
              </label>
              <textarea
                id="layout-notes"
                rows={2}
                value={extraNotes}
                onChange={(e) => onExtraNotesChange(e.target.value)}
                placeholder="例如：整体偏暖奶油色、多留白、不加日期"
                className="w-full resize-none rounded-[2px] border border-[#262629] bg-[#111113] px-2 py-1.5 text-[11px] text-[#E4E4E8] placeholder:text-[#5A5A62] focus:border-[#C89352] focus:outline-none"
              />
            </div>
          </div>
        </PanelSection>

        <PanelSection title="输出画幅与规格" defaultOpen>
          <ImageOutputControls value={outputSpec} onChange={onOutputSpecChange} />
          {hasActiveModel && !modelSupportsExact2to1 && (
            <p className="mt-1 text-[10px] leading-relaxed text-[#9E9EA6]">
              当前模型未声明固定 2:1 像素规格，将自动按参考款式横向跨页比例输出。
            </p>
          )}
        </PanelSection>
      </div>

      <div className="shrink-0 space-y-1.5 border-t border-[#0B0B0C] bg-[#1B1B1D] p-2.5">
        <AutoSaveFolderHint
          workspace="layout-studio"
          taskScope={taskScope}
          hasInput={childPhotos.length > 0}
          assignToOrder={assignToOrder}
          onToggleAssignToOrder={onToggleAssignToOrder}
        />
        <DccButton
          variant="primary"
          size="md"
          loading={submitting}
          disabled={childPhotos.length === 0 || !selectedTemplate}
          icon={<Sparkles className="h-3.5 w-3.5" />}
          onClick={onGenerate}
          className="w-full justify-center"
        >
          {submitting ? "正在提交特色版..." : "生成特色版"}
        </DccButton>
        <p className="text-center text-[10px] leading-[14px] text-[#7E7E86]">
          出片后可在画布点「改文案」「调配色」，或按 F 擦回真脸 / I 局部重绘
        </p>
      </div>
    </aside>
  );
}

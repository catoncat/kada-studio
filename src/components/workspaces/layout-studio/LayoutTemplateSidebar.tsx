"use client";

import React, { useState } from "react";
import { Check, FolderUp, Grid2x2, Search, Trash2, Upload } from "lucide-react";
import {
  LAYOUT_TEMPLATE_CATEGORIES,
  type LayoutTemplateCategory,
  type LayoutTemplateItem,
} from "@/data/layout-templates";
import { DccButton, DccSelect } from "@/components/ui/dcc-primitives";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";

export interface LayoutTemplateSidebarProps {
  allTemplates: LayoutTemplateItem[];
  filteredTemplates: LayoutTemplateItem[];
  selectedTemplateId: string;
  hasRealStudioRefs: boolean;
  activeCategory: LayoutTemplateCategory | "all";
  onCategoryChange: (category: LayoutTemplateCategory | "all") => void;
  importCategory: LayoutTemplateCategory;
  onImportCategoryChange: (category: LayoutTemplateCategory) => void;
  searchKeyword: string;
  onSearchChange: (keyword: string) => void;
  onSelectTemplate: (template: LayoutTemplateItem) => void;
  onOpenGallery: () => void;
  onTriggerImportFiles: () => void;
  onTriggerImportFolder: () => void;
  onDropFiles: (files: FileList) => void;
  onDeleteCustom: (id: string) => void;
}

export function LayoutTemplateSidebar({
  allTemplates,
  filteredTemplates,
  selectedTemplateId,
  hasRealStudioRefs,
  activeCategory,
  onCategoryChange,
  importCategory,
  onImportCategoryChange,
  searchKeyword,
  onSearchChange,
  onSelectTemplate,
  onOpenGallery,
  onTriggerImportFiles,
  onTriggerImportFolder,
  onDropFiles,
  onDeleteCustom,
}: LayoutTemplateSidebarProps) {
  const [isDragOver, setIsDragOver] = useState(false);

  return (
    <aside
      aria-label="特色版参考款式库"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files?.length) onDropFiles(e.dataTransfer.files);
      }}
      className={`flex w-[264px] shrink-0 flex-col border-r border-[#0B0B0C] bg-[#18181A] transition-colors ${
        isDragOver ? "ring-1 ring-inset ring-[#C89352]" : ""
      }`}
    >
      <div className="flex h-[32px] shrink-0 items-center justify-between border-b border-[#0B0B0C] px-2.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-medium text-[#E4E4E8]">
            特色版款式
          </span>
          <span className="dcc-mono text-[10px] text-[#7E7E86]">
            {allTemplates.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenGallery}
          className="inline-flex h-[20px] items-center gap-1 rounded-[2px] px-1.5 text-[10px] text-[#C89352] hover:bg-[#242428]"
        >
          <Grid2x2 className="h-2.5 w-2.5" />
          <span>浏览全部</span>
        </button>
      </div>

      <div className="space-y-1.5 border-b border-[#222226] p-2">
        <div className="flex items-center gap-1">
          <DccSelect<LayoutTemplateCategory>
            ariaLabel="导入归属分类"
            value={importCategory}
            onChange={onImportCategoryChange}
            className="w-[82px] shrink-0 [&_select]:h-[24px] [&_select]:text-[10px]"
            options={LAYOUT_TEMPLATE_CATEGORIES.map((c) => ({
              value: c,
              label: c,
            }))}
          />
          <DccButton
            variant="secondary"
            size="xs"
            icon={<Upload className="h-3 w-3" />}
            onClick={onTriggerImportFiles}
            className="flex-1"
          >
            导入款式
          </DccButton>
          <DccButton
            variant="ghost"
            size="xs"
            title="直接选择整个跨页文件夹（如 80 款）批量导入"
            icon={<FolderUp className="h-3 w-3" />}
            onClick={onTriggerImportFolder}
          />
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#686870]" />
          <input
            type="text"
            value={searchKeyword}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜索款式编号 / 风格..."
            className="h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] pl-6 pr-2 text-[11px] text-[#E4E4E8] placeholder:text-[#5C5C64] focus:border-[#C89352] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => onCategoryChange("all")}
            className={`rounded-[2px] border px-1.5 py-[1px] text-[10px] ${
              activeCategory === "all"
                ? "border-[#C89352] bg-[#C89352]/15 text-[#F4CE98]"
                : "border-[#262629] bg-[#1D1D20] text-[#9A9AA2] hover:text-[#E4E4E8]"
            }`}
          >
            全部
          </button>
          {LAYOUT_TEMPLATE_CATEGORIES.map((cat) => {
            const count = allTemplates.filter((t) => t.category === cat).length;
            if (count === 0) return null;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => onCategoryChange(cat)}
                className={`rounded-[2px] border px-1.5 py-[1px] text-[10px] ${
                  activeCategory === cat
                    ? "border-[#C89352] bg-[#C89352]/15 text-[#F4CE98]"
                    : "border-[#262629] bg-[#1D1D20] text-[#9A9AA2] hover:text-[#E4E4E8]"
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
        {!hasRealStudioRefs && (
          <div className="rounded-[2px] border border-dashed border-[#34343B] bg-[#141416] px-2.5 py-2 text-[10px] leading-[15px] text-[#8E8E96]">
            管理员可在「管理后台 → 特色版模板」统一上传全店共享样册；此处也可拖入或导入本机临时款式。
          </div>
        )}

        {filteredTemplates.map((item) => {
          const active = selectedTemplateId === item.id;
          return (
            <div
              key={item.id}
              className={`group relative overflow-hidden rounded-[2px] border bg-[#121214] transition-colors ${
                active
                  ? "border-[#C89352] shadow-[0_0_0_1px_rgba(200,147,82,0.45)]"
                  : "border-[#262629] hover:border-[#42424A]"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectTemplate(item)}
                className="block w-full text-left"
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
                      maxSide={360}
                      alt={item.name}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  )}
                  <span className="absolute left-1 top-1 rounded-[1px] bg-[#0B0B0C]/80 px-1 text-[9px] leading-[14px] text-[#D4D4DC]">
                    {item.source === "builtin-blueprint"
                      ? `${item.category} · 样板`
                      : item.source === "server-ref"
                        ? `${item.category} · 共享`
                        : item.category}
                  </span>
                  {active && (
                    <span className="absolute right-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#C89352] text-[#111113]">
                      <Check className="h-2 w-2" strokeWidth={3} />
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-1 px-2 py-1">
                  <span className="truncate text-[11px] text-[#DCDCE0]">
                    {item.name}
                  </span>
                </div>
              </button>
              {item.source === "custom" && (
                <button
                  type="button"
                  aria-label={`删除 ${item.name}`}
                  onClick={() => onDeleteCustom(item.id)}
                  className="absolute bottom-1 right-1 inline-flex h-4 w-4 items-center justify-center rounded-[2px] bg-[#18181A]/90 text-[#8E8E96] opacity-0 hover:text-[#F0A0A4] group-hover:opacity-100"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

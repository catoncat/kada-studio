"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useMemo, useState } from "react";
import { FolderClock, Plus, Sparkles, Trash2, Copy } from "lucide-react";
import {
  SHIGUANG_WALL_GROUPS,
  SHIGUANG_WALL_STYLES,
  type ShiguangWallGroup,
  type ShiguangWallStyle,
} from "@/data/shiguang-catalog";
import type { SavedShiguangProjectSummary } from "@/lib/shiguang-idb";

export interface ShiguangSampleGalleryViewProps {
  readonly mode: "samples" | "projects";
  readonly recommendedStyleIds: readonly string[];
  readonly projects: readonly SavedShiguangProjectSummary[];
  readonly activeProjectId: string | null;
  readonly onSelectSample: (style: ShiguangWallStyle) => void;
  readonly onStartCustomWall: () => void;
  readonly onOpenProject: (projectId: string) => void;
  readonly onDuplicateProject: (projectId: string) => void;
  readonly onDeleteProject: (projectId: string) => void;
  readonly onSwitchToSamples: () => void;
}

export function ShiguangSampleGalleryView({
  mode,
  recommendedStyleIds,
  projects,
  activeProjectId,
  onSelectSample,
  onStartCustomWall,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onSwitchToSamples,
}: ShiguangSampleGalleryViewProps) {
  const [selectedGroup, setSelectedGroup] = useState<"all" | "recommended" | ShiguangWallGroup>("all");

  const filteredStyles = useMemo(() => {
    if (selectedGroup === "all") return SHIGUANG_WALL_STYLES;
    if (selectedGroup === "recommended") {
      const recSet = new Set(recommendedStyleIds);
      const matched = SHIGUANG_WALL_STYLES.filter((s) => recSet.has(s.id));
      return matched.length > 0 ? matched : SHIGUANG_WALL_STYLES;
    }
    return SHIGUANG_WALL_STYLES.filter((s) => s.group === selectedGroup);
  }, [recommendedStyleIds, selectedGroup]);

  if (mode === "projects") {
    return (
      <div className="flex-1 overflow-y-auto px-7 py-7 bg-[#F6F3EE] text-[#2E221B]">
        <div className="max-w-[1640px] mx-auto space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E3DBD0] pb-5">
            <div className="space-y-1.5">
              <h1
                className="text-[28px] font-semibold tracking-[-0.02em] text-[#261B14]"
                style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
              >
                我的制作记录
              </h1>
              <p className="text-[14px] text-[#6E5E53]">
                所有制作进度与图层均在本机浏览器实时保存，点击卡片即可继续编辑或重新导出双图。
              </p>
            </div>
            <button
              type="button"
              onClick={onSwitchToSamples}
              className="inline-flex h-10 items-center gap-2 rounded-[6px] bg-[#38261B] px-4 text-[13.5px] font-medium text-[#FDFBF8] transition-colors hover:bg-[#4B3426]"
            >
              <Plus className="h-4 w-4" />
              <span>挑样片新建一单</span>
            </button>
          </div>

          {projects.length === 0 ? (
            <div className="rounded-[10px] border border-[#E2D9CE] bg-[#FDFBF8] px-8 py-16 text-center space-y-3">
              <FolderClock className="mx-auto h-9 w-9 text-[#9A887A]" />
              <p className="text-[15px] font-medium text-[#34261E]">暂无已保存的时光对望制作单</p>
              <p className="text-[13.5px] text-[#75655A]">
                前往「样片首页」点选任意一款光影墙，即可自动创建并保存制作进度。
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onSwitchToSamples}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[#38261B] px-4 text-[13px] font-medium text-[#FDFBF8] hover:bg-[#4B3426]"
                >
                  前往样片首页选款
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {projects.map((proj) => {
                const isCurrent = proj.projectId === activeProjectId;
                const timeStr = new Date(proj.updatedAt).toLocaleString("zh-CN", {
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                });
                return (
                  <div
                    key={proj.projectId}
                    className={[
                      "group flex flex-col overflow-hidden rounded-[10px] border bg-[#FDFBF8] transition-shadow hover:shadow-[0_10px_28px_rgba(46,34,27,0.09)]",
                      isCurrent ? "border-[#895533] ring-1 ring-[#895533]" : "border-[#E3DBD0]",
                    ].join(" ")}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj.projectId)}
                      className="relative aspect-[2/1] w-full overflow-hidden bg-[#EAE2D6] text-left"
                    >
                      <img
                        src={proj.previewThumbUrl}
                        alt={proj.title}
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    </button>
                    <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="truncate text-[15px] font-semibold text-[#281D16]">
                            {proj.title}
                          </h3>
                          <span className="shrink-0 text-[13px] tabular-nums text-[#7A685B]">
                            {proj.completedSteps}/6 步
                          </span>
                        </div>
                        <p className="mt-1 text-[13px] tabular-nums text-[#7A685B]">
                          更新于 {timeStr} · {proj.hasMainPhoto ? "已导入原片" : "待导入原片"}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-[#ECE5DC] pt-2.5">
                        <button
                          type="button"
                          onClick={() => onOpenProject(proj.projectId)}
                          className="rounded-[5px] bg-[#38261B] px-3 py-1.5 text-[13px] font-medium text-[#FDFBF8] hover:bg-[#4C3527]"
                        >
                          继续制作
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onDuplicateProject(proj.projectId)}
                            title="复制副本"
                            aria-label="复制副本"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[#6E5E53] hover:bg-[#EFE9E0] hover:text-[#2E221B]"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteProject(proj.projectId)}
                            title="删除此单"
                            aria-label="删除此单"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[#8A5A52] hover:bg-[#F7E8E6] hover:text-[#B43C2F]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-7 py-6 bg-[#F6F3EE] text-[#2E221B]">
      <div className="max-w-[1720px] mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[13px] font-medium text-[#895533]">时光对望样片库 · 21 款原色光影墙</p>
            <h1
              className="text-[28px] font-semibold tracking-[-0.02em] text-[#241A14]"
              style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
            >
              点一款样片，直接进入制作
            </h1>
            <p className="text-[13.5px] text-[#6B5B50]">
              点击样片后会创建本单，自动带入这款的原色墙面、官配文案、人物比例与签名预设；墙色保持样片原样，不再按客片重染。
            </p>
          </div>

          <button
            type="button"
            onClick={onStartCustomWall}
            className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[#D4C9BC] bg-[#FDFBF8] px-3.5 text-[13px] font-medium text-[#3A2A1F] transition-colors hover:border-[#895533] hover:bg-[#F5EFE6]"
          >
            <Plus className="h-3.5 w-3.5 text-[#895533]" />
            <span>自定义 2:1 空墙开单</span>
          </button>
        </div>

        {/* Connected Segmented Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="样片色系筛选"
            className="inline-flex flex-wrap items-center rounded-[7px] border border-[#DDD4C8] bg-[#EFEAE2] p-1 gap-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedGroup === "all"}
              onClick={() => setSelectedGroup("all")}
              className={[
                "rounded-[5px] px-3 py-1.5 text-[13px] font-medium transition-colors",
                selectedGroup === "all"
                  ? "bg-[#FDFBF8] text-[#261B14] shadow-[0_1px_3px_rgba(38,27,20,0.08)]"
                  : "text-[#6B5B50] hover:text-[#261B14]",
              ].join(" ")}
            >
              全部 21 款
            </button>
            {recommendedStyleIds.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={selectedGroup === "recommended"}
                onClick={() => setSelectedGroup("recommended")}
                className={[
                  "inline-flex items-center gap-1 rounded-[5px] px-3 py-1.5 text-[13px] font-medium transition-colors",
                  selectedGroup === "recommended"
                    ? "bg-[#FDFBF8] text-[#895533] shadow-[0_1px_3px_rgba(38,27,20,0.08)]"
                    : "text-[#7D4E2D] hover:text-[#261B14]",
                ].join(" ")}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>契合当前客片色调</span>
              </button>
            )}
            {SHIGUANG_WALL_GROUPS.map((grp) => (
              <button
                key={grp}
                type="button"
                role="tab"
                aria-selected={selectedGroup === grp}
                onClick={() => setSelectedGroup(grp)}
                className={[
                  "rounded-[5px] px-3 py-1.5 text-[13px] font-medium transition-colors",
                  selectedGroup === grp
                    ? "bg-[#FDFBF8] text-[#261B14] shadow-[0_1px_3px_rgba(38,27,20,0.08)]"
                    : "text-[#6B5B50] hover:text-[#261B14]",
                ].join(" ")}
              >
                {grp}
              </button>
            ))}
          </div>
        </div>

        {/* 5-Column Sample Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4">
          {filteredStyles.map((style) => {
            const isRec = recommendedStyleIds.includes(style.id);
            return (
              <button
                key={style.id}
                type="button"
                onClick={() => onSelectSample(style)}
                className={[
                  "group flex flex-col overflow-hidden rounded-[9px] border bg-[#FDFBF8] text-left transition-transform duration-150 hover:-translate-y-0.5 hover:shadow-[0_10px_26px_rgba(46,34,27,0.10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#895533]",
                  isRec ? "border-[#B88456]" : "border-[#E3DBD0] hover:border-[#BBA793]",
                ].join(" ")}
              >
                <div className="aspect-[2/1] w-full overflow-hidden bg-[#E8E0D4]">
                  <img
                    src={style.sampleUrl}
                    alt={`${style.id} ${style.label}`}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                  />
                </div>
                <div className="flex flex-1 flex-col justify-between p-3.5 space-y-1.5">
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[15px] font-semibold tabular-nums text-[#241A14]">
                        {style.id}　{style.label}
                      </span>
                      {isRec && (
                        <span className="shrink-0 text-[12px] font-medium text-[#895533]">
                          色调契合
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[13px] text-[#766559]">
                      {style.group} · 《{style.title}》
                    </p>
                  </div>
                  <p className="line-clamp-2 text-[13px] leading-[1.5] text-[#625348]">
                    {style.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

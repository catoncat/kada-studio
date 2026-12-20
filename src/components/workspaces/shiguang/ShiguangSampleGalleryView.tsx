"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useMemo, useState } from "react";
import { Copy, FolderClock, Plus, Search, Sparkles, Trash2 } from "lucide-react";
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
  readonly hasCustomerPhoto?: boolean;
  readonly recommendationReasons?: Readonly<Record<string, string>>;
}

function readOptionalField(record: object, key: string): string {
  if (key in record) {
    const val = (record as Record<string, unknown>)[key];
    if (typeof val === "string") return val.trim();
  }
  return "";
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
  hasCustomerPhoto = false,
  recommendationReasons,
}: ShiguangSampleGalleryViewProps) {
  const [selectedGroup, setSelectedGroup] = useState<"all" | "recommended" | ShiguangWallGroup>("all");
  const [projectQuery, setProjectQuery] = useState("");

  const showRecommendations = hasCustomerPhoto && recommendedStyleIds.length > 0;

  const filteredStyles = useMemo(() => {
    if (selectedGroup === "all") return SHIGUANG_WALL_STYLES;
    if (selectedGroup === "recommended") {
      if (!showRecommendations) return SHIGUANG_WALL_STYLES;
      const recSet = new Set(recommendedStyleIds);
      const matched = SHIGUANG_WALL_STYLES.filter((s) => recSet.has(s.id));
      return matched.length > 0 ? matched : SHIGUANG_WALL_STYLES;
    }
    return SHIGUANG_WALL_STYLES.filter((s) => s.group === selectedGroup);
  }, [recommendedStyleIds, selectedGroup, showRecommendations]);

  const filteredProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((proj) => {
      const customerName = readOptionalField(proj, "customerName");
      const orderNo = readOptionalField(proj, "orderNo");
      return (
        proj.title.toLowerCase().includes(q) ||
        proj.styleId.toLowerCase().includes(q) ||
        customerName.toLowerCase().includes(q) ||
        orderNo.toLowerCase().includes(q)
      );
    });
  }, [projectQuery, projects]);

  if (mode === "projects") {
    return (
      <div className="flex-1 overflow-y-auto px-6 py-6 bg-[#F6F3EE] text-[#2E221B]">
        <div className="max-w-[1640px] mx-auto space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E3DBD0] pb-4">
            <div className="space-y-1">
              <h1
                className="text-[26px] font-semibold tracking-[-0.02em] text-[#261B14]"
                style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
              >
                我的制作记录
              </h1>
              <p className="text-[13.5px] text-[#6E5E53]">
                所有制作进度与图层均在本机浏览器实时保存，点击卡片继续编辑或导出双图。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-[#8B7A6D]" />
                <input
                  type="search"
                  value={projectQuery}
                  onChange={(e) => setProjectQuery(e.target.value)}
                  placeholder="搜索客户名 / 单号 / 款式"
                  aria-label="搜索制作记录"
                  className="h-9 w-56 rounded-[6px] border border-[#D4C8BA] bg-[#FDFBF8] pl-8 pr-3 text-[13px] text-[#2E221B] placeholder:text-[#96867A] focus:border-[#895533] focus:outline-none"
                />
              </label>
              <button
                type="button"
                onClick={onSwitchToSamples}
                className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[#38261B] px-3.5 text-[13px] font-medium text-[#FDFBF8] transition-colors hover:bg-[#4B3426]"
              >
                <Plus className="h-4 w-4" />
                <span>挑样片新建</span>
              </button>
            </div>
          </div>

          {projects.length === 0 ? (
            <div className="rounded-[10px] border border-[#E2D9CE] bg-[#FDFBF8] px-8 py-14 text-center space-y-3">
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
          ) : filteredProjects.length === 0 ? (
            <div className="rounded-[10px] border border-[#E2D9CE] bg-[#FDFBF8] px-8 py-12 text-center text-[14px] text-[#6E5E53]">
              未找到匹配「{projectQuery.trim()}」的制作记录
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredProjects.map((proj) => {
                const isCurrent = proj.projectId === activeProjectId;
                const customerName = readOptionalField(proj, "customerName");
                const orderNo = readOptionalField(proj, "orderNo");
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
                      className="relative aspect-[2/1] w-full shrink-0 overflow-hidden bg-[#EAE2D6] text-left"
                    >
                      <img
                        src={proj.previewThumbUrl}
                        alt={proj.title}
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    </button>
                    <div className="flex flex-1 flex-col justify-between p-3.5 space-y-2.5">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="truncate text-[14.5px] font-semibold text-[#281D16]">
                            {proj.title}
                          </h3>
                          <span className="shrink-0 text-[13px] tabular-nums text-[#7A685B]">
                            {proj.completedSteps}/6 步
                          </span>
                        </div>
                        {(customerName || orderNo) && (
                          <p className="truncate text-[13px] text-[#5C493D]">
                            {[customerName, orderNo ? `单号 ${orderNo}` : ""].filter(Boolean).join(" · ")}
                          </p>
                        )}
                        <p className="text-[13px] tabular-nums text-[#7A685B]">
                          更新于 {timeStr} · {proj.hasMainPhoto ? "已导片" : "待导片"}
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
    <div className="flex-1 overflow-y-auto px-6 py-5 bg-[#F6F3EE] text-[#2E221B]">
      <div className="max-w-[1720px] mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1
              className="text-[24px] font-semibold tracking-[-0.02em] text-[#241A14]"
              style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
            >
              点一款样片，直接进入制作
            </h1>
            <span className="text-[13px] text-[#7A685B]">21 款原色光影墙</span>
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
        <div className="flex flex-wrap items-center gap-2">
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
                "rounded-[5px] px-3 py-1 text-[13px] font-medium transition-colors whitespace-nowrap",
                selectedGroup === "all"
                  ? "bg-[#FDFBF8] text-[#261B14] shadow-[0_1px_3px_rgba(38,27,20,0.08)]"
                  : "text-[#6B5B50] hover:text-[#261B14]",
              ].join(" ")}
            >
              全部 21 款
            </button>
            {showRecommendations && (
              <button
                type="button"
                role="tab"
                aria-selected={selectedGroup === "recommended"}
                onClick={() => setSelectedGroup("recommended")}
                className={[
                  "inline-flex items-center gap-1 rounded-[5px] px-3 py-1 text-[13px] font-medium transition-colors whitespace-nowrap",
                  selectedGroup === "recommended"
                    ? "bg-[#FDFBF8] text-[#895533] shadow-[0_1px_3px_rgba(38,27,20,0.08)]"
                    : "text-[#7D4E2D] hover:text-[#261B14]",
                ].join(" ")}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>契合当前客片</span>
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
                  "rounded-[5px] px-3 py-1 text-[13px] font-medium transition-colors whitespace-nowrap",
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

        {/* Balanced Sample Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3.5">
          {filteredStyles.map((style) => {
            const isRec = showRecommendations && recommendedStyleIds.includes(style.id);
            const recReason = isRec ? recommendationReasons?.[style.id] : undefined;
            return (
              <button
                key={style.id}
                type="button"
                onClick={() => onSelectSample(style)}
                className={[
                  "group flex flex-col overflow-hidden rounded-[9px] border bg-[#FDFBF8] text-left transition-all duration-150 hover:-translate-y-0.5 hover:shadow-[0_10px_24px_rgba(46,34,27,0.10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#895533]",
                  isRec ? "border-[#B88456] ring-1 ring-[#B88456]/40" : "border-[#E3DBD0] hover:border-[#BBA793]",
                ].join(" ")}
              >
                <div className="relative aspect-[2/1] w-full shrink-0 overflow-hidden bg-[#E8E0D4]">
                  <img
                    src={style.sampleUrl}
                    alt={`${style.id} ${style.label}`}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                  />
                  {isRec && (
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-[4px] bg-[#895533]/92 px-2 py-0.5 text-[13px] font-medium text-[#FDFBF8] shadow-sm">
                      <Sparkles className="h-3 w-3" />
                      <span>{recReason || "推荐款"}</span>
                    </span>
                  )}
                </div>
                <div className="px-3 py-2.5 space-y-0.5">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="truncate text-[14.5px] font-semibold tabular-nums text-[#241A14]">
                      {style.id} {style.label}
                    </span>
                    <span className="shrink-0 text-[13px] text-[#7A685B]">{style.group}</span>
                  </div>
                  <p className="truncate text-[13px] text-[#66564A]">{style.hint}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

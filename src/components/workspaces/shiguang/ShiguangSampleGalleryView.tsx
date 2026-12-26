"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useMemo, useState } from "react";
import { Copy, FolderClock, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import {
  getShiguangNewbornEdition,
  SHIGUANG_NEWBORN_EDITIONS,
  SHIGUANG_WALL_GROUPS,
  type ShiguangEditionId,
  type ShiguangWallGroup,
  type ShiguangWallStyle,
} from "@/data/shiguang-catalog";
import type { SavedShiguangProjectSummary } from "@/lib/shiguang-idb";

export interface ShiguangSampleGalleryViewProps {
  readonly mode: "samples" | "projects";
  readonly wallStyles: readonly ShiguangWallStyle[];
  readonly recommendedStyleIds: readonly string[];
  readonly projects: readonly SavedShiguangProjectSummary[];
  readonly activeProjectId: string | null;
  readonly onSelectSample: (style: ShiguangWallStyle) => void;
  readonly onSelectEdition?: (edition: Exclude<ShiguangEditionId, "standard">) => void;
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
  wallStyles,
  recommendedStyleIds,
  projects,
  activeProjectId,
  onSelectSample,
  onSelectEdition,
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
    if (selectedGroup === "all") return wallStyles;
    if (selectedGroup === "recommended") {
      if (!showRecommendations) return wallStyles;
      const recSet = new Set(recommendedStyleIds);
      const matched = wallStyles.filter((s) => recSet.has(s.id));
      return matched.length > 0 ? matched : wallStyles;
    }
    return wallStyles.filter((s) => s.group === selectedGroup);
  }, [recommendedStyleIds, selectedGroup, showRecommendations, wallStyles]);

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
      <div className="flex-1 overflow-y-auto bg-[var(--sg-bg-page)] px-6 py-6 text-[var(--sg-text)]">
        <div className="mx-auto max-w-[1640px] space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--sg-border)] pb-4">
            <div className="space-y-1">
              <h1
                className="text-[26px] font-semibold tracking-[-0.02em] text-[var(--sg-text)]"
                style={{ fontFamily: "var(--sg-font-display)" }}
              >
                我的制作记录
              </h1>
              <p className="text-[13.5px] text-[var(--sg-text-secondary)]">
                所有制作进度与图层均在本机浏览器实时保存，点击卡片继续编辑或导出双图。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-[var(--sg-text-muted)]" />
                <input
                  type="search"
                  value={projectQuery}
                  onChange={(e) => setProjectQuery(e.target.value)}
                  placeholder="搜索客户名 / 单号 / 款式"
                  aria-label="搜索制作记录"
                  className="h-9 w-56 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-input)] pl-8 pr-3 text-[13px] text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:border-[var(--sg-accent)] focus:outline-none"
                />
              </label>
              <button
                type="button"
                onClick={onSwitchToSamples}
                className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--sg-primary-bg)] px-3.5 text-[13px] font-medium text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)]"
              >
                <Plus className="h-4 w-4" />
                <span>挑样片新建</span>
              </button>
            </div>
          </div>

          {projects.length === 0 ? (
            <div className="space-y-3 rounded-[10px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] px-8 py-14 text-center">
              <FolderClock className="mx-auto h-9 w-9 text-[var(--sg-text-muted)]" />
              <p className="text-[15px] font-medium text-[var(--sg-text)]">暂无已保存的时光对望制作单</p>
              <p className="text-[13.5px] text-[var(--sg-text-secondary)]">
                前往「样片首页」点选任意一款光影墙，即可自动创建并保存制作进度。
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onSwitchToSamples}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--sg-primary-bg)] px-4 text-[13px] font-medium text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)]"
                >
                  前往样片首页选款
                </button>
              </div>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="rounded-[10px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] px-8 py-12 text-center text-[14px] text-[var(--sg-text-secondary)]">
              未找到匹配「{projectQuery.trim()}」的制作记录
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filteredProjects.map((proj, idx) => {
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
                      "group flex flex-col overflow-hidden rounded-[10px] border bg-[var(--sg-bg-card)] transition-shadow hover:shadow-[var(--sg-shadow-card)]",
                      isCurrent
                        ? "border-[var(--sg-accent)] ring-1 ring-[var(--sg-accent)]"
                        : "border-[var(--sg-border)] hover:border-[var(--sg-border-strong)]",
                    ].join(" ")}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj.projectId)}
                      className="relative aspect-[2/1] w-full shrink-0 overflow-hidden bg-[var(--sg-bg-canvas-well)] text-left"
                    >
                      <img
                        src={proj.previewThumbUrl}
                        alt={proj.title}
                        loading={idx < 8 ? "eager" : "lazy"}
                        decoding="async"
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    </button>
                    <div className="flex flex-1 flex-col justify-between space-y-2.5 p-3.5">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="truncate text-[14.5px] font-semibold text-[var(--sg-text)]">
                            {proj.title}
                          </h3>
                          <span className="shrink-0 text-[13px] tabular-nums text-[var(--sg-text-muted)]">
                            {proj.completedSteps}/6 步
                          </span>
                        </div>
                        {(customerName || orderNo) && (
                          <p className="truncate text-[13px] text-[var(--sg-text-secondary)]">
                            {[customerName, orderNo ? `单号 ${orderNo}` : ""].filter(Boolean).join(" · ")}
                          </p>
                        )}
                        <p className="text-[13px] tabular-nums text-[var(--sg-text-muted)]">
                          更新于 {timeStr} · {proj.hasMainPhoto ? "已导片" : "待导片"}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-[var(--sg-border-subtle)] pt-2.5">
                        <button
                          type="button"
                          onClick={() => onOpenProject(proj.projectId)}
                          className="rounded-[5px] bg-[var(--sg-primary-bg)] px-3 py-1.5 text-[13px] font-medium text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)]"
                        >
                          继续制作
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onDuplicateProject(proj.projectId)}
                            title="复制副本"
                            aria-label="复制副本"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[var(--sg-text-secondary)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteProject(proj.projectId)}
                            title="删除此单"
                            aria-label="删除此单"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[var(--sg-danger-text)] opacity-85 transition-colors hover:bg-[var(--sg-danger-bg)] hover:opacity-100"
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
    <div className="flex-1 overflow-y-auto bg-[var(--sg-bg-page)] px-6 py-5 text-[var(--sg-text)]">
      <div className="mx-auto max-w-[1720px] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1
              className="text-[24px] font-semibold tracking-[-0.02em] text-[var(--sg-text)]"
              style={{ fontFamily: "var(--sg-font-display)" }}
            >
              点一款样片，直接进入制作
            </h1>
          </div>

          <button
            type="button"
            onClick={onStartCustomWall}
            className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3.5 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]"
          >
            <Plus className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" />
            <span>自定义 2:1 空墙开单</span>
          </button>
        </div>

        {onSelectEdition && (
          <section aria-label="上门新生儿专属版式" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-semibold text-[var(--sg-text)]">上门新生儿专属版式</span>
                <span className="rounded-[4px] bg-[var(--sg-accent-soft)] px-2 py-0.5 text-[12px] font-medium text-[var(--sg-accent-text)]">
                  含专属光影墙 · 10 首文案 · 双人宽站位
                </span>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {SHIGUANG_NEWBORN_EDITIONS.map((ed) => (
                <button
                  key={ed.id}
                  type="button"
                  onClick={() => onSelectEdition(ed.id)}
                  className="group flex items-stretch overflow-hidden rounded-[10px] border border-[var(--sg-accent-border)] bg-[var(--sg-bg-card)] text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--sg-accent)] hover:shadow-[var(--sg-shadow-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sg-accent)]"
                >
                  <div className="relative aspect-[2/1] w-[196px] shrink-0 overflow-hidden bg-[var(--sg-bg-canvas-well)] sm:w-[224px]">
                    <img
                      src={ed.previewThumbUrl}
                      alt={ed.label}
                      width={800}
                      height={400}
                      loading="eager"
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                    <span className="absolute left-2 top-2 rounded-[4px] bg-[var(--sg-primary-bg)] px-2 py-0.5 text-[12px] font-semibold text-[var(--sg-primary-fg)] shadow-sm">
                      {ed.badge}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col justify-between px-3.5 py-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[14.5px] font-semibold text-[var(--sg-text)]">
                          {ed.label}
                        </span>
                        <span className="shrink-0 text-[12.5px] font-medium text-[var(--sg-accent-text)] group-hover:underline">
                          进入制作 →
                        </span>
                      </div>
                      <p className="text-[13px] font-medium text-[var(--sg-text-secondary)]">
                        {ed.subtitle}
                      </p>
                    </div>
                    <p className="line-clamp-1 text-[12px] text-[var(--sg-text-muted)]">
                      {ed.id === "newborn-maternity"
                        ? "配《奶油月光》《干花法式》及《等你》等 5 首孕妈文案"
                        : "配《教堂拱窗》《墨绿丝绒》、双人宽站位及《谢谢你来》等 5 首婚纱文案"}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="样片色系筛选"
            className="inline-flex flex-wrap items-center gap-0.5 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedGroup === "all"}
              onClick={() => setSelectedGroup("all")}
              className={[
                "whitespace-nowrap rounded-[5px] px-3 py-1 text-[13px] font-medium transition-colors",
                selectedGroup === "all"
                  ? "bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]"
                  : "text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]",
              ].join(" ")}
            >
              全部 {wallStyles.length} 款
            </button>
            {showRecommendations && (
              <button
                type="button"
                role="tab"
                aria-selected={selectedGroup === "recommended"}
                onClick={() => setSelectedGroup("recommended")}
                className={[
                  "inline-flex items-center gap-1 whitespace-nowrap rounded-[5px] px-3 py-1 text-[13px] font-medium transition-colors",
                  selectedGroup === "recommended"
                    ? "bg-[var(--sg-bg-seg-active)] text-[var(--sg-accent-text)] shadow-[var(--sg-shadow-seg)]"
                    : "text-[var(--sg-accent-text)] hover:text-[var(--sg-text)]",
                ].join(" ")}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>契合当前客片</span>
              </button>
            )}
            {SHIGUANG_WALL_GROUPS.filter((grp) => wallStyles.some((s) => s.group === grp)).map((grp) => (
              <button
                key={grp}
                type="button"
                role="tab"
                aria-selected={selectedGroup === grp}
                onClick={() => setSelectedGroup(grp)}
                className={[
                  "whitespace-nowrap rounded-[5px] px-3 py-1 text-[13px] font-medium transition-colors",
                  selectedGroup === grp
                    ? "bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]"
                    : "text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]",
                ].join(" ")}
              >
                {grp}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {filteredStyles.map((style, idx) => {
            const isRec = showRecommendations && recommendedStyleIds.includes(style.id);
            const recReason = isRec ? recommendationReasons?.[style.id] : undefined;
            const editionMeta = getShiguangNewbornEdition(style.edition);
            return (
              <button
                key={style.id}
                type="button"
                onClick={() => onSelectSample(style)}
                className={[
                  "group flex flex-col overflow-hidden rounded-[9px] border bg-[var(--sg-bg-card)] text-left transition-all duration-150 hover:-translate-y-0.5 hover:shadow-[var(--sg-shadow-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sg-accent)]",
                  isRec
                    ? "border-[var(--sg-accent-border)] ring-1 ring-[var(--sg-accent)]/35"
                    : "border-[var(--sg-border)] hover:border-[var(--sg-border-strong)]",
                ].join(" ")}
              >
                <div className="relative aspect-[2/1] w-full shrink-0 overflow-hidden bg-[var(--sg-bg-canvas-well)]">
                  <img
                    src={style.sampleThumbUrl ?? style.sampleUrl}
                    alt={`${style.id} ${style.label}`}
                    width={800}
                    height={400}
                    loading={idx < 8 ? "eager" : "lazy"}
                    decoding="async"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                  />
                  {editionMeta && (
                    <span className="absolute left-2 top-2 rounded-[4px] bg-black/70 px-2 py-0.5 text-[12px] font-medium text-[#FDFBF8]">
                      {editionMeta.badge}
                    </span>
                  )}
                  {isRec && (
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-[4px] bg-[var(--sg-primary-bg)] px-2 py-0.5 text-[13px] font-medium text-[var(--sg-primary-fg)] shadow-sm">
                      <Sparkles className="h-3 w-3" />
                      <span>{recReason || "推荐款"}</span>
                    </span>
                  )}
                </div>
                <div className="space-y-0.5 px-3 py-2.5">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="truncate text-[14.5px] font-semibold tabular-nums text-[var(--sg-text)]">
                      {style.id} {style.label}
                    </span>
                    <span className="shrink-0 text-[13px] text-[var(--sg-text-muted)]">{style.group}</span>
                  </div>
                  <p className="truncate text-[13px] text-[var(--sg-text-secondary)]">{style.hint}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

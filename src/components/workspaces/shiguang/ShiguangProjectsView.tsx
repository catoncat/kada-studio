"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useId, useMemo, useState } from "react";
import {
  Check,
  Copy,
  FolderClock,
  FolderKanban,
  LayoutGrid,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { SavedShiguangProjectSummary } from "@/lib/shiguang-idb";

const UNASSIGNED_GROUP_KEY = "__unassigned__";

export interface ShiguangProjectsViewProps {
  readonly projects: readonly SavedShiguangProjectSummary[];
  readonly activeProjectId: string | null;
  readonly boundOrderNo?: string;
  readonly onOpenProject: (projectId: string) => void;
  readonly onDuplicateProject: (projectId: string) => void;
  readonly onDeleteProject: (projectId: string) => void;
  readonly onUpdateProjectOrderNo: (projectId: string, orderNo: string) => Promise<void> | void;
  readonly onSwitchToSamples: () => void;
}

interface CustomerProjectGroup {
  readonly key: string;
  readonly label: string;
  readonly isUnassigned: boolean;
  readonly customerNames: readonly string[];
  readonly items: readonly SavedShiguangProjectSummary[];
  readonly latestUpdatedAt: number;
}

function getOrderNo(proj: SavedShiguangProjectSummary): string {
  return typeof proj.orderNo === "string" ? proj.orderNo.trim() : "";
}

function getCustomerName(proj: SavedShiguangProjectSummary): string {
  return typeof proj.customerName === "string" ? proj.customerName.trim() : "";
}

function getGroupKey(proj: SavedShiguangProjectSummary): string {
  const orderNo = getOrderNo(proj);
  if (orderNo) return orderNo;
  const customerName = getCustomerName(proj);
  if (customerName) return customerName;
  return UNASSIGNED_GROUP_KEY;
}

function formatRecordTime(ts: number): string {
  return new Date(ts).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildCustomerGroups(items: readonly SavedShiguangProjectSummary[]): readonly CustomerProjectGroup[] {
  const map = new Map<string, SavedShiguangProjectSummary[]>();
  for (const proj of items) {
    const key = getGroupKey(proj);
    const list = map.get(key);
    if (list) list.push(proj);
    else map.set(key, [proj]);
  }

  const groups: CustomerProjectGroup[] = [];
  for (const [key, groupItems] of map.entries()) {
    const isUnassigned = key === UNASSIGNED_GROUP_KEY;
    const names = new Set<string>();
    let latestUpdatedAt = 0;
    for (const item of groupItems) {
      if (item.updatedAt > latestUpdatedAt) latestUpdatedAt = item.updatedAt;
      const name = getCustomerName(item);
      if (name && name !== key) names.add(name);
    }
    groups.push({
      key,
      label: isUnassigned ? "未填编号 / 临时记录" : key,
      isUnassigned,
      customerNames: [...names],
      items: groupItems,
      latestUpdatedAt,
    });
  }

  return groups.sort((a, b) => {
    if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1;
    return b.latestUpdatedAt - a.latestUpdatedAt;
  });
}

export function ShiguangProjectsView({
  projects,
  activeProjectId,
  boundOrderNo = "",
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onUpdateProjectOrderNo,
  onSwitchToSamples,
}: ShiguangProjectsViewProps) {
  const [projectQuery, setProjectQuery] = useState("");
  const [selectedGroupKey, setSelectedGroupKey] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"grouped" | "flat">("grouped");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [orderNoDraft, setOrderNoDraft] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const datalistId = useId();

  const allGroups = useMemo(() => buildCustomerGroups(projects), [projects]);

  const effectiveGroupKey = useMemo(() => {
    if (selectedGroupKey === "all") return "all";
    return allGroups.some((g) => g.key === selectedGroupKey) ? selectedGroupKey : "all";
  }, [allGroups, selectedGroupKey]);

  const existingOrderNoOptions = useMemo(() => {
    const set = new Set<string>();
    const bound = boundOrderNo.trim();
    if (bound) set.add(bound);
    for (const proj of projects) {
      const code = getOrderNo(proj);
      if (code) set.add(code);
    }
    return [...set];
  }, [boundOrderNo, projects]);

  const filteredProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    return projects.filter((proj) => {
      if (effectiveGroupKey !== "all" && getGroupKey(proj) !== effectiveGroupKey) {
        return false;
      }
      if (!q) return true;
      const customerName = getCustomerName(proj);
      const orderNo = getOrderNo(proj);
      return (
        proj.title.toLowerCase().includes(q) ||
        proj.styleId.toLowerCase().includes(q) ||
        customerName.toLowerCase().includes(q) ||
        orderNo.toLowerCase().includes(q)
      );
    });
  }, [effectiveGroupKey, projectQuery, projects]);

  const visibleGroups = useMemo(() => buildCustomerGroups(filteredProjects), [filteredProjects]);

  const beginEditOrderNo = (proj: SavedShiguangProjectSummary) => {
    setEditingId(proj.projectId);
    setOrderNoDraft(getOrderNo(proj));
  };

  const cancelEditOrderNo = () => {
    setEditingId(null);
    setOrderNoDraft("");
  };

  const commitEditOrderNo = async (projectId: string) => {
    if (savingId === projectId) return;
    setSavingId(projectId);
    try {
      await onUpdateProjectOrderNo(projectId, orderNoDraft.trim());
      setEditingId(null);
      setOrderNoDraft("");
    } finally {
      setSavingId(null);
    }
  };

  const renderCard = (proj: SavedShiguangProjectSummary, idx: number) => {
    const isCurrent = proj.projectId === activeProjectId;
    const customerName = getCustomerName(proj);
    const orderNo = getOrderNo(proj);
    const badgeText = orderNo || customerName;
    const isEditing = editingId === proj.projectId;
    const isSaving = savingId === proj.projectId;
    const timeStr = formatRecordTime(proj.updatedAt);

    return (
      <div
        key={proj.projectId}
        data-testid={`sg-project-card-${proj.projectId}`}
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
          {badgeText && (
            <span className="absolute left-2 top-2 inline-flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-[5px] border border-[#C89352]/45 bg-black/75 px-2 py-0.5 text-[12px] font-medium text-[#F4D8AE] backdrop-blur-[2px]">
              <Tag className="h-3 w-3 shrink-0" />
              <span className="truncate">{badgeText}</span>
            </span>
          )}
        </button>

        <div className="flex flex-1 flex-col justify-between space-y-2.5 p-3.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-[14.5px] font-semibold text-[var(--sg-text)]">
                {proj.title}
              </h3>
              <span className="shrink-0 text-[13px] tabular-nums text-[var(--sg-text-muted)]">
                {proj.completedSteps}/6 步
              </span>
            </div>

            {isEditing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void commitEditOrderNo(proj.projectId);
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  list={datalistId}
                  value={orderNoDraft}
                  maxLength={40}
                  autoFocus
                  disabled={isSaving}
                  onChange={(e) => setOrderNoDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      cancelEditOrderNo();
                    }
                  }}
                  placeholder="输入顾客编号 / 单号"
                  aria-label="编辑顾客编号"
                  className="h-7 min-w-0 flex-1 rounded-[5px] border border-[var(--sg-accent)] bg-[var(--sg-bg-input)] px-2 text-[12.5px] text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isSaving}
                  title="保存编号"
                  aria-label="保存编号"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] bg-[var(--sg-primary-bg)] text-[var(--sg-primary-fg)] hover:bg-[var(--sg-primary-hover)] disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={cancelEditOrderNo}
                  title="取消"
                  aria-label="取消编辑编号"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] border border-[var(--sg-border-strong)] text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </form>
            ) : (
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {orderNo ? (
                  <button
                    type="button"
                    onClick={() => beginEditOrderNo(proj)}
                    title="点击修改顾客编号"
                    className="inline-flex max-w-full items-center gap-1 rounded-[4px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-2 py-0.5 text-[12px] font-medium text-[var(--sg-accent-text)] transition-colors hover:bg-[var(--sg-accent-soft-hover)]"
                  >
                    <Tag className="h-3 w-3 shrink-0" />
                    <span className="truncate">{orderNo}</span>
                    <Pencil className="h-2.5 w-2.5 shrink-0 opacity-70" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => beginEditOrderNo(proj)}
                    title="填写顾客编号以便分组区分"
                    className="inline-flex items-center gap-1 rounded-[4px] border border-dashed border-[var(--sg-border-strong)] px-2 py-0.5 text-[12px] text-[var(--sg-text-muted)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-accent-text)]"
                  >
                    <Tag className="h-3 w-3 shrink-0" />
                    <span>添加编号</span>
                  </button>
                )}
                {customerName && customerName !== orderNo && (
                  <span className="truncate text-[12.5px] text-[var(--sg-text-secondary)]">
                    {customerName}
                  </span>
                )}
              </div>
            )}

            <p className="text-[12.5px] tabular-nums text-[var(--sg-text-muted)]">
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
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[var(--sg-bg-page)] px-6 py-6 text-[var(--sg-text)]">
      <datalist id={datalistId}>
        {existingOrderNoOptions.map((code) => (
          <option key={code} value={code} />
        ))}
      </datalist>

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
              所有制作进度与图层均在本机浏览器实时保存，按顾客编号自动分组，点击卡片继续编辑。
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

        {projects.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="按顾客编号筛选"
              className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={effectiveGroupKey === "all"}
                onClick={() => setSelectedGroupKey("all")}
                className={[
                  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[13px] font-medium transition-colors",
                  effectiveGroupKey === "all"
                    ? "bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]"
                    : "text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]",
                ].join(" ")}
              >
                <span>全部</span>
                <span className="text-[12px] tabular-nums opacity-75">{projects.length}</span>
              </button>
              {allGroups.map((group) => (
                <button
                  key={group.key}
                  type="button"
                  role="tab"
                  aria-selected={effectiveGroupKey === group.key}
                  onClick={() => setSelectedGroupKey(group.key)}
                  className={[
                    "inline-flex max-w-[200px] items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[13px] font-medium transition-colors",
                    effectiveGroupKey === group.key
                      ? "bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]"
                      : "text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]",
                  ].join(" ")}
                >
                  {!group.isUnassigned && (
                    <Tag className="h-3 w-3 shrink-0 text-[var(--sg-accent-text)]" />
                  )}
                  <span className="truncate">{group.isUnassigned ? "未填编号" : group.label}</span>
                  <span className="shrink-0 text-[12px] tabular-nums opacity-75">{group.items.length}</span>
                </button>
              ))}
            </div>

            {effectiveGroupKey === "all" && (
              <div
                role="group"
                aria-label="视图切换"
                className="inline-flex shrink-0 items-center gap-0.5 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-1"
              >
                <button
                  type="button"
                  aria-pressed={viewMode === "grouped"}
                  onClick={() => setViewMode("grouped")}
                  className={[
                    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[12.5px] font-medium transition-colors",
                    viewMode === "grouped"
                      ? "bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]"
                      : "text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]",
                  ].join(" ")}
                >
                  <FolderKanban className="h-3.5 w-3.5" />
                  <span>按编号分组</span>
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === "flat"}
                  onClick={() => setViewMode("flat")}
                  className={[
                    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[12.5px] font-medium transition-colors",
                    viewMode === "flat"
                      ? "bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]"
                      : "text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]",
                  ].join(" ")}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>全部平铺</span>
                </button>
              </div>
            )}
          </div>
        )}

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
        ) : viewMode === "grouped" && effectiveGroupKey === "all" ? (
          <div className="space-y-7">
            {visibleGroups.map((group) => (
              <section
                key={group.key}
                aria-label={group.label}
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sg-border-subtle)] pb-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={[
                        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px]",
                        group.isUnassigned
                          ? "bg-[var(--sg-bg-muted)] text-[var(--sg-text-muted)]"
                          : "bg-[var(--sg-accent-soft)] text-[var(--sg-accent-text)]",
                      ].join(" ")}
                    >
                      <Tag className="h-3.5 w-3.5" />
                    </span>
                    <h2 className="truncate text-[15px] font-semibold text-[var(--sg-text)]">
                      {group.label}
                    </h2>
                    <span className="shrink-0 rounded-full bg-[var(--sg-bg-muted)] px-2 py-0.5 text-[12px] tabular-nums text-[var(--sg-text-secondary)]">
                      {group.items.length} 张
                    </span>
                    {group.customerNames.length > 0 && (
                      <span className="truncate text-[12.5px] text-[var(--sg-text-muted)]">
                        · {group.customerNames.join(" / ")}
                      </span>
                    )}
                  </div>
                  <span className="text-[12px] tabular-nums text-[var(--sg-text-muted)]">
                    最近更新 {formatRecordTime(group.latestUpdatedAt)}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {group.items.map((proj, idx) => renderCard(proj, idx))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredProjects.map((proj, idx) => renderCard(proj, idx))}
          </div>
        )}
      </div>
    </div>
  );
}

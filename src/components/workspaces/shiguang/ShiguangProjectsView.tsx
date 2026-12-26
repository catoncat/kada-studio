"use client";

import React, { useId, useMemo, useState } from "react";
import { AlertTriangle, FolderClock, FolderKanban, LayoutGrid, Plus, Search, Tag, Trash2 } from "lucide-react";
import type { SavedShiguangProjectSummary } from "@/lib/shiguang-idb";
import {
  ShiguangProjectCard, formatRecordTime, getCustomerName, getOrderNo, isProjectExported,
  type ShiguangProjectLiveStatus,
} from "./ShiguangProjectCard";

export type { ShiguangProjectLiveStatus } from "./ShiguangProjectCard";

const UNASSIGNED_GROUP_KEY = "__unassigned__";
type StatusFilter = "all" | "running" | "attention" | "unexported" | "exported";

export interface ShiguangProjectsViewProps {
  readonly projects: readonly SavedShiguangProjectSummary[];
  readonly activeProjectId: string | null;
  readonly boundOrderNo?: string;
  readonly liveStatuses?: Readonly<Record<string, ShiguangProjectLiveStatus | undefined>>;
  readonly retentionWarning?: boolean;
  readonly onOpenProject: (projectId: string) => void;
  readonly onDuplicateProject: (projectId: string) => void;
  readonly onDeleteProject: (projectId: string) => void;
  readonly onBatchDeleteExported?: (projectIds: readonly string[]) => Promise<void> | void;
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

const STATUS_FILTERS: readonly { readonly id: StatusFilter; readonly label: string }[] = [
  { id: "all", label: "全部" },
  { id: "running", label: "制作中" },
  { id: "attention", label: "待核对" },
  { id: "unexported", label: "未导出" },
  { id: "exported", label: "已导出" },
];

const TAB_BASE = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 py-1 font-medium transition-colors";
const TAB_ACTIVE = "bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]";
const TAB_IDLE = "text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]";
const TABLIST_CLASS = "inline-flex max-w-full flex-wrap items-center gap-1 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-1";
const GRID_CLASS = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
const PRIMARY_BTN = "inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--sg-primary-bg)] text-[13px] font-medium text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)]";

function getGroupKey(proj: SavedShiguangProjectSummary): string {
  return getOrderNo(proj) || getCustomerName(proj) || UNASSIGNED_GROUP_KEY;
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
  return groups.sort((a, b) =>
    a.isUnassigned !== b.isUnassigned ? (a.isUnassigned ? 1 : -1) : b.latestUpdatedAt - a.latestUpdatedAt,
  );
}

function matchesStatusFilter(
  proj: SavedShiguangProjectSummary,
  live: ShiguangProjectLiveStatus | undefined,
  filter: StatusFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "running") return live?.kind === "running" || live?.kind === "queued";
  if (filter === "attention") return live?.kind === "attention" || Boolean(proj.hasMissingAssets);
  return filter === "exported" ? isProjectExported(proj) : !isProjectExported(proj);
}

interface BatchClearControlProps {
  readonly count: number;
  readonly confirming: boolean;
  readonly clearing: boolean;
  readonly warnStyle: boolean;
  readonly onStartConfirm: () => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

function BatchClearExportedControl({
  count, confirming, clearing, warnStyle, onStartConfirm, onCancel, onConfirm,
}: BatchClearControlProps) {
  if (confirming) {
    return (
      <div className="inline-flex items-center gap-1.5">
        <button type="button" disabled={clearing} onClick={onConfirm} className="rounded-[5px] border border-[var(--sg-danger-border)] bg-[var(--sg-danger-bg)] px-2.5 py-1 text-[12px] font-medium text-[var(--sg-danger-text)] disabled:opacity-50">
          {clearing ? "清理中…" : `确认清理 ${count} 单`}
        </button>
        <button type="button" disabled={clearing} onClick={onCancel} className="rounded-[5px] px-2 py-1 text-[12px] text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)]">
          取消
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onStartConfirm}
      className={
        warnStyle
          ? "rounded-[5px] border border-[var(--sg-warn-border)] px-2.5 py-1 text-[12px] font-medium text-[var(--sg-warn-text)] hover:bg-[var(--sg-bg-card)]/60"
          : "inline-flex items-center gap-1 rounded-[5px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 py-1 text-[12px] font-medium text-[var(--sg-danger-text)] hover:bg-[var(--sg-danger-bg)]"
      }
    >
      {!warnStyle && <Trash2 className="h-3.5 w-3.5" />}
      <span>清理已导出 ({count})</span>
    </button>
  );
}

export function ShiguangProjectsView({
  projects, activeProjectId, boundOrderNo = "", liveStatuses, retentionWarning = false,
  onOpenProject, onDuplicateProject, onDeleteProject, onBatchDeleteExported, onUpdateProjectOrderNo, onSwitchToSamples,
}: ShiguangProjectsViewProps) {
  const [projectQuery, setProjectQuery] = useState("");
  const [selectedGroupKey, setSelectedGroupKey] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [viewMode, setViewMode] = useState<"grouped" | "flat">("grouped");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [orderNoDraft, setOrderNoDraft] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [confirmBatchClear, setConfirmBatchClear] = useState(false);
  const [batchClearing, setBatchClearing] = useState(false);
  const datalistId = useId();

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = { all: projects.length, running: 0, attention: 0, unexported: 0, exported: 0 };
    for (const proj of projects) {
      const live = liveStatuses?.[proj.projectId];
      if (live?.kind === "running" || live?.kind === "queued") counts.running += 1;
      if (live?.kind === "attention" || proj.hasMissingAssets) counts.attention += 1;
      if (isProjectExported(proj)) counts.exported += 1;
      else counts.unexported += 1;
    }
    return counts;
  }, [liveStatuses, projects]);

  const cleanableExportedIds = useMemo(
    () => projects.filter((p) => isProjectExported(p) && !liveStatuses?.[p.projectId] && !p.hasMissingAssets).map((p) => p.projectId),
    [liveStatuses, projects],
  );

  const allGroups = useMemo(() => buildCustomerGroups(projects), [projects]);
  const effectiveGroupKey = useMemo(
    () => (selectedGroupKey === "all" || allGroups.some((g) => g.key === selectedGroupKey) ? selectedGroupKey : "all"),
    [allGroups, selectedGroupKey],
  );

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
      if (effectiveGroupKey !== "all" && getGroupKey(proj) !== effectiveGroupKey) return false;
      if (!matchesStatusFilter(proj, liveStatuses?.[proj.projectId], statusFilter)) return false;
      if (!q) return true;
      return (
        proj.title.toLowerCase().includes(q) ||
        proj.styleId.toLowerCase().includes(q) ||
        getCustomerName(proj).toLowerCase().includes(q) ||
        getOrderNo(proj).toLowerCase().includes(q)
      );
    });
  }, [effectiveGroupKey, liveStatuses, projectQuery, projects, statusFilter]);

  const visibleGroups = useMemo(() => buildCustomerGroups(filteredProjects), [filteredProjects]);

  const handleBatchClearExported = async () => {
    if (!onBatchDeleteExported || batchClearing || cleanableExportedIds.length === 0) return;
    setBatchClearing(true);
    try {
      await onBatchDeleteExported(cleanableExportedIds);
      setConfirmBatchClear(false);
    } finally {
      setBatchClearing(false);
    }
  };

  const beginEditOrderNo = (proj: SavedShiguangProjectSummary) => { setEditingId(proj.projectId); setOrderNoDraft(getOrderNo(proj)); };
  const cancelEditOrderNo = () => { setEditingId(null); setOrderNoDraft(""); };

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

  const renderProjectCard = (proj: SavedShiguangProjectSummary, idx: number) => (
    <ShiguangProjectCard
      key={proj.projectId}
      project={proj}
      eagerImage={idx < 8}
      isCurrent={proj.projectId === activeProjectId}
      liveStatus={liveStatuses?.[proj.projectId]}
      isEditing={editingId === proj.projectId}
      isSaving={savingId === proj.projectId}
      orderNoDraft={orderNoDraft}
      datalistId={datalistId}
      onOpen={onOpenProject}
      onDuplicate={onDuplicateProject}
      onDelete={onDeleteProject}
      onBeginEditOrderNo={beginEditOrderNo}
      onOrderNoDraftChange={setOrderNoDraft}
      onCommitEditOrderNo={(id) => void commitEditOrderNo(id)}
      onCancelEditOrderNo={cancelEditOrderNo}
    />
  );

  const batchClearProps = {
    count: cleanableExportedIds.length, confirming: confirmBatchClear, clearing: batchClearing,
    onStartConfirm: () => setConfirmBatchClear(true),
    onCancel: () => setConfirmBatchClear(false),
    onConfirm: () => void handleBatchClearExported(),
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[var(--sg-bg-page)] px-6 py-6 text-[var(--sg-text)]">
      <datalist id={datalistId}>
        {existingOrderNoOptions.map((code) => <option key={code} value={code} />)}
      </datalist>

      <div className="mx-auto max-w-[1640px] space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--sg-border)] pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[var(--sg-text)]" style={{ fontFamily: "var(--sg-font-display)" }}>
                我的制作
              </h1>
              <span className="inline-flex items-center rounded-[5px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-muted)] px-2 py-0.5 text-[12px] font-medium text-[var(--sg-text-secondary)]">
                本机记录
              </span>
            </div>
            <p className="text-[13.5px] text-[var(--sg-text-secondary)]">
              仅保存在当前浏览器的本机账号记录中，不跨设备同步，页面地址也仅在本机有效。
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
            <button type="button" onClick={onSwitchToSamples} className={`${PRIMARY_BTN} px-3.5`}>
              <Plus className="h-4 w-4" />
              <span>新建出片</span>
            </button>
          </div>
        </div>

        {retentionWarning && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-[9px] border border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] px-4 py-2.5 text-[13px] text-[var(--sg-warn-text)]">
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>本机已存超过 40 单，制作中与未导出单据已自动保护。可筛选「已导出」清理旧单。</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {statusFilter !== "exported" && statusCounts.exported > 0 && (
                <button
                  type="button"
                  onClick={() => setStatusFilter("exported")}
                  className="rounded-[5px] border border-[var(--sg-warn-border)] bg-[var(--sg-bg-card)]/70 px-2.5 py-1 text-[12px] font-medium text-[var(--sg-warn-text)] transition-colors hover:bg-[var(--sg-bg-card)]"
                >
                  查看已导出 ({statusCounts.exported})
                </button>
              )}
              {onBatchDeleteExported && cleanableExportedIds.length > 0 && <BatchClearExportedControl {...batchClearProps} warnStyle />}
            </div>
          </div>
        )}

        {projects.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div role="tablist" aria-label="按制作状态筛选" className={TABLIST_CLASS}>
                {STATUS_FILTERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === item.id}
                    onClick={() => setStatusFilter(item.id)}
                    className={`${TAB_BASE} text-[12.5px] ${statusFilter === item.id ? TAB_ACTIVE : TAB_IDLE}`}
                  >
                    <span>{item.label}</span>
                    <span className="text-[12px] tabular-nums opacity-75">{statusCounts[item.id]}</span>
                  </button>
                ))}
              </div>
              {statusFilter === "exported" && !retentionWarning && onBatchDeleteExported && cleanableExportedIds.length > 0 && (
                <BatchClearExportedControl {...batchClearProps} warnStyle={false} />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="tablist" aria-label="按顾客编号筛选" className={TABLIST_CLASS}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveGroupKey === "all"}
                  onClick={() => setSelectedGroupKey("all")}
                  className={`${TAB_BASE} text-[13px] ${effectiveGroupKey === "all" ? TAB_ACTIVE : TAB_IDLE}`}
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
                    className={`${TAB_BASE} max-w-[200px] text-[13px] ${effectiveGroupKey === group.key ? TAB_ACTIVE : TAB_IDLE}`}
                  >
                    {!group.isUnassigned && <Tag className="h-3 w-3 shrink-0 text-[var(--sg-accent-text)]" />}
                    <span className="truncate">{group.isUnassigned ? "未填编号" : group.label}</span>
                    <span className="shrink-0 text-[12px] tabular-nums opacity-75">{group.items.length}</span>
                  </button>
                ))}
              </div>

              {effectiveGroupKey === "all" && (
                <div role="group" aria-label="视图切换" className="inline-flex shrink-0 items-center gap-0.5 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-1">
                  <button type="button" aria-pressed={viewMode === "grouped"} onClick={() => setViewMode("grouped")} className={`${TAB_BASE} text-[12.5px] ${viewMode === "grouped" ? TAB_ACTIVE : TAB_IDLE}`}>
                    <FolderKanban className="h-3.5 w-3.5" />
                    <span>按编号分组</span>
                  </button>
                  <button type="button" aria-pressed={viewMode === "flat"} onClick={() => setViewMode("flat")} className={`${TAB_BASE} text-[12.5px] ${viewMode === "flat" ? TAB_ACTIVE : TAB_IDLE}`}>
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span>全部平铺</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {projects.length === 0 ? (
          <div className="space-y-3 rounded-[10px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] px-8 py-14 text-center">
            <FolderClock className="mx-auto h-9 w-9 text-[var(--sg-text-muted)]" />
            <p className="text-[15px] font-medium text-[var(--sg-text)]">暂无已保存的时光对望制作单</p>
            <p className="text-[13.5px] text-[var(--sg-text-secondary)]">前往「新建出片」放照片或挑一款光影墙，即可自动创建并保存本机制作进度。</p>
            <div className="pt-2">
              <button type="button" onClick={onSwitchToSamples} className={`${PRIMARY_BTN} px-4`}>新建出片</button>
            </div>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="space-y-2 rounded-[10px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] px-8 py-12 text-center text-[14px] text-[var(--sg-text-secondary)]">
            <p>{projectQuery.trim() ? `未找到匹配「${projectQuery.trim()}」的制作记录` : "当前筛选条件下暂无制作记录"}</p>
            {statusFilter !== "all" && (
              <button type="button" onClick={() => setStatusFilter("all")} className="text-[13px] font-medium text-[var(--sg-accent-text)] hover:underline">查看全部记录</button>
            )}
          </div>
        ) : viewMode === "grouped" && effectiveGroupKey === "all" ? (
          <div className="space-y-7">
            {visibleGroups.map((group) => (
              <section key={group.key} aria-label={group.label} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sg-border-subtle)] pb-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] ${group.isUnassigned ? "bg-[var(--sg-bg-muted)] text-[var(--sg-text-muted)]" : "bg-[var(--sg-accent-soft)] text-[var(--sg-accent-text)]"}`}>
                      <Tag className="h-3.5 w-3.5" />
                    </span>
                    <h2 className="truncate text-[15px] font-semibold text-[var(--sg-text)]">{group.label}</h2>
                    <span className="shrink-0 rounded-full bg-[var(--sg-bg-muted)] px-2 py-0.5 text-[12px] tabular-nums text-[var(--sg-text-secondary)]">{group.items.length} 张</span>
                    {group.customerNames.length > 0 && <span className="truncate text-[12.5px] text-[var(--sg-text-muted)]">· {group.customerNames.join(" / ")}</span>}
                  </div>
                  <span className="text-[12px] tabular-nums text-[var(--sg-text-muted)]">最近更新 {formatRecordTime(group.latestUpdatedAt)}</span>
                </div>
                <div className={GRID_CLASS}>{group.items.map(renderProjectCard)}</div>
              </section>
            ))}
          </div>
        ) : (
          <div className={GRID_CLASS}>{filteredProjects.map(renderProjectCard)}</div>
        )}
      </div>
    </div>
  );
}

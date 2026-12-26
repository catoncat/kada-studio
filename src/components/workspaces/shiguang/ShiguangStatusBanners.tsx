"use client";

import React from "react";
import { AlertTriangle, FolderOpen, ImageOff, RefreshCw, ShieldAlert } from "lucide-react";
import type { ShiguangPersistedJob } from "@/lib/shiguang-idb";
import type { ShiguangQueueSummary } from "./ShiguangEditorShell";
import type { ShiguangProjectLiveStatus } from "./ShiguangProjectsView";

export interface ShiguangSaveErrorInfo {
  readonly projectId: string;
  readonly message: string;
  readonly at: number;
}

export function deriveShiguangProjectLiveStatuses(
  jobs: readonly ShiguangPersistedJob[],
): Record<string, ShiguangProjectLiveStatus> {
  const map: Record<string, ShiguangProjectLiveStatus> = {};
  for (const j of jobs) {
    if (j.status === "inflight") map[j.projectId] = { kind: "running", label: "制作中" };
    else if (j.status === "queued" && map[j.projectId]?.kind !== "running") map[j.projectId] = { kind: "queued", label: "排队中" };
    else if ((j.status === "interrupted_unconfirmed" || j.status === "postprocess_failed" || j.status === "persist_failed") && !map[j.projectId]) {
      map[j.projectId] = { kind: "attention", label: "待核对" };
    }
  }
  return map;
}

export function pickShiguangQueueTargetJob(jobs: readonly ShiguangPersistedJob[]): ShiguangPersistedJob | undefined {
  return (
    jobs.find((j) => j.status === "interrupted_unconfirmed" || j.status === "postprocess_failed" || j.status === "persist_failed") ??
    jobs.find((j) => j.status === "inflight" || j.status === "queued")
  );
}

export interface ShiguangStatusBannersProps {
  readonly showReadonlyBanner: boolean;
  readonly onRequestTakeover: () => void;
  readonly retentionWarning: boolean;
  readonly onOpenProjects?: () => void;
  readonly lastSaveError: ShiguangSaveErrorInfo | null;
  readonly onRetrySave: () => void;
  readonly showMissingAssets: boolean;
  readonly onRepairMissingAssets: () => void;
  readonly queueSummary?: ShiguangQueueSummary | null;
}

const bannerChip =
  "inline-flex flex-wrap items-center gap-2 rounded-[6px] border px-2.5 py-1 text-[12px] leading-snug";

const actionBtn =
  "inline-flex items-center gap-1 rounded-[4px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] px-2 py-0.5 text-[12px] font-medium whitespace-nowrap text-[var(--sg-accent-text)] transition-colors hover:border-[var(--sg-accent)]";

export function ShiguangStatusBanners({
  showReadonlyBanner,
  onRequestTakeover,
  retentionWarning,
  onOpenProjects,
  lastSaveError,
  onRetrySave,
  showMissingAssets,
  onRepairMissingAssets,
  queueSummary,
}: ShiguangStatusBannersProps) {
  const queueText = queueSummary
    ? [
        queueSummary.activeCount > 0 && `${queueSummary.activeCount} 制作中`,
        queueSummary.queuedCount > 0 && `${queueSummary.queuedCount} 排队中`,
        queueSummary.attentionCount > 0 && `${queueSummary.attentionCount} 待核对`,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  const hasContent =
    showReadonlyBanner ||
    retentionWarning ||
    Boolean(lastSaveError) ||
    showMissingAssets ||
    Boolean(queueSummary && queueText);

  if (!hasContent) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="shrink-0 flex flex-wrap items-center gap-2 border-b border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-3 py-1.5 text-[var(--sg-text-secondary)]"
    >
      {showReadonlyBanner && (
        <span className={`${bannerChip} border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] text-[var(--sg-warn-text)]`}>
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>另一标签页正在编辑时光对望，当前为只读查看</span>
          <button type="button" onClick={onRequestTakeover} className={actionBtn}>
            接管编辑权
          </button>
        </span>
      )}

      {retentionWarning && (
        <span className={`${bannerChip} border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] text-[var(--sg-warn-text)]`}>
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>本机制作记录已超过 40 单，未导出的制作单已自动保护，建议前往「我的制作」清理历史已导出记录</span>
          {onOpenProjects && (
            <button type="button" onClick={onOpenProjects} className={actionBtn}>
              <FolderOpen className="h-3 w-3 shrink-0" />
              <span>前往清理</span>
            </button>
          )}
        </span>
      )}

      {lastSaveError && (
        <span className={`${bannerChip} border-[var(--sg-danger-border)] bg-[var(--sg-danger-bg)] text-[var(--sg-danger-text)]`}>
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>保存失败：{lastSaveError.message || "当前修改暂未保存到本机，请稍后重试"}</span>
          <button type="button" onClick={onRetrySave} className={actionBtn}>
            <RefreshCw className="h-3 w-3 shrink-0" />
            <span>重试保存</span>
          </button>
        </span>
      )}

      {showMissingAssets && (
        <span className={`${bannerChip} border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] text-[var(--sg-warn-text)]`}>
          <ImageOff className="h-3.5 w-3.5 shrink-0" />
          <span>部分历史原片链接已失效，请重新选择原片恢复</span>
          <button type="button" onClick={onRepairMissingAssets} className={actionBtn}>
            去重新选图
          </button>
        </span>
      )}

      {queueSummary && queueText && (
        <button
          type="button"
          onClick={queueSummary.onClick}
          className={[
            "ml-auto inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap transition-colors",
            queueSummary.attentionCount > 0
              ? "border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] text-[var(--sg-warn-text)]"
              : "border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] text-[var(--sg-accent-text)] hover:bg-[var(--sg-accent-soft-hover)]",
          ].join(" ")}
        >
          {queueText}
        </button>
      )}
    </div>
  );
}

"use client";
/* eslint-disable @next/next/no-img-element */

import React from "react";
import { Check, Copy, Pencil, Tag, Trash2, X } from "lucide-react";
import type { SavedShiguangProjectSummary } from "@/lib/shiguang-idb";

export interface ShiguangProjectLiveStatus {
  readonly kind: "running" | "queued" | "attention";
  readonly label: string;
}

export interface CardStatusBadge {
  readonly tone: "ok" | "warn" | "danger" | "accent" | "muted";
  readonly label: string;
}

const BADGE_TONE_CLASS: Readonly<Record<CardStatusBadge["tone"], string>> = {
  ok: "border-[var(--sg-ok-border)] bg-[var(--sg-ok-bg)] text-[var(--sg-ok-text)]",
  warn: "border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] text-[var(--sg-warn-text)]",
  danger: "border-[var(--sg-danger-border)] bg-[var(--sg-danger-bg)] text-[var(--sg-danger-text)]",
  accent: "border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] text-[var(--sg-accent-text)]",
  muted: "border-[var(--sg-border-strong)] bg-[var(--sg-bg-muted)] text-[var(--sg-text-secondary)]",
};

export function getOrderNo(proj: SavedShiguangProjectSummary): string {
  return typeof proj.orderNo === "string" ? proj.orderNo.trim() : "";
}

export function getCustomerName(proj: SavedShiguangProjectSummary): string {
  return typeof proj.customerName === "string" ? proj.customerName.trim() : "";
}

export function isProjectExported(proj: SavedShiguangProjectSummary): boolean {
  return proj.lastExportedRevision !== undefined && proj.lastExportedRevision >= (proj.orderRevision ?? 1);
}

export function formatRecordTime(ts: number): string {
  return new Date(ts).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function getProjectCardStatus(
  proj: SavedShiguangProjectSummary,
  live?: ShiguangProjectLiveStatus,
): CardStatusBadge | null {
  if (live) {
    if (live.kind === "running") return { tone: "accent", label: live.label || "制作中" };
    if (live.kind === "queued") return { tone: "muted", label: live.label || "排队中" };
    return { tone: "warn", label: live.label || "待核对" };
  }
  if (proj.hasMissingAssets) return { tone: "danger", label: "原片待恢复" };
  if (proj.lastExportedRevision !== undefined) {
    return isProjectExported(proj) ? { tone: "ok", label: "已导出" } : { tone: "warn", label: "有未导出的修改" };
  }
  if (proj.hasMainPhoto && proj.completedSteps >= 4) return { tone: "accent", label: "可导出" };
  return null;
}

export interface ShiguangProjectCardProps {
  readonly project: SavedShiguangProjectSummary;
  readonly eagerImage: boolean;
  readonly isCurrent: boolean;
  readonly liveStatus?: ShiguangProjectLiveStatus;
  readonly isEditing: boolean;
  readonly isSaving: boolean;
  readonly orderNoDraft: string;
  readonly datalistId: string;
  readonly onOpen: (projectId: string) => void;
  readonly onDuplicate: (projectId: string) => void;
  readonly onDelete: (projectId: string) => void;
  readonly onBeginEditOrderNo: (project: SavedShiguangProjectSummary) => void;
  readonly onOrderNoDraftChange: (value: string) => void;
  readonly onCommitEditOrderNo: (projectId: string) => void;
  readonly onCancelEditOrderNo: () => void;
}

export function ShiguangProjectCard({
  project, eagerImage, isCurrent, liveStatus, isEditing, isSaving, orderNoDraft, datalistId,
  onOpen, onDuplicate, onDelete, onBeginEditOrderNo, onOrderNoDraftChange, onCommitEditOrderNo, onCancelEditOrderNo,
}: ShiguangProjectCardProps) {
  const customerName = getCustomerName(project);
  const orderNo = getOrderNo(project);
  const badgeText = orderNo || customerName;
  const timeStr = formatRecordTime(project.updatedAt);
  const statusBadge = getProjectCardStatus(project, liveStatus);

  return (
    <div
      data-testid={`sg-project-card-${project.projectId}`}
      className={[
        "group flex flex-col overflow-hidden rounded-[10px] border bg-[var(--sg-bg-card)] transition-shadow hover:shadow-[var(--sg-shadow-card)]",
        isCurrent
          ? "border-[var(--sg-accent)] ring-1 ring-[var(--sg-accent)]"
          : "border-[var(--sg-border)] hover:border-[var(--sg-border-strong)]",
      ].join(" ")}
    >
      <button
        type="button"
        onClick={() => onOpen(project.projectId)}
        className="relative aspect-[2/1] w-full shrink-0 overflow-hidden bg-[var(--sg-bg-canvas-well)] text-left"
      >
        <img
          src={project.previewThumbUrl}
          alt={project.title}
          loading={eagerImage ? "eager" : "lazy"}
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
            <h3 className="truncate text-[14.5px] font-semibold text-[var(--sg-text)]">{project.title}</h3>
            <span className="shrink-0 text-[13px] tabular-nums text-[var(--sg-text-muted)]">{project.completedSteps}/6 步</span>
          </div>

          {statusBadge && (
            <div className="flex items-center gap-1.5">
              <span className={`inline-flex items-center rounded-[4px] border px-2 py-0.5 text-[12px] font-medium leading-tight ${BADGE_TONE_CLASS[statusBadge.tone]}`}>
                {statusBadge.label}
              </span>
            </div>
          )}

          {isEditing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onCommitEditOrderNo(project.projectId);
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
                onChange={(e) => onOrderNoDraftChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    onCancelEditOrderNo();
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
                onClick={onCancelEditOrderNo}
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
                  onClick={() => onBeginEditOrderNo(project)}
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
                  onClick={() => onBeginEditOrderNo(project)}
                  title="填写顾客编号以便分组区分"
                  className="inline-flex items-center gap-1 rounded-[4px] border border-dashed border-[var(--sg-border-strong)] px-2 py-0.5 text-[12px] text-[var(--sg-text-muted)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-accent-text)]"
                >
                  <Tag className="h-3 w-3 shrink-0" />
                  <span>添加编号</span>
                </button>
              )}
              {customerName && customerName !== orderNo && (
                <span className="truncate text-[12.5px] text-[var(--sg-text-secondary)]">{customerName}</span>
              )}
            </div>
          )}

          <p className="text-[12.5px] tabular-nums text-[var(--sg-text-muted)]">
            更新于 {timeStr} · {project.hasMainPhoto ? "已导片" : "待导片"}
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--sg-border-subtle)] pt-2.5">
          <button
            type="button"
            onClick={() => onOpen(project.projectId)}
            className="rounded-[5px] bg-[var(--sg-primary-bg)] px-3 py-1.5 text-[13px] font-medium text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)]"
          >
            继续制作
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onDuplicate(project.projectId)}
              title="复制副本"
              aria-label="复制副本"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[var(--sg-text-secondary)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
            >
              <Copy className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(project.projectId)}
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
}

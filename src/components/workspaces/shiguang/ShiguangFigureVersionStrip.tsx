"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, HelpCircle, ImageOff, Loader2, RefreshCw } from "lucide-react";
import type {
  ShiguangCutoutVersion,
  ShiguangCutoutVersionSource,
} from "@/data/shiguang-catalog";
import type { ShiguangPersistedJob } from "@/lib/shiguang-idb";

export interface ShiguangFigureVersionStripProps {
  readonly versions: readonly ShiguangCutoutVersion[];
  readonly activeVersionId?: string;
  readonly generatingLabel?: string | null;
  readonly postProcessJob?: ShiguangPersistedJob | null;
  readonly persistFailedJob?: ShiguangPersistedJob | null;
  readonly onSelectVersion: (versionId: string) => void;
  readonly onRetryPostProcess?: (jobId: string, mode: "rematte" | "use-raw") => void;
  readonly onRetryPersist?: (jobId: string) => void;
  readonly canRetryPersist?: boolean;
  readonly onDismissJob?: (jobId: string) => void;
  readonly onCancelJob?: (jobId: string, stopRedoOnly?: boolean) => void;
  readonly activeJob?: ShiguangPersistedJob | null;
}

const SOURCE_LABELS: Readonly<Record<ShiguangCutoutVersionSource, string>> = {
  "auto-first": "初版",
  "auto-qc-redo": "质检重做",
  "ai-outside": "AI 生成",
  "ai-matting": "锁姿精抠",
  "ai-gaze-fix": "眼神纠偏",
  "ai-text-edit": "文字微调",
  "direct-upload": "直接导入",
  "manual-lasso": "手动取人",
  "manual-mask": "手工精修",
  legacy: "历史版",
};

function renderQcBadge(
  status: ShiguangCutoutVersion["qcStatus"],
  issues?: readonly string[],
) {
  if (status === "passed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-[4px] border border-[var(--sg-ok-border)] bg-[var(--sg-ok-bg)] px-1 py-px text-[10px] font-medium text-[var(--sg-ok-text)]">
        <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
        通过
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span
        title={issues?.length ? issues.join("；") : undefined}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-[4px] border border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] px-1 py-px text-[10px] font-medium text-[var(--sg-warn-text)]"
      >
        <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
        需留意
      </span>
    );
  }
  if (status === "unavailable") {
    return (
      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-[4px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] px-1 py-px text-[10px] text-[var(--sg-text-muted)]">
        <HelpCircle className="h-2.5 w-2.5" aria-hidden="true" />
        未检
      </span>
    );
  }
  return null;
}

export function ShiguangFigureVersionStrip({
  versions,
  activeVersionId,
  generatingLabel,
  postProcessJob,
  persistFailedJob,
  onSelectVersion,
  onRetryPostProcess,
  onRetryPersist,
  canRetryPersist,
  onDismissJob,
  onCancelJob,
  activeJob,
}: ShiguangFigureVersionStripProps) {
  const showPostProcessCard = Boolean(postProcessJob?.rawResultUrl);
  if (versions.length === 0 && !generatingLabel && !showPostProcessCard && !persistFailedJob) {
    return null;
  }

  const indexById = new Map<string, number>();
  versions.forEach((v, idx) => indexById.set(v.id, idx));
  const activeIndex = activeVersionId ? (indexById.get(activeVersionId) ?? -1) : -1;
  const canCancel = Boolean(
    onCancelJob &&
      activeJob &&
      (activeJob.status === "queued" || activeJob.status === "inflight"),
  );
  const isQueued = activeJob?.status === "queued";
  const stopRedoOnly = !isQueued && activeJob?.kind === "auto-compose" && activeJob.attempt === 1;

  return (
    <section aria-label="人物版本" className="space-y-2">
      {generatingLabel && (
        <div className="flex items-center justify-between gap-2 rounded-[7px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-2.5 py-1.5 text-[11.5px] text-[var(--sg-accent-text)]">
          <div className="flex min-w-0 items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            <span className="truncate">
              {versions.length > 0
                ? `新版生成中（${generatingLabel}）· ${activeIndex >= 0 ? `当前正在预览 V${activeIndex + 1}` : "当前正在预览旧版"}`
                : `正在生成（${generatingLabel}）…`}
            </span>
          </div>
          {canCancel && activeJob && (
            <button
              type="button"
              onClick={() => onCancelJob?.(activeJob.jobId, isQueued ? false : stopRedoOnly)}
              className="shrink-0 rounded-[4px] border border-[var(--sg-accent-border)] bg-[var(--sg-bg-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--sg-text)] transition-colors hover:bg-[var(--sg-bg-hover)]"
            >
              {isQueued ? "取消排队" : stopRedoOnly ? "停止重做" : "取消生成"}
            </button>
          )}
        </div>
      )}

      {showPostProcessCard && postProcessJob && (
        <div className="space-y-2 rounded-[7px] border border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] px-2.5 py-2">
          <p className="text-[12px] font-medium text-[var(--sg-warn-text)]">
            已收到人物原图，本地抠图未完成（无需再次付费）
          </p>
          {onRetryPostProcess && (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => onRetryPostProcess(postProcessJob.jobId, "rematte")}
                className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-[var(--sg-warn-border)] bg-[var(--sg-bg-card)] px-2.5 text-[11.5px] font-medium text-[var(--sg-text)] transition-colors hover:bg-[var(--sg-bg-hover)]"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                免费重新抠图
              </button>
              <button
                type="button"
                onClick={() => onRetryPostProcess(postProcessJob.jobId, "use-raw")}
                className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[11.5px] text-[var(--sg-text-secondary)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
              >
                直接使用原图
              </button>
            </div>
          )}
        </div>
      )}

      {persistFailedJob && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[7px] border border-[var(--sg-danger-border)] bg-[var(--sg-danger-bg)] px-2.5 py-2">
          <p className="min-w-0 text-[12px] font-medium text-[var(--sg-danger-text)]">
            {canRetryPersist === false
              ? "刷新前本机保存未完成，请重新生成或关闭此提示"
              : "人物已生成但本机保存失败"}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            {onRetryPersist && canRetryPersist !== false && (
              <button
                type="button"
                onClick={() => onRetryPersist(persistFailedJob.jobId)}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[5px] border border-[var(--sg-danger-border)] bg-[var(--sg-bg-card)] px-2.5 text-[11.5px] font-medium text-[var(--sg-text)] transition-colors hover:bg-[var(--sg-bg-hover)]"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                重试保存
              </button>
            )}
            {onDismissJob && (
              <button
                type="button"
                onClick={() => onDismissJob(persistFailedJob.jobId)}
                className="inline-flex h-7 shrink-0 items-center rounded-[5px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[11.5px] text-[var(--sg-text-secondary)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
              >
                关闭提示
              </button>
            )}
          </div>
        </div>
      )}

      {versions.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--sg-text-secondary)]">
              人物版本（{versions.length}）
            </span>
            {versions.length > 1 && (
              <span className="text-[11px] text-[var(--sg-text-muted)]">点击随时切换</span>
            )}
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {versions.map((v, idx) => {
              const isActive = v.id === activeVersionId;
              const parentIdx = v.parentVersionId ? indexById.get(v.parentVersionId) : undefined;
              const sourceText = SOURCE_LABELS[v.source] ?? "历史版";
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={isActive}
                  title={v.instruction || `V${idx + 1} ${sourceText}`}
                  onClick={() => onSelectVersion(v.id)}
                  className={[
                    "flex w-[148px] shrink-0 items-start gap-2 rounded-[7px] border p-1.5 text-left transition-colors",
                    isActive
                      ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)]"
                      : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] hover:border-[var(--sg-border-strong)] hover:bg-[var(--sg-bg-hover)]",
                  ].join(" ")}
                >
                  <span className="flex h-11 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-[var(--sg-border)] bg-[var(--sg-bg-canvas-well)]">
                    {v.displayCutoutUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={v.displayCutoutUrl}
                        alt={`V${idx + 1} ${sourceText}`}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <ImageOff className="h-3.5 w-3.5 text-[var(--sg-text-muted)]" aria-hidden="true" />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center justify-between gap-1">
                      <span className="tabular-nums text-[12px] font-semibold text-[var(--sg-text)]">
                        V{idx + 1}
                      </span>
                      {renderQcBadge(v.qcStatus, v.qcIssues)}
                    </span>
                    <span className="truncate text-[11px] text-[var(--sg-text-secondary)]">
                      {sourceText}
                      {parentIdx !== undefined ? ` · 改自 V${parentIdx + 1}` : ""}
                    </span>
                    {v.instruction && (
                      <span className="truncate text-[10.5px] text-[var(--sg-text-muted)]">
                        {v.instruction}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

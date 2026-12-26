"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  Loader2,
  Trash2,
  XCircle,
} from "lucide-react";
import { JobRetryAction } from "@/components/canvas/JobRetryAction";
import { JobPhotoPreview } from "@/components/canvas/GenerationBatchBoard";
import { useKadaStore } from "@/store/kada-store";
import { WORKSPACE_ITEMS, type GenerationJob, type WorkspaceId } from "@/types/kada";
import { DccButton } from "@/components/ui/dcc-primitives";
import { ActualPromptDialog } from "@/components/shell/ActualPromptDialog";
import { formatModelDisplayName } from "@/lib/model-routing";

const WORKSPACE_LABEL_MAP: Record<WorkspaceId, string> = WORKSPACE_ITEMS.reduce(
  (acc, item) => {
    acc[item.id] = item.label;
    return acc;
  },
  {} as Record<WorkspaceId, string>
);

function formatTime(ts: number): string {
  try {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  } catch {
    return "";
  }
}

function JobStatusIcon({ status }: { status: GenerationJob["status"] }) {
  switch (status) {
    case "processing":
      return <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#C89352]" />;
    case "queued":
      return <Clock className="h-3 w-3 shrink-0 text-[#8E8E96]" />;
    case "completed":
      return <Check className="h-3 w-3 shrink-0 text-[#86B87A]" />;
    case "failed":
      return <AlertCircle className="h-3 w-3 shrink-0 text-[#E08084]" />;
  }
}

export function JobsQueuePopover() {
  const {
    jobs,
    managedModels,
    clearCompletedJobs,
    cancelBatchJobs,
    setActiveDeliverableId,
    setCanvasViewMode,
    setActiveWorkspace,
  } = useKadaStore();

  const [open, setOpen] = useState(false);
  const [promptJobId, setPromptJobId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const promptJob = useMemo(
    () => (promptJobId ? jobs.find((j) => j.id === promptJobId) ?? null : null),
    [jobs, promptJobId]
  );

  const stats = useMemo(() => {
    let running = 0;
    let queued = 0;
    let completed = 0;
    let failed = 0;
    let uncertain = 0;
    for (const j of jobs) {
      if (j.status === "processing") running += 1;
      else if (j.status === "queued") queued += 1;
      else if (j.status === "completed") completed += 1;
      else if (j.requiresConfirmation) uncertain += 1;
      else if (j.status === "failed") failed += 1;
    }
    return {
      running,
      queued,
      active: running + queued,
      completed,
      failed,
      uncertain,
      total: jobs.length,
    };
  }, [jobs]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const handleInspectDeliverable = (job: GenerationJob) => {
    if (!job.deliverableId) return;
    setActiveWorkspace(job.workspace);
    setActiveDeliverableId(job.deliverableId);
    setCanvasViewMode("loupe");
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="后台任务队列"
        title="查看后台生成与处理任务队列"
        className={[
          "inline-flex h-[22px] shrink-0 items-center justify-center gap-1 rounded-[2px] border text-[11px] transition-colors",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]",
          stats.total > 0 ? "px-2" : "w-[22px]",
          open
            ? "border-[#424248] bg-[#252529] text-[#F0F0F4]"
            : stats.active > 0
              ? "border-[#383229] bg-[#201D18] text-[#E4E4E8] hover:border-[#C89352]/60"
              : "border-transparent bg-transparent text-[#A4A4AC] hover:bg-[#222226] hover:text-[#E4E4E8]",
        ].join(" ")}
      >
        {stats.active > 0 ? (
          <>
            <Loader2 className="h-[12px] w-[12px] shrink-0 animate-spin text-[#C89352]" />
            <span className="dcc-mono whitespace-nowrap">
              运行中 {stats.active}/{stats.total}
            </span>
          </>
        ) : stats.failed + stats.uncertain > 0 ? (
          <>
            <AlertCircle className="h-[12px] w-[12px] shrink-0 text-[#E08084]" />
            <span className="dcc-mono whitespace-nowrap text-[#E08084]">
              队列 {stats.total}{stats.failed > 0 ? ` · ${stats.failed}失败` : ""}{stats.uncertain > 0 ? ` · ${stats.uncertain}待确认` : ""}
            </span>
          </>
        ) : stats.total > 0 ? (
          <>
            <Layers className="h-[12px] w-[12px] shrink-0" />
            <span className="dcc-mono whitespace-nowrap">队列 {stats.total}</span>
          </>
        ) : (
          <Layers className="h-[12px] w-[12px] shrink-0" />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="后台任务队列"
          className="absolute right-0 top-[29px] z-50 w-[356px] overflow-hidden rounded-[3px] border border-[#2A2A2E] bg-[#1B1B1D] shadow-[0_14px_36px_rgba(0,0,0,0.72)]"
        >
          {/* Header */}
          <div className="flex h-[30px] items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[11px] font-medium text-[#DCDCE0]">
                任务队列
              </span>
              {stats.total > 0 && (
                <span className="dcc-mono text-[10px] text-[#7E7E86]">
                  进行 {stats.active} · 完成 {stats.completed}
                  {stats.failed > 0 ? ` · 失败 ${stats.failed}` : ""}
                  {stats.uncertain > 0 ? ` · 待确认 ${stats.uncertain}` : ""}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {stats.active > 0 && (
                <DccButton
                  variant="danger"
                  size="xs"
                  icon={<XCircle className="h-3 w-3" />}
                  onClick={cancelBatchJobs}
                >
                  取消批次
                </DccButton>
              )}
              {stats.completed + stats.failed > 0 && (
                <DccButton
                  variant="ghost"
                  size="xs"
                  icon={<Trash2 className="h-3 w-3" />}
                  onClick={clearCompletedJobs}
                >
                  清理
                </DccButton>
              )}
            </div>
          </div>

          {/* Body */}
          <div className="max-h-[320px] overflow-y-auto divide-y divide-[#222226]">
            {jobs.length === 0 ? (
              <div className="px-3 py-6 text-center text-[11px] text-[#6E6E76]">
                当前无后台生成或处理任务
              </div>
            ) : (
              jobs.map((job) => {
                const modelLabel = formatModelDisplayName(job.modelId, managedModels);
                return (
                <div
                  key={job.id}
                  className="flex items-start gap-2 px-2.5 py-2 hover:bg-[#202024] transition-colors"
                >
                  <div className="mt-[2px]">
                    <JobStatusIcon status={job.status} />
                  </div>
                  <div className="h-12 w-16 shrink-0 overflow-hidden rounded"><JobPhotoPreview job={job} /></div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] text-[#E4E4E8]">
                        {job.title}
                      </span>
                      <span className="dcc-mono shrink-0 text-[10px] text-[#686870]">
                        {formatTime(job.updatedAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[10px] text-[#8E8E96]">
                        {WORKSPACE_LABEL_MAP[job.workspace] || job.workspace}
                        {job.status === "queued" && " · 排队中"}
                        {job.status === "processing" && ` · ${job.progress || "处理中"}`}
                        {job.status === "completed" && " · 已完成"}
                        {modelLabel ? ` · ${modelLabel}` : ""}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {job.actualPrompt && (
                          <button
                            type="button"
                            onClick={() => setPromptJobId(job.id)}
                            title="查看本次实际发送给模型的提示词"
                            className="inline-flex items-center gap-0.5 rounded-[2px] px-1 py-[1px] text-[10px] text-[#A4A4AC] hover:bg-[#2A2A2F] hover:text-[#E4E4E8]"
                          >
                            <FileText className="h-2.5 w-2.5" />
                            <span>提示词</span>
                          </button>
                        )}
                        {job.status === "failed" && <JobRetryAction jobId={job.id} />}
                        {job.status === "completed" && job.deliverableId && (
                          <button
                            type="button"
                            onClick={() => handleInspectDeliverable(job)}
                            className="inline-flex items-center gap-0.5 rounded-[2px] px-1 py-[1px] text-[10px] text-[#C89352] hover:bg-[#2A2A2F] hover:text-[#D4A162]"
                          >
                            <span>定位成片</span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {job.requiresConfirmation && <p className="text-[10px] text-[#E8C088]">结果待确认</p>}
                    {job.requestId && <p className="break-all font-mono text-[10px] text-[#A4A4AC]">排障编号：{job.requestId}</p>}
                    {job.error && (job.status === "failed" || job.status === "processing") && (
                      <div
                        className={`break-words text-[10px] leading-snug ${job.status === "failed" ? "text-[#E08084]" : "text-[#C89352]"}`}
                        title={job.error}
                      >
                        {job.error}
                      </div>
                    )}
                  </div>
                </div>
                );
              })
            )}
          </div>
        </div>
      )}
      <ActualPromptDialog
        job={promptJob}
        onClose={() => setPromptJobId(null)}
      />
    </div>
  );
}

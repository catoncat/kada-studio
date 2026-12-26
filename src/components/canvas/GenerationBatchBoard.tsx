"use client";

import { JobRetryAction } from "./JobRetryAction";
import { Check, Clock, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { getDeliveryRevision, type GenerationJob } from "@/types/kada";
import { DccButton } from "@/components/ui/dcc-primitives";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";
import { formatModelDisplayName } from "@/lib/model-routing";

const STATUS_LABEL = { queued: "排队中", processing: "生成中", completed: "已完成", failed: "生成失败" };

export function JobPhotoPreview({ job }: { job: GenerationJob }) {
  const { rawPool, deliverables } = useKadaStore();
  const source = job.previewUrl
    || getDeliveryRevision(deliverables.find((card) => card.id === job.targetDeliverableId))?.dataUrl
    || rawPool.find((raw) => raw.id === job.originRawId)?.dataUrl;
  const result = getDeliveryRevision(deliverables.find((card) => card.id === job.deliverableId))?.dataUrl;
  return (
    <div className="flex h-full min-h-0 w-full gap-1 bg-[#111113]">
      <div className="relative min-w-0 flex-1">
        {result || source ? <ThumbnailImg src={(result || source)!} alt={job.sourceName || job.title}
          maxSide={420} className="h-full w-full object-contain" />
          : <div className="flex h-full items-center justify-center text-xs text-[#8E8E96]">{job.sourceName || job.title}</div>}
        <span className="absolute bottom-1 left-1 rounded bg-[#111113]/90 px-1 text-[10px] text-[#DCDCE0]">{result ? "成片" : job.workspace === "replicate" ? "目标样片" : job.targetDeliverableId ? "待处理照片" : "原片"}</span>
      </div>
      {!result && job.referenceUrl && <div className="relative min-w-0 flex-1">
        <ThumbnailImg src={job.referenceUrl} alt={`${job.title} · 样片`} maxSide={420} className="h-full w-full object-contain" />
        <span className="absolute bottom-1 left-1 rounded bg-[#111113]/90 px-1 text-[10px] text-[#DCDCE0]">{job.workspace === "replicate" ? "人像参考" : "样片"}</span>
      </div>}
    </div>
  );
}

/** The same photo keeps its place as it moves from queued to failed or completed. */
export function GenerationBatchBoard({ jobs }: { jobs: GenerationJob[] }) {
  const { retryJob, removeJobs, setActiveDeliverableId, setCanvasViewMode, managedModels } = useKadaStore();
  const failed = jobs.filter((job) => job.status === "failed" && !job.requiresConfirmation);
  const uncertain = jobs.filter((job) => job.requiresConfirmation);
  const clearable = jobs.filter((job) => job.status === "failed");
  return (
    <section aria-label="本批照片生成状态" className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#131315]">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#262629] px-3 py-2 text-xs text-[#DCDCE0]">
        <span>照片生成 · 完成 {jobs.filter((job) => job.status === "completed").length}/{jobs.length}
          {failed.length > 0 && <span className="ml-2 text-[#E08084]">{failed.length} 张失败</span>}
          {uncertain.length > 0 && <span className="ml-2 text-[#E8C088]">{uncertain.length} 张结果待确认</span>}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {failed.length > 1 && <DccButton size="xs" onClick={() => void Promise.all(failed.map((job) => retryJob(job.id)))}
            icon={<RotateCcw className="size-3" />}>只重试失败的 {failed.length} 张</DccButton>}
          {clearable.length > 0 && <DccButton size="xs" variant="secondary" data-testid="clear-failed-jobs"
            title="清除失败和结果待确认的任务记录，不影响进行中和已完成任务"
            icon={<Trash2 className="size-3" />}
            onClick={() => {
              const removed = removeJobs(clearable.map((job) => job.id));
              if (removed > 0) toast.success(`已清除 ${removed} 条任务记录`);
            }}>清除失败/待确认 ({clearable.length})</DccButton>}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          {jobs.map((job) => {
            const modelLabel = formatModelDisplayName(job.modelId, managedModels);
            return <article key={job.id} data-job-id={job.id} data-job-status={job.status}
            aria-label={`${job.title} · ${job.requiresConfirmation ? "结果待确认" : STATUS_LABEL[job.status]}`}
            className={`flex min-w-0 flex-col overflow-hidden rounded border bg-[#18181B] ${job.status === "failed" ? "border-[#E08084]" : "border-[#343439]"}`}>
            <div className="aspect-[4/3] min-h-0"><JobPhotoPreview job={job} /></div>
            <div className="space-y-2 p-2">
              <p className="break-words text-xs text-[#E4E4E8]">{job.batchIndex !== undefined ? `${job.batchIndex + 1}. ` : ""}{job.title}</p>
              {job.sourceName && <p className="truncate text-[11px] text-[#A4A4AC]">{job.sourceName}</p>}
              <div role="status" className={`flex items-center gap-1 text-[11px] ${job.status === "failed" ? "text-[#E08084]" : "text-[#C89352]"}`}>
                {job.status === "processing" ? <Loader2 className="size-3 shrink-0 animate-spin" />
                  : job.status === "queued" ? <Clock className="size-3 shrink-0" />
                    : job.status === "completed" ? <Check className="size-3 shrink-0" /> : null}
                {job.requiresConfirmation ? "结果待确认" : job.status === "processing" ? job.progress || STATUS_LABEL[job.status] : STATUS_LABEL[job.status]}
              </div>
              {modelLabel && <p className="dcc-mono truncate text-[10px] text-[#8E8E96]" title={`实际使用模型：${modelLabel}`}>模型：{modelLabel}</p>}
              {job.status === "failed" && <>
                <p className="break-words text-[11px] text-[#E08084]">{job.error}</p>
                {job.requestId && <p className="break-all font-mono text-[10px] text-[#A4A4AC]">排障编号：{job.requestId}</p>}
                <div className="flex flex-wrap items-start gap-2">
                  <JobRetryAction jobId={job.id} />
                  <DccButton size="xs" variant="ghost" data-testid="clear-failed-job"
                    title="清除这条失败/待确认任务记录"
                    icon={<Trash2 className="size-3" />}
                    onClick={() => {
                      const removed = removeJobs([job.id]);
                      if (removed > 0) toast.success("已清除任务记录");
                    }}>清除</DccButton>
                </div>
              </>}
              {job.status === "completed" && job.deliverableId && <DccButton size="xs" onClick={() => {
                setActiveDeliverableId(job.deliverableId!); setCanvasViewMode("loupe");
              }}>查看成片</DccButton>}
            </div>
          </article>;
          })}
        </div>
      </div>
    </section>
  );
}

export function PhotoJobBadge({ rawId, sourceItemId }: { rawId?: string; sourceItemId?: string }) {
  const { jobs, retryJob, activeWorkspace, setCanvasViewMode, setStageSourceMode } = useKadaStore();
  const related = jobs.filter((job) => job.workspace === activeWorkspace &&
    (sourceItemId ? job.sourceItemId === sourceItemId : rawId && job.originRawId === rawId));
  const failed = related.filter((job) => job.status === "failed" && !job.requiresConfirmation);
  const uncertain = related.some((job) => job.requiresConfirmation);
  const active = related.some((job) => job.status === "queued" || job.status === "processing");
  if (!failed.length && !active && !uncertain) return null;
  return <button type="button" aria-label={uncertain ? "查看这张照片待确认的结果" : failed.length === 1 ? `重试 ${failed[0].sourceName || "照片"} 的失败任务` : failed.length > 1 ? `查看 ${failed[0].sourceName || "照片"} 的失败任务` : "查看这张照片的生成进度"}
    onClick={(event) => {
      event.stopPropagation();
      if (failed.length === 1 && !uncertain) void retryJob(failed[0].id);
      setCanvasViewMode("grid"); setStageSourceMode("deliverables");
    }} className={`absolute bottom-1 left-1 z-20 flex items-center gap-0.5 rounded bg-[#111113]/95 px-1 py-0.5 text-[10px] ${failed.length ? "text-[#F0A0A4]" : "text-[#E8C088]"}`}>
    {failed.length ? <RotateCcw className="size-2.5" /> : <Loader2 className="size-2.5 animate-spin" />}
    {uncertain ? "待确认" : failed.length === 1 ? "重试" : failed.length > 1 ? `失败 ${failed.length}` : "生成中"}
  </button>;
}

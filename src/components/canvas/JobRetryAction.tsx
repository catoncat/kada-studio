"use client";
import { RotateCcw } from "lucide-react";
import { useKadaStore } from "@/store/kada-store";
import { DccButton } from "@/components/ui/dcc-primitives";

export function JobRetryAction({ jobId }: { jobId: string }) {
  const { jobs, retryJob } = useKadaStore();
  const job = jobs.find((item) => item.id === jobId);
  if (!job || job.status !== "failed") return null;
  if (!job.requiresConfirmation) return <DccButton size="xs" variant="accent" icon={<RotateCcw className="size-3" />}
    onClick={() => void retryJob(jobId)}>重试这张</DccButton>;
  return <details className="space-y-2 text-xs text-[#E8C088]" onClick={(event) => event.stopPropagation()}>
    <summary className="cursor-pointer rounded py-1 focus-visible:outline focus-visible:outline-[#C89352]">核对后重新生成</summary>
    <p className="max-w-64 whitespace-normal text-[11px]">请先核对已有成片或网关记录。重新生成可能再次扣费。</p>
    <DccButton size="xs" onClick={() => void retryJob(jobId, true)}>仍要重新生成</DccButton>
  </details>;
}

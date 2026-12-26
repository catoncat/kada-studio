"use client";
import { useState } from "react";
import { RotateCcw, Search } from "lucide-react";
import { createTimeoutAbort } from "@/lib/abort-signal";
import { useKadaStore } from "@/store/kada-store";
import { DccButton } from "@/components/ui/dcc-primitives";

interface QueryResult { message: string; safeToRetry: boolean }

export function JobRetryAction({ jobId }: { jobId: string }) {
  const { jobs, retryJob } = useKadaStore();
  const [querying, setQuerying] = useState(false);
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const job = jobs.find((item) => item.id === jobId);
  if (!job || job.status !== "failed") return null;
  if (!job.requiresConfirmation) return <DccButton size="xs" variant="accent" icon={<RotateCcw className="size-3" />}
    onClick={() => void retryJob(jobId)}>重试这张</DccButton>;
  const queryRecord = async () => {
    setQuerying(true);
    setQueryResult(null);
    const queryTimeout = createTimeoutAbort(8_000);
    try {
      const response = await fetch("/api/inference/status", {
        method: "POST", headers: { "Content-Type": "application/json" },
        signal: queryTimeout.signal, body: JSON.stringify({ jobIds: [jobId] }),
      });
      if (!response.ok) throw new Error("query failed");
      const data = await response.json() as { jobs?: Record<string, { started: boolean; traceId: string; status: string; upstreamStatus?: number | null }> };
      const record = data.jobs?.[jobId];
      if (!record || !record.started) {
        setQueryResult({ message: "未查到已提交到网关的请求，没有扣费风险，可直接重新生成。", safeToRetry: true });
      } else if (record.status === "pending") {
        setQueryResult({ message: `网关仍在处理这次请求（排障编号 ${record.traceId}），请稍后再次查询。`, safeToRetry: false });
      } else if (record.status === "success") {
        setQueryResult({ message: `网关记录显示请求已成功（排障编号 ${record.traceId}），请先核对已有成片；如仍需重新生成可能再次扣费。`, safeToRetry: false });
      } else if (record.upstreamStatus && record.upstreamStatus >= 200 && record.upstreamStatus < 300) {
        setQueryResult({ message: `上游网关已接受这次请求（排障编号 ${record.traceId}），可能仍在生成并已扣费。请先到网关后台或已有成片核对；确认未出片且未扣费后再重新生成，以免重复扣费。`, safeToRetry: false });
      } else {
        setQueryResult({ message: `请求可能已到达网关但未收到确认（排障编号 ${record.traceId}）。请稍后再次查询，确认未出片且未扣费后再重新生成。`, safeToRetry: false });
      }
    } catch {
      setQueryResult({ message: "暂时无法查询网关记录，请稍后重试。", safeToRetry: false });
    } finally {
      queryTimeout.cleanup();
      setQuerying(false);
    }
  };
  return <div className="space-y-2 text-xs text-[#E8C088]" onClick={(event) => event.stopPropagation()}>
    <DccButton size="xs" loading={querying} icon={<Search className="size-3" />} onClick={() => void queryRecord()}>
      查询网关记录
    </DccButton>
    {queryResult && <p className="max-w-64 whitespace-normal text-[11px]">{queryResult.message}</p>}
    {queryResult?.safeToRetry && <DccButton size="xs" variant="accent" icon={<RotateCcw className="size-3" />}
      onClick={() => void retryJob(jobId, true)}>重新生成</DccButton>}
    <details className="space-y-2" onClick={(event) => event.stopPropagation()}>
      <summary className="cursor-pointer rounded py-1 focus-visible:outline focus-visible:outline-[#C89352]">核对后重新生成</summary>
      <p className="max-w-64 whitespace-normal text-[11px]">请先核对已有成片或网关记录。重新生成可能再次扣费。</p>
      <DccButton size="xs" onClick={() => void retryJob(jobId, true)}>仍要重新生成</DccButton>
    </details>
  </div>;
}

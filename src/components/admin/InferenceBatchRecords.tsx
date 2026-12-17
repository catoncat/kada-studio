import { readBatchTasks } from "@/lib/server/inference-records";
const labels: Record<string, string> = { queued: "排队中", processing: "处理中", completed: "已完成", failed: "失败", uncertain: "结果待确认" };
export function InferenceBatchRecords({ userId }: { userId: string }) {
  const tasks = readBatchTasks(userId);
  if (!tasks.length) return null;
  return <section className="mt-7 border-t border-[var(--kada-border-strong)] pt-5">
    <h2 className="text-sm font-medium">批量照片进度</h2>
    <p className="my-2 text-xs text-[var(--kada-text-secondary)]">按所选账号显示最近同步的任务，待处理照片优先，最多显示 100 张。进度由工作台同步，结果待确认的照片需要先核对记录。</p>
    <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm">
      <thead><tr>{["照片 / 任务", "批次", "进度", "失败原因"].map((label) => <th key={label} scope="col" className="p-2 text-xs font-medium">{label}</th>)}</tr></thead>
      <tbody>{tasks.map((task) => <tr key={`${task.userId}:${task.taskId}`} className="border-t border-[var(--kada-border-strong)] align-top">
        <td className="max-w-64 break-words p-2">{task.title}<span className="block text-xs text-[var(--kada-text-secondary)]">{task.sourceName}</span></td>
        <td className="max-w-40 break-all p-2 font-mono text-xs">{task.batchId}</td>
        <td className="whitespace-nowrap p-2">{labels[task.status] || "待确认"}</td>
        <td className="max-w-72 break-words p-2 text-xs">{task.error || "—"}</td>
      </tr>)}</tbody>
    </table></div>
  </section>;
}

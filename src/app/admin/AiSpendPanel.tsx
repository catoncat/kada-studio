import Link from "next/link";
import { readAiSpend } from "@/lib/server/model-usage";

const ranges = [
  { id: "today", label: "今日" },
  { id: "7d", label: "近 7 天" },
  { id: "month", label: "本月" },
  { id: "30d", label: "近 30 天" },
  { id: "all", label: "全部" },
];
const DAY = 86_400_000;
const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-5 sm:p-6";
const muted = "text-xs text-[var(--kada-text-secondary)]";
const count = (value: number) => value.toLocaleString("zh-CN");

/** 单次花费常常不到一分钱，小数位跟着金额走。 */
export function yuan(microCny: number) {
  const value = microCny / 1_000_000;
  return `¥${value.toFixed(value === 0 || value >= 0.1 ? 2 : value >= 0.01 ? 3 : 4)}`;
}

/** 按北京时间的自然日起算。 */
function startOf(range: string) {
  const today = Math.floor((Date.now() + 28_800_000) / DAY) * DAY - 28_800_000;
  if (range === "all") return 0;
  if (range === "today") return today;
  if (range === "month") return today - (new Date(today + 28_800_000).getUTCDate() - 1) * DAY;
  return today - (range === "7d" ? 6 : 29) * DAY;
}

function SpendTable({ headings, rows }: { headings: readonly string[]; rows: readonly (readonly string[])[] }) {
  if (rows.length === 0) return <p className="py-6 text-sm text-[var(--kada-text-secondary)]">这段时间没有记录。</p>;
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[620px] border-collapse text-left text-sm">
        <thead className={muted}>
          <tr>{headings.map((heading) => <th key={heading} scope="col" className="px-2.5 py-2 font-medium">{heading}</th>)}</tr>
        </thead>
        <tbody className="tabular-nums text-[var(--kada-text)]">
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-[var(--kada-border-strong)]">
              {row.map((value, j) => <td key={headings[j]} className="px-2.5 py-2.5">{value}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AiSpendPanel({ range: requested }: { range: string | string[] | undefined }) {
  const range = ranges.find((item) => item.id === requested)?.id ?? "month";
  const { services, apps } = readAiSpend(startOf(range));
  const total = services.reduce((sum, row) => sum + row.costMicroCny, 0);
  const images = apps.reduce((sum, row) => sum + row.images, 0);
  return (
    <div className="space-y-5">
      <nav aria-label="统计时间" className="flex flex-wrap gap-2">
        {ranges.map(({ id, label }) => (
          <Link key={id} prefetch={false} href={`/admin?tab=ai-spend&range=${id}`} aria-current={id === range ? "true" : undefined}
            className={`rounded-[2px] border px-3 py-1.5 text-sm ${id === range ? "border-[var(--kada-amber)] text-[var(--kada-amber)]" : "border-[var(--kada-border-strong)] text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"}`}>
            {label}
          </Link>
        ))}
      </nav>
      <section className={panel} aria-labelledby="ai-spend-apps">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="ai-spend-apps" className="font-semibold">图片应用</h2>
          <p className="text-lg font-semibold tabular-nums">{count(images)} 张 <span className={`ml-1 font-normal ${muted}`}>生图未设单价</span></p>
        </div>
        <SpendTable headings={["应用", "模型", "调用 / 失败", "出图"]}
          rows={apps.map((row) => [row.label, row.models.replaceAll(",", "、"), `${count(row.calls)} / ${count(row.failed)}`,
            row.kind === "agent" ? "—" : `${count(row.images)} 张`])} />
      </section>
      <section className={panel} aria-labelledby="ai-spend-services">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="ai-spend-services" className="font-semibold">自有服务</h2>
          <p className="text-lg font-semibold tabular-nums">{yuan(total)} <span className={`ml-1 font-normal ${muted}`}>按模型单价估算</span></p>
        </div>
        <SpendTable headings={["服务", "模型", "调用 / 失败", "输入 / 输出 Token", "花费", "占比"]}
          rows={services.map((row) => [row.label, row.models.replaceAll(",", "、"), `${count(row.calls)} / ${count(row.failed)}`,
            `${count(row.inputTokens)} / ${count(row.outputTokens)}`, yuan(row.costMicroCny),
            total > 0 ? `${Math.round((row.costMicroCny / total) * 100)}%` : "—"])} />
      </section>
    </div>
  );
}

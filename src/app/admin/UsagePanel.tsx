import Link from "next/link";
import { InferenceBatchRecords } from "@/components/admin/InferenceBatchRecords";
import { listAccounts } from "@/lib/server/accounts";
import { AI_FEATURES } from "@/lib/server/ai-usage";
import { db } from "@/lib/server/database";
import { readUsage, readUsageAccountSummary } from "@/lib/server/model-usage";
import { BILLING_OWNER_LABELS, type BillingOwner } from "@/types/billing";
import { yuan } from "./AiSpendPanel";

type Query = Record<string, string | string[] | undefined>;

const DAY_MS = 86_400_000;
const SH_OFFSET_MS = 28_800_000;
const USAGE_RANGES = [
  { id: "today", label: "今日" },
  { id: "yesterday", label: "昨日" },
  { id: "7d", label: "近 7 天" },
  { id: "month", label: "本月" },
  { id: "all", label: "全部" },
] as const;
type UsageRangeId = (typeof USAGE_RANGES)[number]["id"];
const VALID_USAGE_RANGES = new Set<string>(USAGE_RANGES.map((item) => item.id));

const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-5 sm:p-6";
const control = "mt-1 block h-9 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-2.5 text-sm text-[var(--kada-text)]";
const linkBtn = "rounded-[2px] border border-[var(--kada-border-strong)] px-3 py-2 text-sm text-[var(--kada-text)] hover:bg-[var(--kada-hover)]";

const dateTime = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "short",
  timeStyle: "medium",
  timeZone: "Asia/Shanghai",
});
const timeOnly = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "Asia/Shanghai",
});
const disambiguatedStatus = { pending: "待确认", success: "成功", failed: "失败" };

function parseDay(value: Query[string]) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const parsed = new Date(`${value}T00:00:00+08:00`);
  return Number.isFinite(+parsed) && new Date(+parsed + SH_OFFSET_MS).toISOString().slice(0, 10) === value ? value : "";
}

function shDayString(ms: number) {
  return new Date(ms + SH_OFFSET_MS).toISOString().slice(0, 10);
}

function resolveUsageWindow(query: Query, start: string, end: string, invalidRange: boolean) {
  let range: UsageRangeId | "" = "";
  let from = 0;
  let until = Number.MAX_SAFE_INTEGER;
  let displayStart = start;
  let displayEnd = end;

  if (start || end) {
    from = start ? Date.parse(`${start}T00:00:00+08:00`) : 0;
    until = end ? Date.parse(`${end}T00:00:00+08:00`) + DAY_MS : Number.MAX_SAFE_INTEGER;
    if (invalidRange) until = from;
  } else {
    range = typeof query.range === "string" && VALID_USAGE_RANGES.has(query.range)
      ? (query.range as UsageRangeId)
      : "today";
    const today = Math.floor((Date.now() + SH_OFFSET_MS) / DAY_MS) * DAY_MS - SH_OFFSET_MS;
    const tomorrow = today + DAY_MS;
    if (range === "today") {
      from = today;
      until = tomorrow;
    } else if (range === "yesterday") {
      from = today - DAY_MS;
      until = today;
    } else if (range === "7d") {
      from = today - 6 * DAY_MS;
      until = tomorrow;
    } else if (range === "month") {
      from = today - (new Date(today + SH_OFFSET_MS).getUTCDate() - 1) * DAY_MS;
      until = tomorrow;
    }
    if (range !== "all") {
      displayStart = shDayString(from);
      displayEnd = shDayString(until - DAY_MS);
    }
  }

  const singleDay = Boolean(displayStart && displayEnd && displayStart === displayEnd);
  const periodLabel = range === "all"
    ? "全部时间"
    : singleDay
      ? `${displayStart}（全天 UTC+8）`
      : `${displayStart || "最早"} 至 ${displayEnd || "至今"}（UTC+8）`;

  return { range, from, until, displayStart, displayEnd, singleDay, periodLabel };
}

function readUsageOwners(ids: number[]) {
  const map = new Map<number, BillingOwner>();
  if (ids.length === 0) return map;
  const placeholders = ids.map(() => "?").join(",");
  const rows = db()
    .prepare(`SELECT id, billing_owner AS billingOwner FROM usage WHERE id IN (${placeholders})`)
    .all(...ids) as unknown as { id: number; billingOwner: string | null }[];
  for (const row of rows) {
    map.set(row.id, row.billingOwner === "customer" ? "customer" : "provider");
  }
  return map;
}

function readContextSummary(contextJson: string | null): string {
  if (!contextJson) return "";
  try {
    const context = JSON.parse(contextJson) as { title?: unknown; sourceName?: unknown };
    return String(context.title || context.sourceName || "");
  } catch {
    return "";
  }
}

function buildUsageParams(options: {
  range: UsageRangeId | "";
  start: string;
  end: string;
  userId: string;
  before?: number | null;
}) {
  const params = new URLSearchParams({ tab: "usage" });
  if (options.start || options.end) {
    if (options.start) params.set("start", options.start);
    if (options.end) params.set("end", options.end);
  } else if (options.range) {
    params.set("range", options.range);
  }
  if (options.userId) params.set("user", options.userId);
  if (options.before) params.set("before", String(options.before));
  return params;
}

export function UsagePanel({ query }: { query: Query }) {
  const users = listAccounts(true);
  const selectedUser = typeof query.user === "string" ? users.find((user) => user.id === query.user) : undefined;
  const userId = selectedUser?.id ?? "";
  const start = parseDay(query.start);
  const end = parseDay(query.end);
  const before = Number(query.before);
  const invalidRange = Boolean(start && end && start > end);
  const { range, from, until, displayStart, displayEnd, singleDay, periodLabel } = resolveUsageWindow(
    query,
    start,
    end,
    invalidRange,
  );

  const { records, next, totals } = readUsage({
    userId,
    from,
    until,
    before: Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER,
  });
  const accountSummary = readUsageAccountSummary({ from, until });
  const usageOwners = readUsageOwners(records.map((record) => record.id));

  const firstParams = buildUsageParams({ range, start, end, userId });
  const nextParams = buildUsageParams({ range, start, end, userId, before: next });
  const allUsersParams = buildUsageParams({ range, start, end, userId: "" });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="统计时间" className="flex flex-wrap gap-2">
          {USAGE_RANGES.map(({ id, label }) => {
            const active = !start && !end && range === id;
            const hrefParams = buildUsageParams({ range: id, start: "", end: "", userId });
            return (
              <Link
                key={id}
                prefetch={false}
                href={`/admin?${hrefParams.toString()}`}
                aria-current={active ? "true" : undefined}
                className={`rounded-[2px] border px-3 py-1.5 text-sm ${
                  active
                    ? "border-[var(--kada-amber)] text-[var(--kada-amber)]"
                    : "border-[var(--kada-border-strong)] text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"
                }`}
              >
                {label}
              </Link>
            );
          })}
        </nav>
        <span className="text-xs text-[var(--kada-text-secondary)]">当前统计：{periodLabel}</span>
      </div>

      <section className={panel}>
        <form
          key={`${userId}:${displayStart}:${displayEnd}:${range}`}
          action="/admin"
          method="get"
          className="flex flex-wrap items-end gap-3"
        >
          <input type="hidden" name="tab" value="usage" />
          <label className="text-sm text-[var(--kada-text-secondary)]">账号
            <select name="user" defaultValue={userId} className={control}>
              <option value="">全部账号</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.username}
                  {user.deletedAt !== null ? "（已删除）" : user.role === "admin" ? "（管理员）" : !user.enabled ? "（已停用）" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-[var(--kada-text-secondary)]">开始日期
            <input type="date" name="start" defaultValue={displayStart} className={control} />
          </label>
          <label className="text-sm text-[var(--kada-text-secondary)]">结束日期
            <input type="date" name="end" defaultValue={displayEnd} className={control} />
          </label>
          <button className={linkBtn}>查询</button>
          <span className="pb-2 text-xs text-[var(--kada-text-secondary)]">UTC+8</span>
        </form>
        {invalidRange && <p role="alert" className="mt-3 text-sm text-rose-300">结束日期不能早于开始日期。</p>}

        <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="min-w-0 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3">
            <dt className="text-xs text-[var(--kada-text-secondary)]">请求数</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-[var(--kada-text)]">{totals.requests.toLocaleString("zh-CN")}</dd>
          </div>
          <div className="min-w-0 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3">
            <dt className="text-xs text-[var(--kada-text-secondary)]">成功 / 失败</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-[var(--kada-text)]">
              {totals.succeeded.toLocaleString("zh-CN")} / {totals.failed.toLocaleString("zh-CN")}
            </dd>
            {totals.pending > 0 && (
              <p className="mt-0.5 text-xs tabular-nums text-[var(--kada-text-secondary)]">
                待确认 {totals.pending.toLocaleString("zh-CN")}
              </p>
            )}
          </div>
          <div className="min-w-0 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3">
            <dt className="text-xs text-[var(--kada-text-secondary)]">已知 Token</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-[var(--kada-text)]">
              {totals.tokens !== null ? totals.tokens.toLocaleString("zh-CN") : "—"}
            </dd>
          </div>
          <div className="min-w-0 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3">
            <dt className="text-xs text-[var(--kada-text-secondary)]">返回图片</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-[var(--kada-text)]">{totals.images.toLocaleString("zh-CN")}</dd>
          </div>
        </dl>
      </section>

      <section className={panel} aria-labelledby="usage-by-account-heading">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="usage-by-account-heading" className="font-semibold">按账号汇总</h2>
            <p className="mt-1 text-xs tabular-nums text-[var(--kada-text-secondary)]">
              活跃 {accountSummary.activeCount} / 共 {accountSummary.rows.length} 人
              {" · "}未使用 {accountSummary.inactiveCount} 人
              {" · "}生图成功 {accountSummary.totalImageSucceeded.toLocaleString("zh-CN")} 张
              {" · "}失败 {accountSummary.totalImageFailed.toLocaleString("zh-CN")} 张
              {accountSummary.totalImagePending > 0 && ` · 待确认 ${accountSummary.totalImagePending.toLocaleString("zh-CN")} 张`}
            </p>
          </div>
          {selectedUser && (
            <Link prefetch={false} href={`/admin?${allUsersParams.toString()}`} className={linkBtn}>
              显示全部账号明细
            </Link>
          )}
        </div>
        {accountSummary.rows.length === 0 ? (
          <p className="py-4 text-sm text-[var(--kada-text-secondary)]">暂无成员账号。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead className="text-xs text-[var(--kada-text-secondary)]">
                <tr>
                  {[
                    { label: "账号" },
                    { label: "活跃状态" },
                    { label: "生图成功" },
                    { label: "生图失败" },
                    { label: "待确认" },
                    { label: "最近活跃 ↓", ariaSort: "descending" as const },
                    { label: "明细" },
                  ].map(({ label, ariaSort }) => (
                    <th key={label} scope="col" aria-sort={ariaSort} className="whitespace-nowrap px-2.5 py-2 font-medium">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums text-[var(--kada-text)]">
                {accountSummary.rows.map((row) => {
                  const imageTotal = row.imageSucceeded + row.imageFailed + row.imagePending;
                  const isActive = row.totalRequests > 0;
                  const isSelected = row.userId === userId;
                  const barPercent = accountSummary.maxImageTotal > 0 && imageTotal > 0
                    ? Math.max(4, Math.round((imageTotal / accountSummary.maxImageTotal) * 100))
                    : 0;
                  const rowDetailParams = buildUsageParams({
                    range,
                    start,
                    end,
                    userId: isSelected ? "" : row.userId,
                  });
                  return (
                    <tr
                      key={row.userId}
                      className={`border-t border-[var(--kada-border-strong)] ${
                        isSelected
                          ? "bg-[var(--kada-amber)]/10"
                          : !isActive
                            ? "text-[var(--kada-text-secondary)]"
                            : ""
                      }`}
                    >
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <span className="max-w-36 truncate" title={row.username}>{row.username}</span>
                          {row.role === "admin" && (
                            <span className="rounded-[2px] border border-[var(--kada-border-strong)] px-1 py-0.5 text-[11px] font-normal text-[var(--kada-text-secondary)]">管理员</span>
                          )}
                          {row.deleted ? (
                            <span className="rounded-[2px] border border-[var(--kada-border-strong)] px-1 py-0.5 text-[11px] font-normal text-[var(--kada-text-muted)]">已删除</span>
                          ) : !row.enabled ? (
                            <span className="rounded-[2px] border border-[var(--kada-border-strong)] px-1 py-0.5 text-[11px] font-normal text-[var(--kada-text-muted)]">已停用</span>
                          ) : null}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-xs">
                        {imageTotal > 0 ? (
                          <span className="rounded-[2px] border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">使用中</span>
                        ) : row.otherRequests > 0 ? (
                          <span className="rounded-[2px] border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-amber-300">仅辅助 ({row.otherRequests})</span>
                        ) : (
                          <span className="rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-1.5 py-0.5 text-[var(--kada-text-muted)]">未使用</span>
                        )}
                      </td>
                      <td className="min-w-[160px] whitespace-nowrap px-2.5 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <span className={row.imageSucceeded > 0 ? "min-w-[4.5rem] font-semibold text-emerald-300" : "min-w-[4.5rem] text-[var(--kada-text-muted)]"}>
                            {row.imageSucceeded.toLocaleString("zh-CN")} 张
                          </span>
                          {barPercent > 0 && (
                            <span className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-[var(--kada-recessed)] sm:inline-block" aria-hidden="true">
                              <span
                                className="block h-full rounded-full bg-[var(--kada-amber)]"
                                style={{ width: `${barPercent}%` }}
                              />
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <span className={row.imageFailed > 0 ? "font-medium text-rose-300" : "text-[var(--kada-text-muted)]"}>
                          {row.imageFailed > 0 ? `${row.imageFailed.toLocaleString("zh-CN")} 张` : "0"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <span className={row.imagePending > 0 ? "text-amber-300" : "text-[var(--kada-text-muted)]"}>
                          {row.imagePending > 0 ? `${row.imagePending.toLocaleString("zh-CN")} 张` : "—"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-xs text-[var(--kada-text-secondary)]">
                        {row.lastActiveAt !== null
                          ? (singleDay ? timeOnly.format(row.lastActiveAt) : dateTime.format(row.lastActiveAt))
                          : "—"}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-xs">
                        <Link
                          prefetch={false}
                          href={`/admin?${rowDetailParams.toString()}#usage-details`}
                          className={isSelected ? "text-[var(--kada-amber)] hover:underline" : "text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)] hover:underline"}
                        >
                          {isSelected ? "取消筛选" : "查看明细"}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="usage-details" className={panel} aria-labelledby="usage-details-heading">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="usage-details-heading" className="font-semibold">
            逐条请求明细{selectedUser ? ` · ${selectedUser.username}` : ""}
          </h2>
          <span className="text-xs text-[var(--kada-text-secondary)]">
            每页显示 50 条原始调用；上方汇总统计覆盖所选日期全量数据
          </span>
        </div>
        <p className="mb-3 text-xs text-[var(--kada-text-secondary)]">每轮调用分别登记，完成记录支持断网补传。未回报不计为失败；实际扣费以上游网关为准。</p>
        {totals.knownTokenRequests < totals.requests && (
          <p className="mb-3 text-xs text-[var(--kada-text-secondary)]">{totals.requests - totals.knownTokenRequests} 笔请求缺少 Token 数据，汇总仅包含已知用量。</p>
        )}
        {records.length === 0 ? (
          <p className="py-6 text-sm text-[var(--kada-text-secondary)]">当前条件下没有请求记录。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left text-sm">
              <thead className="text-xs text-[var(--kada-text-secondary)]">
                <tr>
                  {["时间 / 耗时", "账号", "模型", "计费归属", "状态", "输入 / 输出 / 总 Token", "花费", "图片", "上游请求 ID", "照片 / 排障"].map((heading) => (
                    <th key={heading} scope="col" className="whitespace-nowrap px-2.5 py-2 font-medium">{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-[var(--kada-text)]">
                {records.map((record) => {
                  const owner = usageOwners.get(record.id) ?? "provider";
                  const modelSubtitle = `${record.feature ? AI_FEATURES[record.feature] ?? record.feature : record.kind === "image" ? "生图" : "助手"} · ${record.modelId}`;
                  const contextSummary = readContextSummary(record.contextJson);
                  return (
                    <tr key={record.id} className="border-t border-[var(--kada-border-strong)] align-top">
                      <td className="whitespace-nowrap px-2.5 py-2.5 tabular-nums">
                        {dateTime.format(record.startedAt)}
                        <span className="block text-xs text-[var(--kada-text-secondary)]">
                          {record.durationMs !== null ? `${(record.durationMs / 1000).toFixed(1)} 秒` : "—"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <span className="block max-w-28 truncate" title={record.username}>{record.username}</span>
                      </td>
                      <td className="px-2.5 py-2.5">
                        <span className="block max-w-[200px] truncate" title={record.modelName}>{record.modelName}</span>
                        <span className="block max-w-[200px] truncate text-xs text-[var(--kada-text-secondary)]" title={modelSubtitle}>{modelSubtitle}</span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-xs">
                        <span className={owner === "provider" ? "text-amber-300" : "text-[var(--kada-text-secondary)]"}>{BILLING_OWNER_LABELS[owner]}</span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <span className={record.status === "failed" ? "text-rose-300" : record.status === "success" ? "text-emerald-300" : "text-amber-300"}>
                          {record.overdue ? "结果待补报" : disambiguatedStatus[record.status]}
                        </span>
                        {record.upstreamStatus !== null && (
                          <span className="block text-xs text-[var(--kada-text-secondary)]">HTTP {record.upstreamStatus}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 tabular-nums">
                        {[record.inputTokens, record.outputTokens, record.totalTokens].map((value) => value ?? "—").join(" / ")}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 tabular-nums">
                        {record.costMicroCny === null ? "—" : yuan(record.costMicroCny)}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 tabular-nums">{record.imageCount ?? "—"}</td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-xs text-[var(--kada-text-secondary)]">
                        <span className="block max-w-[130px] truncate" title={record.upstreamRequestId || undefined}>
                          {record.upstreamRequestId || "—"}
                        </span>
                      </td>
                      <td className="px-2.5 py-2.5 text-xs">
                        <details className="max-w-60">
                          <summary className="cursor-pointer whitespace-nowrap">
                            {record.traceId ? record.attemptNo ? `第 ${record.attemptNo} 次调用` : "准备阶段" : record.feature ? "单次调用" : "历史记录"}
                          </summary>
                          {record.traceId && <p className="mt-2 break-all font-mono">{record.traceId}</p>}
                          {record.upstreamRequestId && <p className="mt-1 break-all font-mono text-[var(--kada-text-secondary)]">{record.upstreamRequestId}</p>}
                          {record.endpoint && <p className="break-all">{record.endpoint}</p>}
                          {contextSummary && <p className="break-words">{contextSummary}</p>}
                          {record.error && <p className="mt-1 break-words text-rose-300">{record.error}</p>}
                        </details>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <InferenceBatchRecords userId={userId} />
        {(next || query.before) && (
          <nav aria-label="请求记录分页" className="mt-5 flex gap-2">
            {query.before && <Link prefetch={false} href={`/admin?${firstParams.toString()}#usage-details`} className={linkBtn}>返回第一页</Link>}
            {next && <Link prefetch={false} href={`/admin?${nextParams.toString()}#usage-details`} className={linkBtn}>下一页</Link>}
          </nav>
        )}
      </section>
    </div>
  );
}

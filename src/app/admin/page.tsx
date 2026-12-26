import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, BarChart3, Bot, Coins, Layers, LayoutGrid, ReceiptText, Users } from "lucide-react";
import { AccountControls } from "@/components/shell/AccountControls";
import { getAppEdition, isShiguangEdition } from "@/lib/edition";
import { listAccounts, requireAccount } from "@/lib/server/accounts";
import { readBillingSummary } from "@/lib/server/billing";
import { db } from "@/lib/server/database";
import { listGatewayConnections } from "@/lib/server/models";
import { getManagedServiceConfigs } from "@/lib/server/service-configs";
import { InferenceBatchRecords } from "@/components/admin/InferenceBatchRecords";
import { AI_FEATURES } from "@/lib/server/ai-usage";
import { readUsage } from "@/lib/server/model-usage";
import { AiSpendPanel, yuan } from "./AiSpendPanel";
import { BillingPanel } from "./BillingPanel";
import { getReleaseCostsSummary } from "@/lib/server/release-notes";
import { getShipboxClientConfig } from "@/lib/server/shipbox";
import {
  MAX_SHARED_LAYOUT_TEMPLATES,
  listSharedLayoutTemplates,
} from "@/lib/server/layout-templates";
import {
  BILLING_OWNER_LABELS,
  type BillingOwner,
  type ServiceCategory,
} from "@/types/billing";
import { AdminPasswordForm, UserEditor } from "./AdminForms";
import { AdminFeedbackButton } from "./AdminShipboxShell";
import { DevCostPanel } from "./DevCostPanel";
import { GatewayManager } from "./GatewayManager";
import { LayoutTemplateManager } from "./LayoutTemplateManager";
import { ServiceConfigPanel } from "./ServiceConfigPanel";

type Query = Record<string, string | string[] | undefined>;
const KADA_TABS = [
  { id: "models", label: "模型接入", icon: Layers },
  { id: "layouts", label: "特色版模板", icon: LayoutGrid },
  { id: "users", label: "用户管理", icon: Users },
  { id: "billing", label: "计费对账", icon: ReceiptText },
  { id: "usage", label: "请求用量", icon: BarChart3 },
  { id: "ai-spend", label: "AI 消耗", icon: Bot },
  { id: "dev-cost", label: "开发投入", icon: Coins },
];
const SHIGUANG_TABS = [
  { id: "models", label: "接口与模型", icon: Layers },
  { id: "users", label: "账号管理", icon: Users },
  { id: "billing", label: "计费对账", icon: ReceiptText },
  { id: "usage", label: "调用明细", icon: BarChart3 },
];
const DAY_MS = 86_400_000;
const SH_OFFSET_MS = 28_800_000;
const VALID_BILLING_OWNERS = new Set<BillingOwner>(["provider", "customer"]);
const VALID_CATEGORIES = new Set<ServiceCategory>(["image", "jev", "multimodal", "agent"]);
const VALID_BILLING_RANGES = new Set(["today", "7d", "month", "last-month", "30d", "all"]);
const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-5 sm:p-6";
const control = "mt-1 block h-9 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-2.5 text-sm text-[var(--kada-text)]";
const link = "rounded-[2px] border border-[var(--kada-border-strong)] px-3 py-2 text-sm text-[var(--kada-text)] hover:bg-[var(--kada-hover)]";
const dateTime = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "short", timeStyle: "medium", timeZone: "Asia/Shanghai",
});
const disambiguatedStatus = { pending: "待确认", success: "成功", failed: "失败" };

function UserPanel({ adminUsername }: { adminUsername: string }) {
  const users = listAccounts();
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start">
      <section className={panel}>
        <h2 className="mb-5 font-semibold">普通用户</h2>
        {users.length === 0 && <p className="text-sm text-[var(--kada-text-secondary)]">暂无普通用户。</p>}
        <div className="space-y-2">
          {users.map((user) => (
            <details key={user.id} className="rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)]">
              <summary className="cursor-pointer rounded-[2px] px-3.5 py-3 hover:bg-[var(--kada-hover)]">
                <span className="ml-1 text-sm font-medium text-[var(--kada-text)]">{user.username}</span>
                <span className={`ml-2 text-xs ${user.enabled ? "text-emerald-300" : "text-[var(--kada-text-muted)]"}`}>{user.enabled ? "可登录" : "已停用"}</span>
              </summary>
              <div className="border-t border-[var(--kada-border-strong)] p-4"><UserEditor user={user} /></div>
            </details>
          ))}
        </div>
      </section>
      <div className="space-y-5">
        <section className={panel}>
          <h2 className="mb-5 font-semibold">添加用户</h2>
          <UserEditor />
        </section>
        <section className={panel}>
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="font-semibold">修改管理员密码</h2>
            <span className="text-xs text-[var(--kada-text-secondary)]">当前账号：{adminUsername}</span>
          </div>
          <AdminPasswordForm />
        </section>
      </div>
    </div>
  );
}

function day(value: Query[string]) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const parsed = new Date(`${value}T00:00:00+08:00`);
  return Number.isFinite(+parsed) && new Date(+parsed + 28_800_000).toISOString().slice(0, 10) === value ? value : "";
}

function shDayString(ms: number) {
  return new Date(ms + SH_OFFSET_MS).toISOString().slice(0, 10);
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

function resolveBillingWindow(query: Query, start: string, end: string, invalidRange: boolean) {
  let range = "";
  let from = 0;
  let until = Number.MAX_SAFE_INTEGER;
  let exportStart = start;
  let exportEnd = end;

  if (start || end) {
    from = start ? Date.parse(`${start}T00:00:00+08:00`) : 0;
    until = end ? Date.parse(`${end}T00:00:00+08:00`) + DAY_MS : Number.MAX_SAFE_INTEGER;
    if (invalidRange) until = from;
  } else {
    range = typeof query.range === "string" && VALID_BILLING_RANGES.has(query.range) ? query.range : "month";
    const today = Math.floor((Date.now() + SH_OFFSET_MS) / DAY_MS) * DAY_MS - SH_OFFSET_MS;
    const tomorrow = today + DAY_MS;
    if (range === "today") {
      from = today;
      until = tomorrow;
    } else if (range === "7d") {
      from = today - 6 * DAY_MS;
      until = tomorrow;
    } else if (range === "30d") {
      from = today - 29 * DAY_MS;
      until = tomorrow;
    } else if (range === "month") {
      from = today - (new Date(today + SH_OFFSET_MS).getUTCDate() - 1) * DAY_MS;
      until = tomorrow;
    } else if (range === "last-month") {
      const shNow = new Date(today + SH_OFFSET_MS);
      const thisMonthFirst = Date.UTC(shNow.getUTCFullYear(), shNow.getUTCMonth(), 1) - SH_OFFSET_MS;
      const lastMonthFirst = Date.UTC(shNow.getUTCFullYear(), shNow.getUTCMonth() - 1, 1) - SH_OFFSET_MS;
      from = lastMonthFirst;
      until = thisMonthFirst;
    }
    if (range !== "all") {
      exportStart = shDayString(from);
      exportEnd = shDayString(until - DAY_MS);
    }
  }
  return { range, from, until, exportStart, exportEnd };
}

function BillingTab({ query }: { query: Query }) {
  const users = listAccounts(true);
  const userId = typeof query.user === "string" && users.some((user) => user.id === query.user) ? query.user : "";
  const billingOwner = typeof query.billingOwner === "string" && VALID_BILLING_OWNERS.has(query.billingOwner as BillingOwner)
    ? (query.billingOwner as BillingOwner)
    : "";
  const serviceCategory = typeof query.serviceCategory === "string" && VALID_CATEGORIES.has(query.serviceCategory as ServiceCategory)
    ? (query.serviceCategory as ServiceCategory)
    : "";
  const start = day(query.start);
  const end = day(query.end);
  const invalidRange = Boolean(start && end && start > end);
  const { range, from, until, exportStart, exportEnd } = resolveBillingWindow(query, start, end, invalidRange);

  const summary = readBillingSummary({ from, until, userId: userId || undefined, billingOwner, serviceCategory });
  return (
    <BillingPanel
      summary={summary}
      users={users}
      filters={{ range, start, end, exportStart, exportEnd, userId, billingOwner, serviceCategory, invalidRange }}
    />
  );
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

function UsagePanel({ query }: { query: Query }) {
  const users = listAccounts(true);
  const userId = typeof query.user === "string" && users.some((user) => user.id === query.user) ? query.user : "";
  const start = day(query.start);
  const end = day(query.end);
  const before = Number(query.before);
  const invalidRange = Boolean(start && end && start > end);
  const { records, next, totals } = readUsage({
    userId,
    from: start ? Date.parse(`${start}T00:00:00+08:00`) : 0,
    until: end ? Date.parse(`${end}T00:00:00+08:00`) + DAY_MS : Number.MAX_SAFE_INTEGER,
    before: Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER,
  });
  const usageOwners = readUsageOwners(records.map((record) => record.id));
  const first = new URLSearchParams({ tab: "usage" });
  if (userId) first.set("user", userId);
  if (start) first.set("start", start);
  if (end) first.set("end", end);
  const nextQuery = new URLSearchParams(first);
  if (next) nextQuery.set("before", String(next));

  return (
    <section className={panel}>
      <form action="/admin" method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value="usage" />
        <label className="text-sm text-[var(--kada-text-secondary)]">账号
          <select name="user" defaultValue={userId} className={control}>
            <option value="">全部账号</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.username}{user.deletedAt !== null ? "（已删除）" : user.role === "admin" ? "（管理员）" : !user.enabled ? "（已停用）" : ""}</option>)}
          </select>
        </label>
        <label className="text-sm text-[var(--kada-text-secondary)]">开始日期
          <input type="date" name="start" defaultValue={start} className={control} />
        </label>
        <label className="text-sm text-[var(--kada-text-secondary)]">结束日期
          <input type="date" name="end" defaultValue={end} className={control} />
        </label>
        <button className={link}>查询</button>
        <span className="pb-2 text-xs text-[var(--kada-text-secondary)]">UTC+8</span>
      </form>
      {invalidRange && <p role="alert" className="mt-3 text-sm text-rose-300">结束日期不能早于开始日期。</p>}
      <dl className="my-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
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
          <dd className="mt-1 text-lg font-semibold tabular-nums text-[var(--kada-text)]">{totals.tokens !== null ? totals.tokens.toLocaleString("zh-CN") : "—"}</dd>
        </div>
        <div className="min-w-0 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3">
          <dt className="text-xs text-[var(--kada-text-secondary)]">返回图片</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums text-[var(--kada-text)]">{totals.images.toLocaleString("zh-CN")}</dd>
        </div>
      </dl>
      <p className="mb-3 text-xs text-[var(--kada-text-secondary)]">每轮调用分别登记，完成记录支持断网补传。未回报不计为失败；实际扣费以上游网关为准。</p>
      {totals.knownTokenRequests < totals.requests && (
        <p className="mb-3 text-xs text-[var(--kada-text-secondary)]">{totals.requests - totals.knownTokenRequests} 笔请求缺少 Token 数据，汇总仅包含已知用量。</p>
      )}
      {records.length === 0 ? <p className="py-6 text-sm text-[var(--kada-text-secondary)]">当前条件下没有请求记录。</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1060px] border-collapse text-left text-sm">
            <thead className="text-xs text-[var(--kada-text-secondary)]">
              <tr>{["时间 / 耗时", "账号", "模型", "计费归属", "状态", "输入 / 输出 / 总 Token", "花费", "图片", "上游请求 ID", "照片 / 排障"].map((heading) => <th key={heading} scope="col" className="whitespace-nowrap px-2.5 py-2 font-medium">{heading}</th>)}</tr>
            </thead>
            <tbody className="text-[var(--kada-text)]">
              {records.map((record) => {
                const owner = usageOwners.get(record.id) ?? "provider";
                const modelSubtitle = `${record.feature ? AI_FEATURES[record.feature] ?? record.feature : record.kind === "image" ? "生图" : "助手"} · ${record.modelId}`;
                const contextSummary = readContextSummary(record.contextJson);
                return (
                <tr key={record.id} className="border-t border-[var(--kada-border-strong)] align-top">
                  <td className="whitespace-nowrap px-2.5 py-3 tabular-nums">{dateTime.format(record.startedAt)}
                    <span className="block text-xs text-[var(--kada-text-secondary)]">{record.durationMs !== null ? `${(record.durationMs / 1000).toFixed(1)} 秒` : "—"}</span>
                  </td>
                  <td className="max-w-32 truncate whitespace-nowrap px-2.5 py-3" title={record.username}>{record.username}</td>
                  <td className="min-w-[160px] max-w-[220px] px-2.5 py-3">
                    <span className="block truncate" title={record.modelName}>{record.modelName}</span>
                    <span className="block truncate text-xs text-[var(--kada-text-secondary)]" title={modelSubtitle}>{modelSubtitle}</span>
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-3 text-xs">
                    <span className={owner === "provider" ? "text-amber-300" : "text-[var(--kada-text-secondary)]"}>{BILLING_OWNER_LABELS[owner]}</span>
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-3">
                    <span className={record.status === "failed" ? "text-rose-300" : record.status === "success" ? "text-emerald-300" : "text-amber-300"}>{record.overdue ? "结果待补报" : disambiguatedStatus[record.status]}</span>
                    {record.upstreamStatus !== null && <span className="block text-xs text-[var(--kada-text-secondary)]">HTTP {record.upstreamStatus}</span>}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-3 tabular-nums">{[record.inputTokens, record.outputTokens, record.totalTokens].map((value) => value ?? "—").join(" / ")}</td>
                  <td className="whitespace-nowrap px-2.5 py-3 tabular-nums">{record.costMicroCny === null ? "—" : yuan(record.costMicroCny)}</td>
                  <td className="whitespace-nowrap px-2.5 py-3 tabular-nums">{record.imageCount ?? "—"}</td>
                  <td className="max-w-[140px] truncate whitespace-nowrap px-2.5 py-3 font-mono text-xs text-[var(--kada-text-secondary)]" title={record.upstreamRequestId || undefined}>{record.upstreamRequestId || "—"}</td>
                  <td className="min-w-[120px] max-w-64 px-2.5 py-3 text-xs">
                    <details><summary className="cursor-pointer whitespace-nowrap">{record.traceId ? record.attemptNo ? `第 ${record.attemptNo} 次调用` : "准备阶段" : record.feature ? "单次调用" : "历史记录"}</summary>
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
      {(next || query.before) && <nav aria-label="请求记录分页" className="mt-5 flex gap-2">
        {query.before && <Link prefetch={false} href={`/admin?${first}`} className={link}>返回第一页</Link>}
        {next && <Link prefetch={false} href={`/admin?${nextQuery}`} className={link}>下一页</Link>}
      </nav>}
    </section>
  );
}

async function AdminContent({ searchParams }: { searchParams: Promise<Query> }) {
  const account = await requireAccount();
  if (account.role !== "admin") redirect("/");
  const edition = getAppEdition();
  const shiguang = isShiguangEdition();
  const tabs = shiguang ? SHIGUANG_TABS : KADA_TABS;
  const query = await searchParams;
  const active = tabs.find((tab) => tab.id === query.tab)?.id ?? "models";
  const shipboxConfig = getShipboxClientConfig(account);

  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-9">
      <div className="mx-auto max-w-5xl">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="mb-1 text-xs font-medium text-[var(--kada-amber)] tracking-[0.12em]">{shiguang ? "时光对望" : "KADA STUDIO"}</p>
          <h1 className="text-2xl font-semibold">管理后台</h1>
        </div>
        <div className="flex items-center gap-2">
          <AdminFeedbackButton account={account} config={shipboxConfig} activeTab={active} />
          <Link prefetch={false} href="/" className={`inline-flex items-center gap-2 ${link}`}><ArrowLeft className="size-4" />工作台</Link>
          <AccountControls username={account.username} />
        </div>
      </header>
      <nav className="mb-5 flex flex-wrap gap-1 border-b border-[var(--kada-border-strong)]" aria-label="管理后台">
        {tabs.map(({ id, label, icon: Icon }) => (
          <Link key={id} prefetch={false} href={`/admin?tab=${id}`} aria-current={id === active ? "page" : undefined}
            className={`inline-flex items-center gap-2 border-b-2 px-3 py-3 text-sm sm:px-4 ${id === active ? "border-[var(--kada-amber)] text-[var(--kada-amber)]" : "border-transparent text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"}`}>
            <Icon className="size-4" />{label}
          </Link>
        ))}
      </nav>
      {active === "models" && (
        <div className="space-y-6">
          <GatewayManager connections={listGatewayConnections()} edition={edition} />
          <ServiceConfigPanel initialConfigs={getManagedServiceConfigs()} />
        </div>
      )}
      {!shiguang && active === "layouts" && (() => {
        const { items, totalBytes } = listSharedLayoutTemplates();
        return (
          <LayoutTemplateManager
            initialItems={items}
            initialTotalBytes={totalBytes}
            maxCount={MAX_SHARED_LAYOUT_TEMPLATES}
          />
        );
      })()}
      {active === "users" && <UserPanel adminUsername={account.username} />}
      {active === "billing" && <BillingTab query={query} />}
      {active === "usage" && <UsagePanel query={query} />}
      {!shiguang && active === "ai-spend" && <AiSpendPanel range={query.range} />}
      {!shiguang && active === "dev-cost" && <DevCostPanel summary={getReleaseCostsSummary()} />}
      </div>
    </main>
  );
}

export default function AdminPage({ searchParams }: { searchParams: Promise<Query> }) {
  return (
    <Suspense fallback={<p className="px-6 py-8 text-sm text-[var(--kada-text-secondary)]">正在加载管理后台…</p>}>
      <AdminContent searchParams={searchParams} />
    </Suspense>
  );
}

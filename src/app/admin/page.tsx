import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, BarChart3, Bot, Coins, Layers, LayoutGrid, ReceiptText, Users } from "lucide-react";
import { AccountControls } from "@/components/shell/AccountControls";
import { getAppEdition, isShiguangEdition } from "@/lib/edition";
import { listAccounts, requireAccount } from "@/lib/server/accounts";
import { readBillingSummary } from "@/lib/server/billing";
import { listGateways } from "@/lib/server/gateways";
import { listManagedModels } from "@/lib/server/models";
import { getManagedServiceConfigs } from "@/lib/server/service-configs";
import { AiSpendPanel } from "./AiSpendPanel";
import { BillingPanel } from "./BillingPanel";
import { UsagePanel } from "./UsagePanel";
import { getReleaseCostsSummary } from "@/lib/server/release-notes";
import { getShipboxClientConfig } from "@/lib/server/shipbox";
import {
  MAX_SHARED_LAYOUT_TEMPLATES,
  listSharedLayoutTemplates,
} from "@/lib/server/layout-templates";
import {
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
const MODEL_SECTIONS = [
  { id: "image", label: "生图模型", purpose: "工作台出图（时光成片、排版、改图等）" },
  { id: "agent", label: "视觉助手", purpose: "提示词助手：读图、改写提示词、对话辅助；同时只启用一个" },
  { id: "multimodal", label: "多模态接口", purpose: "智能选墙、文案推荐、排版规划；支持主备模型" },
  { id: "jev", label: "JEV 识别", purpose: "照片读图、视线检查、抠图质检、场景判别；不是出图" },
] as const;
const DAY_MS = 86_400_000;
const SH_OFFSET_MS = 28_800_000;
const VALID_BILLING_OWNERS = new Set<BillingOwner>(["provider", "customer"]);
const VALID_CATEGORIES = new Set<ServiceCategory>(["image", "jev", "multimodal", "agent"]);
const VALID_BILLING_RANGES = new Set(["today", "7d", "month", "last-month", "30d", "all"]);
const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-5 sm:p-6";
const link = "rounded-[2px] border border-[var(--kada-border-strong)] px-3 py-2 text-sm text-[var(--kada-text)] hover:bg-[var(--kada-hover)]";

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
      {active === "models" && (() => {
        const sections = shiguang ? MODEL_SECTIONS.filter((item) => item.id !== "agent") : MODEL_SECTIONS;
        const section = sections.find((item) => item.id === query.section)?.id ?? "image";
        const current = sections.find((item) => item.id === section)!;
        return (
          <div className="space-y-5">
            <div>
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="模型接入分类">
                {sections.map((item) => (
                  <Link key={item.id} prefetch={false} href={`/admin?tab=models&section=${item.id}`}
                    role="tab" aria-selected={item.id === section}
                    className={`rounded-[2px] border px-3 py-1.5 text-xs ${item.id === section
                      ? "border-[var(--kada-amber)] text-[var(--kada-amber)]"
                      : "border-[var(--kada-border)] text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"}`}>
                    {item.label}
                  </Link>
                ))}
              </div>
              {(section === "multimodal" || section === "jev") && (
                <p className="mt-2 text-xs text-[var(--kada-text-secondary)]">用途：{current.purpose}</p>
              )}
            </div>
            {(section === "image" || section === "agent") && (
              <GatewayManager models={listManagedModels()} gateways={listGateways()} kind={section} edition={edition} />
            )}
            {(section === "multimodal" || section === "jev") && (
              <ServiceConfigPanel initialConfigs={getManagedServiceConfigs()} section={section} />
            )}
          </div>
        );
      })()}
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

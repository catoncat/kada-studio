"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Download, RefreshCw } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedAccount } from "@/lib/server/accounts";
import {
  BILLING_OWNER_LABELS,
  SERVICE_CATEGORY_LABELS,
  type BillingOwner,
  type BillingSummary,
  type ServiceCategory,
} from "@/types/billing";

export interface BillingPanelFilters {
  range: string;
  start: string;
  end: string;
  exportStart: string;
  exportEnd: string;
  userId: string;
  billingOwner: BillingOwner | "";
  serviceCategory: ServiceCategory | "";
  invalidRange?: boolean;
}

const RANGES = [
  { id: "today", label: "今日" },
  { id: "7d", label: "近 7 天" },
  { id: "month", label: "本月" },
  { id: "last-month", label: "上月" },
  { id: "30d", label: "近 30 天" },
  { id: "all", label: "全部" },
] as const;

const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4 sm:p-5";
const control = "mt-1 block h-9 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-2.5 text-sm text-[var(--kada-text)]";
const linkBtn = "inline-flex items-center gap-1.5 rounded-[2px] border border-[var(--kada-border-strong)] px-3 py-2 text-sm text-[var(--kada-text)] hover:bg-[var(--kada-hover)]";

function formatYuan(microCny: number): string {
  const value = microCny / 1_000_000;
  const abs = Math.abs(value);
  return `¥${value.toFixed(abs === 0 || abs >= 0.1 ? 2 : abs >= 0.01 ? 3 : 4)}`;
}

function formatCount(value: number): string {
  return value.toLocaleString("zh-CN");
}

function buildRangeHref(rangeId: string, filters: BillingPanelFilters): string {
  const params = new URLSearchParams({ tab: "billing", range: rangeId });
  if (filters.userId) params.set("user", filters.userId);
  if (filters.billingOwner) params.set("billingOwner", filters.billingOwner);
  if (filters.serviceCategory) params.set("serviceCategory", filters.serviceCategory);
  return `/admin?${params.toString()}`;
}

function buildExportHref(filters: BillingPanelFilters): string {
  const params = new URLSearchParams();
  if (filters.exportStart) params.set("start", filters.exportStart);
  if (filters.exportEnd) params.set("end", filters.exportEnd);
  if (filters.userId) params.set("user", filters.userId);
  if (filters.billingOwner) params.set("billingOwner", filters.billingOwner);
  if (filters.serviceCategory) params.set("serviceCategory", filters.serviceCategory);
  const qs = params.toString();
  return `/api/admin/billing/export${qs ? `?${qs}` : ""}`;
}

export function BillingPanel({
  summary,
  users,
  filters,
}: {
  summary: BillingSummary;
  users: ManagedAccount[];
  filters: BillingPanelFilters;
}) {
  const router = useRouter();
  const [backfilling, setBackfilling] = useState(false);
  const [backfillMsg, setBackfillMsg] = useState<{ text: string; error: boolean }>();

  async function handleBackfill() {
    setBackfilling(true);
    setBackfillMsg(undefined);
    try {
      const response = await sessionFetch("/api/admin/billing/backfill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const res = (await response.json().catch(() => null)) as { updated?: number; error?: string } | null;
      if (!response.ok) throw new Error(res?.error || `请求失败（HTTP ${response.status}）`);
      const updated = res?.updated ?? 0;
      setBackfillMsg({
        text: updated > 0 ? `已按当前单价补算 ${updated} 条记录` : "没有可补算的记录，请先确认对应模型或接口已设单价",
        error: false,
      });
      router.refresh();
    } catch (error) {
      setBackfillMsg({ text: error instanceof Error ? error.message : "补算失败", error: true });
    } finally {
      setBackfilling(false);
    }
  }

  const { totals } = summary;
  const exportHref = buildExportHref(filters);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="统计时间" className="flex flex-wrap gap-2">
          {RANGES.map(({ id, label }) => {
            const active = !filters.start && !filters.end && filters.range === id;
            return (
              <Link
                key={id}
                prefetch={false}
                href={buildRangeHref(id, filters)}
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
        <a href={exportHref} className={linkBtn}>
          <Download className="size-4" />
          导出 CSV 对账单
        </a>
      </div>

      <section className={panel}>
        <form action="/admin" method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="tab" value="billing" />
          <label className="text-xs text-[var(--kada-text-secondary)]">开始日期
            <input type="date" name="start" defaultValue={filters.start || filters.exportStart} className={control} />
          </label>
          <label className="text-xs text-[var(--kada-text-secondary)]">结束日期
            <input type="date" name="end" defaultValue={filters.end || filters.exportEnd} className={control} />
          </label>
          <label className="text-xs text-[var(--kada-text-secondary)]">账号
            <select name="user" defaultValue={filters.userId} className={control}>
              <option value="">全部账号</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.username}
                  {user.deletedAt !== null ? "（已删除）" : user.role === "admin" ? "（管理员）" : !user.enabled ? "（已停用）" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-[var(--kada-text-secondary)]">计费归属
            <select name="billingOwner" defaultValue={filters.billingOwner} className={control}>
              <option value="">全部归属</option>
              <option value="provider">{BILLING_OWNER_LABELS.provider}</option>
              <option value="customer">{BILLING_OWNER_LABELS.customer}</option>
            </select>
          </label>
          <label className="text-xs text-[var(--kada-text-secondary)]">接口类别
            <select name="serviceCategory" defaultValue={filters.serviceCategory} className={control}>
              <option value="">全部类别</option>
              {(Object.keys(SERVICE_CATEGORY_LABELS) as ServiceCategory[]).map((cat) => (
                <option key={cat} value={cat}>{SERVICE_CATEGORY_LABELS[cat]}</option>
              ))}
            </select>
          </label>
          <button type="submit" className={linkBtn}>筛选</button>
          <span className="pb-2 text-xs text-[var(--kada-text-secondary)]">UTC+8</span>
        </form>
        {filters.invalidRange && (
          <p role="alert" className="mt-3 text-sm text-rose-300">结束日期不能早于开始日期。</p>
        )}
      </section>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4">
          <dt className="text-xs text-[var(--kada-text-secondary)]">总费用</dt>
          <dd className="mt-1.5 text-xl font-semibold tabular-nums text-[var(--kada-text)]">
            {formatYuan(totals.totalCostMicroCny)}
          </dd>
          <dd className="mt-1 text-[11px] tabular-nums text-[var(--kada-text-muted)]">
            已知 Token {formatCount(totals.totalTokens)}
          </dd>
        </div>
        <div className="rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4">
          <dt className="text-xs text-[var(--kada-text-secondary)]">我方接口费用</dt>
          <dd className="mt-1.5 text-xl font-semibold tabular-nums text-[var(--kada-amber)]">
            {formatYuan(totals.providerCostMicroCny)}
          </dd>
          <dd className="mt-1 text-[11px] text-[var(--kada-text-muted)]">计入我方结算成本</dd>
        </div>
        <div className="rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4">
          <dt className="text-xs text-[var(--kada-text-secondary)]">客户自备费用</dt>
          <dd className="mt-1.5 text-xl font-semibold tabular-nums text-[var(--kada-text)]">
            {formatYuan(totals.customerCostMicroCny)}
          </dd>
          <dd className="mt-1 text-[11px] text-[var(--kada-text-muted)]">客户自有 Key 估算</dd>
        </div>
        <div className="rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4">
          <dt className="text-xs text-[var(--kada-text-secondary)]">成功出图 / AI 调用</dt>
          <dd className="mt-1.5 text-xl font-semibold tabular-nums text-[var(--kada-text)]">
            {formatCount(totals.imageCount)} 张 / {formatCount(totals.aiCalls)} 次
          </dd>
          <dd className="mt-1 text-[11px] tabular-nums text-[var(--kada-text-muted)]">
            出图失败 {formatCount(totals.imageFailed)} · AI 失败 {formatCount(totals.aiFailed)}
          </dd>
        </div>
      </dl>

      {(totals.unpricedCount > 0 || backfillMsg) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-amber-300" />
            <span>
              {totals.unpricedCount > 0
                ? `当前区间有 ${formatCount(totals.unpricedCount)} 条成功记录未计价，配置单价后可一键补算历史金额。`
                : backfillMsg?.text}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {totals.unpricedCount > 0 && backfillMsg && (
              <span className={`text-xs ${backfillMsg.error ? "text-rose-300" : "text-emerald-300"}`}>
                {backfillMsg.text}
              </span>
            )}
            {totals.unpricedCount > 0 && (
              <DccButton size="xs" loading={backfilling} onClick={handleBackfill} icon={<RefreshCw size={12} />}>
                按当前单价补算
              </DccButton>
            )}
          </div>
        </div>
      )}

      <section className={panel}>
        <h2 className="mb-3 text-sm font-semibold">按接口类别汇总</h2>
        {summary.byCategory.length === 0 ? (
          <p className="py-4 text-sm text-[var(--kada-text-secondary)]">当前条件下没有记录。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead className="text-xs text-[var(--kada-text-secondary)]">
                <tr>
                  {["类别", "调用 / 成功 / 失败", "出图", "输入 / 输出 Token", "费用", "未计价"].map((h) => (
                    <th key={h} scope="col" className="px-2.5 py-2 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums text-[var(--kada-text)]">
                {summary.byCategory.map((row) => (
                  <tr key={row.key} className="border-t border-[var(--kada-border-strong)]">
                    <td className="px-2.5 py-2.5 font-medium">{row.label}</td>
                    <td className="px-2.5 py-2.5">{formatCount(row.calls)} / {formatCount(row.succeeded)} / {formatCount(row.failed)}</td>
                    <td className="px-2.5 py-2.5">{row.images > 0 ? `${formatCount(row.images)} 张` : "—"}</td>
                    <td className="px-2.5 py-2.5">{formatCount(row.inputTokens)} / {formatCount(row.outputTokens)}</td>
                    <td className="px-2.5 py-2.5 font-medium">{formatYuan(row.costMicroCny)}</td>
                    <td className="px-2.5 py-2.5 text-amber-300">{row.unpricedCount > 0 ? formatCount(row.unpricedCount) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={panel}>
        <h2 className="mb-3 text-sm font-semibold">按账号汇总</h2>
        {summary.byAccount.length === 0 ? (
          <p className="py-4 text-sm text-[var(--kada-text-secondary)]">当前条件下没有记录。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead className="text-xs text-[var(--kada-text-secondary)]">
                <tr>
                  {["账号", "调用 / 成功 / 失败", "出图", "总 Token", "费用", "未计价"].map((h) => (
                    <th key={h} scope="col" className="px-2.5 py-2 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums text-[var(--kada-text)]">
                {summary.byAccount.map((row) => (
                  <tr key={row.key} className="border-t border-[var(--kada-border-strong)]">
                    <td className="max-w-44 break-all px-2.5 py-2.5 font-medium">{row.label}</td>
                    <td className="px-2.5 py-2.5">{formatCount(row.calls)} / {formatCount(row.succeeded)} / {formatCount(row.failed)}</td>
                    <td className="px-2.5 py-2.5">{row.images > 0 ? `${formatCount(row.images)} 张` : "—"}</td>
                    <td className="px-2.5 py-2.5">{formatCount(row.totalTokens)}</td>
                    <td className="px-2.5 py-2.5 font-medium">{formatYuan(row.costMicroCny)}</td>
                    <td className="px-2.5 py-2.5 text-amber-300">{row.unpricedCount > 0 ? formatCount(row.unpricedCount) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={panel}>
        <h2 className="mb-3 text-sm font-semibold">按模型与归属汇总</h2>
        {summary.byModel.length === 0 ? (
          <p className="py-4 text-sm text-[var(--kada-text-secondary)]">当前条件下没有记录。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[660px] border-collapse text-left text-sm">
              <thead className="text-xs text-[var(--kada-text-secondary)]">
                <tr>
                  {["模型", "类别", "归属", "调用/成/败", "出图", "Token (入/出)", "费用", "未计价"].map((h) => (
                    <th key={h} scope="col" className="whitespace-nowrap px-2 py-2 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums text-[var(--kada-text)]">
                {summary.byModel.map((row) => (
                  <tr key={`${row.serviceCategory}:${row.billingOwner}:${row.modelId}`} className="border-t border-[var(--kada-border-strong)] align-top">
                    <td className="max-w-48 px-2 py-2.5">
                      <p className="break-words font-medium">{row.modelName}</p>
                      <p className="break-all font-mono text-[11px] text-[var(--kada-text-secondary)]">{row.modelId}</p>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5">{SERVICE_CATEGORY_LABELS[row.serviceCategory]}</td>
                    <td className="whitespace-nowrap px-2 py-2.5">
                      <span className={`rounded-[2px] border px-1.5 py-0.5 text-[11px] ${
                        row.billingOwner === "provider"
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                          : "border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] text-[var(--kada-text-secondary)]"
                      }`}>
                        {BILLING_OWNER_LABELS[row.billingOwner]}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5">{formatCount(row.calls)}/{formatCount(row.succeeded)}/{formatCount(row.failed)}</td>
                    <td className="whitespace-nowrap px-2 py-2.5">{row.images > 0 ? `${formatCount(row.images)} 张` : "—"}</td>
                    <td className="whitespace-nowrap px-2 py-2.5">{formatCount(row.inputTokens)}/{formatCount(row.outputTokens)}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 font-medium">{formatYuan(row.costMicroCny)}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-amber-300">{row.unpricedCount > 0 ? formatCount(row.unpricedCount) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

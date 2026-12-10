import React from "react";
import type { ReleaseCostsSummary } from "@/types/shipbox";

const panel =
  "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-5 sm:p-6";

function formatCny(n: number): string {
  return `¥${n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString("zh-CN");
}

export function DevCostPanel({ summary }: { summary: ReleaseCostsSummary }) {
  const totalTokens =
    summary.inputTokens +
    summary.cacheReadTokens +
    summary.cacheWriteTokens +
    summary.outputTokens;
  const maxMonthCny = Math.max(...summary.byMonth.map((m) => m.costCny), 1);
  const maxModelCny = Math.max(...summary.byModel.map((m) => m.cny), 1);

  return (
    <div className="space-y-5">
      <section className={panel}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--kada-text)]">
              AI 开发投入总览
            </h2>
            <p className="mt-1 text-xs text-[var(--kada-text-secondary)]">
              数据来自仓库 <span className="dcc-mono">release-notes/*.json</span>（Shipbox 按官方 API 价目表与水位线归集，与「请求用量」中的门店生图网关账单完全独立）。
            </p>
          </div>
          <span className="rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-2 py-1 text-xs text-[var(--kada-text-secondary)]">
            仅管理员可见
          </span>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="min-w-0 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3.5">
            <dt className="text-xs text-[var(--kada-text-secondary)]">累计实测成本</dt>
            <dd className="dcc-mono mt-1.5 text-xl font-semibold text-[var(--kada-amber)]">
              {formatCny(summary.measuredCostCny)}
            </dd>
            <p className="mt-1 text-[11px] text-[var(--kada-text-muted)]">
              {summary.estimatedCostCny > 0
                ? `含估算共 ${formatCny(summary.totalCostCny)}`
                : summary.estimatedNotes + summary.unmeasuredNotes > 0
                  ? `另有 ${summary.estimatedNotes + summary.unmeasuredNotes} 个版本未计费/早期估算`
                  : "全部版本均为实测日志"}
            </p>
          </div>

          <div className="min-w-0 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3.5">
            <dt className="text-xs text-[var(--kada-text-secondary)]">官方美元折算</dt>
            <dd className="dcc-mono mt-1.5 text-xl font-semibold text-[var(--kada-text)]">
              ${summary.totalUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </dd>
            <p className="mt-1 text-[11px] text-[var(--kada-text-muted)]">
              共 {summary.totalTurns.toLocaleString("zh-CN")} 轮 AI 工程对话
            </p>
          </div>

          <div className="min-w-0 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3.5">
            <dt className="text-xs text-[var(--kada-text-secondary)]">累计 Token 消耗</dt>
            <dd className="dcc-mono mt-1.5 text-xl font-semibold text-[var(--kada-text)]">
              {totalTokens > 0 ? formatTokens(totalTokens) : "—"}
            </dd>
            <p className="dcc-mono mt-1 text-[11px] text-[var(--kada-text-muted)]">
              入 {formatTokens(summary.inputTokens)} / 缓 {formatTokens(summary.cacheReadTokens)} / 出 {formatTokens(summary.outputTokens)}
            </p>
          </div>

          <div className="min-w-0 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3.5">
            <dt className="text-xs text-[var(--kada-text-secondary)]">已归档版本</dt>
            <dd className="dcc-mono mt-1.5 text-xl font-semibold text-[var(--kada-text)]">
              {summary.totalNotes}
            </dd>
            <p className="mt-1 text-[11px] text-[var(--kada-text-muted)]">
              实测 {summary.measuredNotes} · 早期/无日志 {summary.estimatedNotes + summary.unmeasuredNotes}
            </p>
          </div>
        </dl>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className={panel}>
          <h3 className="mb-4 text-sm font-semibold text-[var(--kada-text)]">
            按月投入分布
          </h3>
          {summary.byMonth.length === 0 ? (
            <p className="py-4 text-sm text-[var(--kada-text-secondary)]">暂无月度数据。</p>
          ) : (
            <div className="space-y-3">
              {summary.byMonth.map((m) => {
                const pct = m.costCny > 0 ? Math.max(4, Math.round((m.costCny / maxMonthCny) * 100)) : 0;
                return (
                  <div key={m.month} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="dcc-mono font-medium text-[var(--kada-text)]">
                        {m.month}
                      </span>
                      <span className="dcc-mono text-[var(--kada-text-secondary)]">
                        {m.notes} 个版本 · {m.turns} 轮 ·{" "}
                        <strong className="font-semibold text-[var(--kada-text)]">
                          {formatCny(m.costCny)}
                        </strong>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-[2px] bg-[var(--kada-recessed)]">
                      <div
                        className="h-full rounded-[2px] bg-[var(--kada-amber)]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className={panel}>
          <h3 className="mb-4 text-sm font-semibold text-[var(--kada-text)]">
            按模型成本分布
          </h3>
          {summary.byModel.length === 0 ? (
            <p className="py-4 text-sm text-[var(--kada-text-secondary)]">
              暂无模型明细（待首个带实测日志的版本入库后显示）。
            </p>
          ) : (
            <div className="space-y-3">
              {summary.byModel.map((m) => {
                const share =
                  summary.totalCostCny > 0
                    ? Math.round((m.cny / summary.totalCostCny) * 100)
                    : 0;
                const barWidth = Math.max(4, Math.round((m.cny / maxModelCny) * 100));
                return (
                  <div key={m.name} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-[var(--kada-text)]">
                        {m.name}
                      </span>
                      <span className="dcc-mono shrink-0 text-[var(--kada-text-secondary)]">
                        {share}% ·{" "}
                        <strong className="font-semibold text-[var(--kada-text)]">
                          {formatCny(m.cny)}
                        </strong>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-[2px] bg-[var(--kada-recessed)]">
                      <div
                        className="h-full rounded-[2px] bg-[#9E7848]"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <section className={panel}>
        <h3 className="mb-4 text-sm font-semibold text-[var(--kada-text)]">
          按版本开发明细
        </h3>
        {summary.notes.length === 0 ? (
          <p className="py-6 text-sm text-[var(--kada-text-secondary)]">
            暂无更新日志记录。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead className="text-xs text-[var(--kada-text-secondary)]">
                <tr>
                  {[
                    "日期",
                    "版本标题",
                    "成本（CNY / USD）",
                    "轮次",
                    "Token（入 / 缓读 / 出）",
                    "模型与提交",
                  ].map((heading) => (
                    <th key={heading} scope="col" className="px-2.5 py-2 font-medium">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-[var(--kada-text)]">
                {summary.notes.map((note) => {
                  const hasTokens =
                    note.inputTokens !== undefined ||
                    note.cacheReadTokens !== undefined ||
                    note.outputTokens !== undefined;
                  return (
                    <tr
                      key={note.id}
                      className="border-t border-[var(--kada-border-strong)] align-top"
                    >
                      <td className="dcc-mono whitespace-nowrap px-2.5 py-3 text-xs text-[var(--kada-text-secondary)]">
                        <div>{note.date}</div>
                        {note.time && (
                          <div className="text-[11px] text-[var(--kada-text-muted)]">
                            {note.time}
                          </div>
                        )}
                      </td>
                      <td className="max-w-[260px] px-2.5 py-3">
                        <div className="font-medium text-[var(--kada-text)]">
                          {note.title}
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--kada-text-secondary)]">
                          {note.itemsCount} 项变更
                          {note.note ? ` · ${note.note}` : ""}
                        </div>
                      </td>
                      <td className="dcc-mono whitespace-nowrap px-2.5 py-3">
                        {typeof note.costCny === "number" ? (
                          <div>
                            <span className="font-semibold text-[var(--kada-amber)]">
                              {formatCny(note.costCny)}
                            </span>
                            {note.costEstimated && (
                              <span className="ml-1.5 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-1 py-0.5 text-[10px] text-[var(--kada-text-secondary)]">
                                估算
                              </span>
                            )}
                            {note.usd !== undefined && (
                              <div className="text-xs text-[var(--kada-text-muted)]">
                                ${note.usd.toFixed(2)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-1.5 py-0.5 text-xs text-[var(--kada-text-secondary)]">
                            {note.costEstimated ? "早期未计入" : "无计费记录"}
                          </span>
                        )}
                      </td>
                      <td className="dcc-mono whitespace-nowrap px-2.5 py-3 text-xs">
                        {note.turns !== undefined ? `${note.turns} 轮` : "—"}
                      </td>
                      <td className="dcc-mono whitespace-nowrap px-2.5 py-3 text-xs text-[var(--kada-text-secondary)]">
                        {hasTokens
                          ? `${formatTokens(note.inputTokens ?? 0)} / ${formatTokens(note.cacheReadTokens ?? 0)} / ${formatTokens(note.outputTokens ?? 0)}`
                          : "—"}
                      </td>
                      <td className="min-w-[136px] px-2.5 py-3 text-xs text-[var(--kada-text-secondary)]">
                        {note.models && note.models.length > 0 ? (
                          <div className="space-y-0.5">
                            {note.models.map((m) => (
                              <div key={m.name} className="whitespace-nowrap">
                                {m.name}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span>—</span>
                        )}
                        {note.commit && (
                          <div className="dcc-mono mt-0.5 text-[11px] text-[var(--kada-text-muted)]">
                            {note.commit.slice(0, 7)}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

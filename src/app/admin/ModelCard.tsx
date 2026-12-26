"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import { postJson, sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedModel } from "@/lib/server/models";
import { formatOfficialPrice } from "@/lib/model-price";
import { cleanCardDisplayName, formatCardYuan, is4kVariant, summarizeModelGateways } from "./model-grouping";

const subtle = "text-[var(--kada-text-secondary)]";

interface TestResult { ok: boolean; latencyMs?: number; message?: string; error?: string }

export function ModelCard({
  model, onManage,
}: {
  model: ManagedModel;
  onManage: (model: ManagedModel) => void;
}) {
  const router = useRouter();
  const [toggling, setToggling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [error, setError] = useState("");

  const enabled = model.enabled === 1;
  const is4k = is4kVariant(model);
  const gateways = useMemo(() => summarizeModelGateways(model.connections), [model.connections]);
  const primaryConn = model.connections.find((c) => c.enabled === 1) ?? model.connections[0];
  const priceDisplay = formatCardYuan(model.pricePerImageMicroCny);
  const official = model.officialPriceMicroCny != null
    ? formatOfficialPrice(model.officialPriceMicroCny, model.officialPriceUnit) : "";
  const showId = model.name.trim().toLowerCase() !== model.modelId.trim().toLowerCase();
  const isProxy = model.deliveryMode === "proxy";
  const isCustomerBilled = model.billingOwner === "customer";

  async function toggleEnabled() {
    if (toggling) return;
    setToggling(true);
    setError("");
    try {
      await postJson("/api/admin/models", "PATCH", { id: model.id, enabled: !enabled });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换失败");
    } finally {
      setToggling(false);
    }
  }

  async function quickTest() {
    if (!primaryConn || testing) return;
    setTesting(true);
    setError("");
    try {
      const res = await sessionFetch("/api/admin/models/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionId: primaryConn.id, modelId: model.modelId }),
      });
      const data = await res.json().catch(() => ({})) as TestResult;
      setTestResult(res.ok ? data : { ok: false, error: data.error || "测试失败" });
      router.refresh();
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : "测试失败" });
    } finally {
      setTesting(false);
    }
  }

  return (
    <article
      className={`group flex flex-col justify-between rounded-[4px] border p-3.5 transition-colors duration-150 ${
        enabled
          ? "border-[var(--kada-border-strong)] bg-[var(--kada-panel)] hover:border-[var(--kada-amber)]/55"
          : "border-[var(--kada-border)] bg-[var(--kada-recessed)]/70 opacity-75 hover:opacity-100"
      }`}
    >
      <div>
        {/* 顶层：模型名 + 4K 规格 + 启用开关 */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h3 className="truncate text-[13.5px] font-semibold text-[var(--kada-text)]" title={model.name}>
                {cleanCardDisplayName(model.name, is4k)}
              </h3>
              {is4k && (
                <span className="shrink-0 rounded-[2px] border border-[var(--kada-amber)]/45 bg-[var(--kada-amber)]/10 px-1 py-px text-[10px] font-medium text-[var(--kada-amber)]">
                  4K
                </span>
              )}
            </div>
            {showId && (
              <p className={`dcc-mono mt-0.5 truncate text-[11px] ${subtle}`} title={model.modelId}>
                {model.modelId}
              </p>
            )}
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={`${enabled ? "停用" : "启用"} ${model.name}`}
            disabled={toggling}
            onClick={() => void toggleEnabled()}
            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 disabled:opacity-50 ${
              enabled
                ? "border-emerald-400/50 bg-emerald-500/80"
                : "border-[var(--kada-border-strong)] bg-[var(--kada-recessed)]"
            }`}
          >
            <span
              className={`inline-block size-3.5 rounded-full bg-white transition-transform duration-150 ${
                enabled ? "translate-x-[18px]" : "translate-x-[2px]"
              }`}
            />
          </button>
        </div>

        {/* 核心层：价格与例外标记（用户最关注） */}
        {model.kind === "image" && (
          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            <div className="flex items-baseline gap-1 tabular-nums">
              {priceDisplay ? (
                <>
                  <span className="text-[19px] font-semibold leading-none text-[var(--kada-text)]">{priceDisplay}</span>
                  <span className={`text-[11px] ${subtle}`}>/ 张</span>
                </>
              ) : (
                <span className={`text-xs ${subtle}`}>未设售价</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {official && (
                <span className={`tabular-nums ${subtle}`}>官方 {official}</span>
              )}
              {isProxy && (
                <span className="rounded-[2px] border border-sky-400/40 bg-sky-500/10 px-1.5 py-px text-[10px] text-sky-300">代发</span>
              )}
              {isCustomerBilled && (
                <span className="rounded-[2px] border border-amber-400/40 bg-amber-500/10 px-1.5 py-px text-[10px] text-amber-300">客付</span>
              )}
            </div>
          </div>
        )}

        {/* 通道层：接入网关与进价对比 */}
        <div className="mt-3 space-y-1 border-t border-[var(--kada-border)]/80 pt-2.5">
          {gateways.map((gw) => {
            const costStr = formatCardYuan(gw.minCostMicro);
            return (
              <div key={gw.gatewayId} className="flex items-center justify-between gap-2 text-[11.5px]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className={`inline-block size-1.5 shrink-0 rounded-full ${gw.healthDot}`} />
                  <span className="truncate text-[var(--kada-text)]" title={gw.gatewayName}>{gw.gatewayName}</span>
                  {gw.keyCount > 1 && (
                    <span className={`shrink-0 text-[10.5px] ${subtle}`}>{gw.keyCount} Key</span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                  {costStr && <span className="text-[11px] text-amber-300">进 {costStr}</span>}
                  {gw.isPrimary && <span className="text-[10px] text-emerald-300">主用</span>}
                  {gw.minLatencyMs != null && <span className={`text-[10.5px] ${subtle}`}>{gw.minLatencyMs}ms</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 底行：测试反馈 + 轻量操作 */}
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--kada-border)]/60 pt-2">
        <div className="min-w-0 flex-1 truncate text-[11px]">
          {error ? (
            <span className="text-rose-300" title={error}>{error}</span>
          ) : testResult ? (
            <span className={testResult.ok ? "text-emerald-300" : "text-rose-300"}
              title={testResult.ok ? testResult.message : testResult.error}>
              {testResult.ok ? `可用 · ${testResult.latencyMs ?? 0}ms` : (testResult.error || "不可用")}
            </span>
          ) : (
            <span className={subtle}>
              {model.connections.length > 1 ? `${model.connections.length} 条通道` : ""}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-[11.5px]">
          {primaryConn && (
            <button
              type="button"
              disabled={testing}
              onClick={() => void quickTest()}
              className={`cursor-pointer transition-colors hover:text-[var(--kada-text)] disabled:opacity-50 ${subtle}`}
            >
              {testing ? "测试中…" : "测试"}
            </button>
          )}
          <button
            type="button"
            onClick={() => onManage(model)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-2 py-0.5 text-[11.5px] text-[var(--kada-text)] transition-colors hover:border-[var(--kada-amber)] hover:text-[var(--kada-amber)]"
          >
            <SlidersHorizontal size={11} />
            管理
          </button>
        </div>
      </div>
    </article>
  );
}

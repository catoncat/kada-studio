"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { postJson, sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedGateway } from "@/lib/server/gateways";
import type { ManagedModel, ModelConnection } from "@/lib/server/models";
import type { AppEdition } from "@/lib/edition";
import { formatModelImagePrice } from "@/lib/model-routing";
import { formatOfficialPrice, priceYuanInput } from "@/lib/model-price";
import { BILLING_OWNER_LABELS, DELIVERY_MODE_LABELS } from "@/types/billing";
import { ModelEditor } from "./AdminForms";

const subtle = "text-[var(--kada-text-secondary)]";
const chip = "inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] px-2 py-0.5 text-[11px]";

interface TestResult { ok: boolean; latencyMs?: number; message?: string; error?: string }

function connHealth(conn: ModelConnection): { dot: string; text: string; textClass: string } {
  if (!conn.enabled) return { dot: "bg-zinc-500", text: "已停用", textClass: subtle };
  if (conn.cooldownUntil && conn.cooldownUntil > Date.now()) {
    return { dot: "bg-amber-400", text: "冷却中", textClass: "text-amber-300" };
  }
  if (conn.lastError) return { dot: "bg-rose-400", text: "异常", textClass: "text-rose-300" };
  return { dot: "bg-emerald-400", text: "正常", textClass: "text-emerald-300" };
}

interface GatewaySummaryChip {
  gatewayId: string;
  gatewayName: string;
  keyCount: number;
  enabledKeys: number;
  minCostMicro: number | null;
  minPriority: number;
  minLatencyMs: number | null;
  healthDot: string;
  isPrimary: boolean;
}

function summarizeGateways(connections: ModelConnection[]): GatewaySummaryChip[] {
  const byGw = new Map<string, ModelConnection[]>();
  for (const c of connections) {
    const arr = byGw.get(c.gatewayId) ?? [];
    arr.push(c);
    byGw.set(c.gatewayId, arr);
  }
  const items: GatewaySummaryChip[] = [];
  for (const [gatewayId, list] of byGw) {
    const enabled = list.filter((c) => c.enabled === 1);
    const costs = enabled.map((c) => c.costPerImageMicroCny).filter((v): v is number => v != null);
    const allCosts = list.map((c) => c.costPerImageMicroCny).filter((v): v is number => v != null);
    const minCostMicro = costs.length ? Math.min(...costs) : (allCosts.length ? Math.min(...allCosts) : null);
    const minPriority = Math.min(...(enabled.length ? enabled : list).map((c) => c.priority));
    const latencies = list.map((c) => c.lastLatencyMs).filter((v): v is number => v != null);
    const now = Date.now();
    const anyHealthy = enabled.some((c) => !c.lastError && (!c.cooldownUntil || c.cooldownUntil <= now));
    const anyError = enabled.some((c) => Boolean(c.lastError) || (c.cooldownUntil != null && c.cooldownUntil > now));
    const healthDot = enabled.length === 0 ? "bg-zinc-500"
      : anyHealthy && !anyError ? "bg-emerald-400"
      : anyHealthy ? "bg-amber-400" : "bg-rose-400";
    items.push({
      gatewayId,
      gatewayName: list[0].gatewayName,
      keyCount: list.length,
      enabledKeys: enabled.length,
      minCostMicro,
      minPriority,
      minLatencyMs: latencies.length ? Math.min(...latencies) : null,
      healthDot,
      isPrimary: false,
    });
  }
  items.sort((a, b) => {
    if ((a.enabledKeys > 0) !== (b.enabledKeys > 0)) return a.enabledKeys > 0 ? -1 : 1;
    if (a.minPriority !== b.minPriority) return a.minPriority - b.minPriority;
    const ca = a.minCostMicro ?? Number.MAX_SAFE_INTEGER;
    const cb = b.minCostMicro ?? Number.MAX_SAFE_INTEGER;
    return ca - cb;
  });
  const firstActive = items.find((i) => i.enabledKeys > 0);
  if (firstActive && items.length > 1) firstActive.isPrimary = true;
  return items;
}

export function ModelRowCard({
  model, gateways, edition, onNotice,
}: {
  model: ManagedModel;
  gateways: ManagedGateway[];
  edition: AppEdition;
  onNotice: (msg: string) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [testingKey, setTestingKey] = useState("");
  const [testMap, setTestMap] = useState<Record<string, TestResult>>({});
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, { cost: string; priority: string; maxConcurrency: string }>>({});
  const [savingConnId, setSavingConnId] = useState("");
  const [attachTarget, setAttachTarget] = useState("");
  const [attachCost, setAttachCost] = useState("");
  const [attaching, setAttaching] = useState(false);

  const gwSummary = useMemo(() => summarizeGateways(model.connections), [model.connections]);
  const primaryConn = model.connections.find((c) => c.enabled === 1) ?? model.connections[0];
  const official = model.officialPriceMicroCny != null
    ? formatOfficialPrice(model.officialPriceMicroCny, model.officialPriceUnit) : "";

  const attachOptions = useMemo(() => {
    const boundKeys = new Set(model.connections.map((c) => c.gatewayKeyId));
    const options: Array<{ value: string; label: string; kind: "gateway" | "key"; id: string }> = [];
    for (const gw of gateways) {
      const unboundKeys = gw.keys.filter((k) => !boundKeys.has(k.id));
      if (unboundKeys.length === 0) continue;
      if (unboundKeys.length > 1) {
        options.push({ value: `gw:${gw.id}`, label: `${gw.name}（挂入全部 ${unboundKeys.length} 把未绑 Key）`, kind: "gateway", id: gw.id });
      }
      for (const k of unboundKeys) {
        options.push({
          value: `key:${k.id}`,
          label: `${gw.name} · ${k.label || "Key"} (${k.keyHint})`,
          kind: "key",
          id: k.id,
        });
      }
    }
    return options;
  }, [gateways, model.connections]);

  function getDraft(c: ModelConnection) {
    return drafts[c.id] ?? {
      cost: priceYuanInput(c.costPerImageMicroCny),
      priority: String(c.priority),
      maxConcurrency: c.maxConcurrency != null ? String(c.maxConcurrency) : "",
    };
  }

  function isDraftDirty(c: ModelConnection): boolean {
    const d = drafts[c.id];
    if (!d) return false;
    return (
      d.cost !== priceYuanInput(c.costPerImageMicroCny) ||
      d.priority !== String(c.priority) ||
      d.maxConcurrency !== (c.maxConcurrency != null ? String(c.maxConcurrency) : "")
    );
  }

  async function toggleModel() {
    setError("");
    try {
      await postJson("/api/admin/models", "PATCH", { id: model.id, enabled: model.enabled !== 1 });
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "操作失败"); }
  }

  async function testConnection(conn: ModelConnection) {
    setTestingKey(conn.id);
    setError("");
    try {
      const res = await sessionFetch("/api/admin/models/test", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionId: conn.id, modelId: model.modelId }),
      });
      const data = await res.json().catch(() => ({})) as TestResult;
      setTestMap((prev) => ({ ...prev, [conn.id]: res.ok ? data : { ok: false, error: data.error || "测试失败" } }));
      router.refresh();
    } catch (err) {
      setTestMap((prev) => ({ ...prev, [conn.id]: { ok: false, error: err instanceof Error ? err.message : "测试失败" } }));
    } finally { setTestingKey(""); }
  }

  async function saveConnectionRow(conn: ModelConnection) {
    const d = getDraft(conn);
    setSavingConnId(conn.id);
    setError("");
    try {
      await postJson("/api/admin/models/connections", "PATCH", {
        id: conn.id,
        costPerImageYuan: d.cost.trim(),
        priority: Number(d.priority) || 0,
        maxConcurrency: d.maxConcurrency.trim() === "" ? null : Number(d.maxConcurrency),
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[conn.id];
        return next;
      });
      onNotice(`已保存「${model.name}」在 ${conn.gatewayName} 的通道配置`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存通道失败");
    } finally { setSavingConnId(""); }
  }

  async function toggleConnection(conn: ModelConnection) {
    setError("");
    try {
      await postJson("/api/admin/models/connections", "PATCH", { id: conn.id, enabled: conn.enabled !== 1 });
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "切换状态失败"); }
  }

  async function removeConnection(conn: ModelConnection) {
    const isLast = model.connections.length <= 1;
    const msg = isLast
      ? `这是「${model.name}」的最后一条通道，移除后该模型会一起删除。确认继续？`
      : `从「${model.name}」移除 ${conn.gatewayName}（${conn.keyLabel || conn.keyHint}）通道？其他通道不受影响。`;
    if (!window.confirm(msg)) return;
    setError("");
    try {
      await postJson("/api/admin/models/connections", "DELETE", { id: conn.id });
      onNotice(isLast ? `已删除模型「${model.name}」` : `已移除「${model.name}」的 ${conn.gatewayName} 通道`);
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "移除失败"); }
  }

  async function submitAttach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const chosen = attachOptions.find((o) => o.value === attachTarget);
    if (!chosen) return;
    setAttaching(true);
    setError("");
    try {
      await postJson("/api/admin/models/connections", "POST", {
        modelRowId: model.id,
        ...(chosen.kind === "gateway" ? { gatewayId: chosen.id } : { gatewayKeyId: chosen.id }),
        costPerImageYuan: attachCost.trim(),
      });
      setAttachTarget("");
      setAttachCost("");
      onNotice(`已将新通道聚合到「${model.name}」`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "挂入通道失败");
    } finally { setAttaching(false); }
  }

  const quickTestResult = primaryConn ? testMap[primaryConn.id] : undefined;

  return (
    <section className={`rounded-[3px] border bg-[var(--kada-panel)] transition-colors ${
      model.enabled === 1 ? "border-[var(--kada-border-strong)]" : "border-[var(--kada-border)] opacity-75"
    }`}>
      <div className="p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-left text-sm font-semibold hover:text-[var(--kada-amber)]">
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span className="break-words">{model.name}</span>
              </button>
              {model.name !== model.modelId && (
                <span className={`dcc-mono break-all text-[11px] ${subtle}`}>{model.modelId}</span>
              )}
              <span className={`text-[11px] font-medium ${model.enabled ? "text-emerald-300" : subtle}`}>
                {model.enabled ? "已启用" : "已停用"}
              </span>
            </div>

            {/* 通道与分网关价格一览：默认收起状态下直接对比各网关进价与健康度 */}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {gwSummary.map((gw) => (
                <span key={gw.gatewayId} className={chip}>
                  <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${gw.healthDot}`} />
                  <span className="whitespace-nowrap font-medium text-[var(--kada-text)]">{gw.gatewayName}</span>
                  {gw.keyCount > 1 && <span className={`whitespace-nowrap ${subtle}`}>{gw.keyCount} Key</span>}
                  {gw.minCostMicro != null && (
                    <span className="whitespace-nowrap text-amber-300">进价 {formatModelImagePrice(gw.minCostMicro)}</span>
                  )}
                  {gw.isPrimary && <span className="whitespace-nowrap text-[10px] text-emerald-300">主用</span>}
                  {gw.minLatencyMs != null && <span className={`whitespace-nowrap text-[10px] ${subtle}`}>{gw.minLatencyMs}ms</span>}
                </span>
              ))}
              {model.kind === "image" && (
                <span className={`ml-1 text-[11px] ${subtle}`}>
                  售价 {formatModelImagePrice(model.pricePerImageMicroCny) || "未设"}
                  {official ? ` · 官方 ${official}` : ""}
                  {` · ${DELIVERY_MODE_LABELS[model.deliveryMode ?? "direct"]}`}
                  {` · ${BILLING_OWNER_LABELS[model.billingOwner ?? "provider"]}`}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {primaryConn && (
              <DccButton size="xs" variant="secondary" loading={testingKey === primaryConn.id}
                onClick={() => void testConnection(primaryConn)}>
                测试
              </DccButton>
            )}
            <DccButton size="xs" onClick={() => void toggleModel()}>
              {model.enabled ? "停用" : "启用"}
            </DccButton>
            <DccButton size="xs" variant="secondary" onClick={() => setOpen((v) => !v)}>
              {open ? "收起" : `通道 (${model.connections.length})`}
            </DccButton>
          </div>
        </div>

        {!open && quickTestResult && (
          <p className={`mt-1.5 text-[11px] ${quickTestResult.ok ? "text-emerald-300" : "text-rose-300"}`}>
            {primaryConn?.gatewayName}：{quickTestResult.ok ? quickTestResult.message : quickTestResult.error}
          </p>
        )}
        {error && <p role="alert" className="mt-1.5 text-xs text-rose-300">{error}</p>}
      </div>

      {open && (
        <div className="space-y-3 border-t border-[var(--kada-border)] bg-[var(--kada-recessed)]/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold">聚合通道与价格调度（共 {model.connections.length} 条）</h4>
            <span className={`text-[11px] ${subtle}`}>
              优先级数字越小越先用；同优先级按进价低优先；同价多把 Key 自动轮询，异常自动切备用。
            </span>
          </div>

          <div className="space-y-1.5">
            {model.connections.map((conn, idx) => {
              const health = connHealth(conn);
              const d = getDraft(conn);
              const dirty = isDraftDirty(conn);
              const res = testMap[conn.id];
              return (
                <div key={conn.id} className="rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-panel)] p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`rounded-[2px] border px-1.5 py-0.5 text-[10px] ${
                        idx === 0 && conn.enabled
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : "border-[var(--kada-border)] text-[var(--kada-text-secondary)]"
                      }`}>
                        {idx === 0 && conn.enabled ? "主用" : `通道 ${idx + 1}`}
                      </span>
                      <span className={`inline-block h-1.5 w-1.5 rounded-full ${health.dot}`} />
                      <span className="font-medium">{conn.gatewayName}</span>
                      <span className={`text-[11px] ${subtle}`}>{conn.keyLabel || "Key"}</span>
                      <span className={`dcc-mono text-[10.5px] ${subtle}`}>{conn.keyHint}</span>
                      <span className={`text-[11px] ${health.textClass}`}>{health.text}</span>
                      {conn.lastLatencyMs != null && <span className={`text-[11px] ${subtle}`}>{conn.lastLatencyMs}ms</span>}
                      {conn.lastError && <span className="text-[11px] text-rose-300">{conn.lastError}</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <DccButton size="xs" variant="secondary" loading={testingKey === conn.id}
                        onClick={() => void testConnection(conn)}>测试</DccButton>
                      <DccButton size="xs" onClick={() => void toggleConnection(conn)}>
                        {conn.enabled ? "停用" : "启用"}
                      </DccButton>
                      <DccButton size="xs" variant="ghost" onClick={() => void removeConnection(conn)}>移除</DccButton>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-end gap-2 border-t border-[var(--kada-border)]/70 pt-2">
                    {model.kind === "image" && (
                      <label className={`text-[10.5px] ${subtle}`}>此网关进价（元/张）
                        <input type="number" min="0" max="100000" step="0.0001" value={d.cost}
                          onChange={(e) => setDrafts((prev) => ({ ...prev, [conn.id]: { ...d, cost: e.target.value } }))}
                          placeholder="未填" className="kada-account-input mt-0.5 block h-7 w-28 text-xs" />
                      </label>
                    )}
                    <label className={`text-[10.5px] ${subtle}`}>优先级（0 最高）
                      <input type="number" min="0" max="99" step="1" value={d.priority}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [conn.id]: { ...d, priority: e.target.value } }))}
                        className="kada-account-input mt-0.5 block h-7 w-20 text-xs" />
                    </label>
                    <label className={`text-[10.5px] ${subtle}`}>并发上限
                      <input type="number" min="1" max="100" step="1" value={d.maxConcurrency}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [conn.id]: { ...d, maxConcurrency: e.target.value } }))}
                        placeholder="全局默认" className="kada-account-input mt-0.5 block h-7 w-24 text-xs" />
                    </label>
                    {dirty && (
                      <DccButton size="xs" variant="accent" loading={savingConnId === conn.id}
                        onClick={() => void saveConnectionRow(conn)}>
                        保存通道
                      </DccButton>
                    )}
                    <span className={`ml-auto break-all text-[10.5px] ${subtle}`}>{conn.baseUrl}</span>
                  </div>

                  {res && (
                    <p className={`mt-1.5 text-[11px] ${res.ok ? "text-emerald-300" : "text-rose-300"}`}>
                      {res.ok ? res.message : res.error}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {attachOptions.length > 0 && (
            <form onSubmit={submitAttach} className="flex flex-wrap items-end gap-2 rounded-[2px] border border-dashed border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-2.5">
              <label className={`min-w-[220px] flex-1 text-[11px] ${subtle}`}>挂入已接入的其他网关 / Key
                <select value={attachTarget} onChange={(e) => setAttachTarget(e.target.value)}
                  className="kada-account-input mt-1 block h-8 w-full text-xs">
                  <option value="">选择一个网关或 Key…</option>
                  {attachOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </label>
              {model.kind === "image" && (
                <label className={`text-[11px] ${subtle}`}>该网关进价（元/张）
                  <input type="number" min="0" max="100000" step="0.0001" value={attachCost}
                    onChange={(e) => setAttachCost(e.target.value)} placeholder="选填"
                    className="kada-account-input mt-1 block h-8 w-28 text-xs" />
                </label>
              )}
              <DccButton type="submit" size="xs" variant="accent" icon={<Plus size={12} />}
                loading={attaching} disabled={!attachTarget}>
                挂入通道
              </DccButton>
            </form>
          )}

          <details className="rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-panel)] p-2.5">
            <summary className={`w-fit cursor-pointer text-xs font-medium ${subtle}`}>
              编辑模型名称、对客售价、调用方式或删除模型
            </summary>
            <div className="mt-3 border-t border-[var(--kada-border)] pt-3">
              <ModelEditor model={model} edition={edition} />
            </div>
          </details>
        </div>
      )}
    </section>
  );
}

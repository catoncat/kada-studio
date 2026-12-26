"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { postJson, sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedGateway } from "@/lib/server/gateways";
import type { ManagedModel, ModelConnection } from "@/lib/server/models";
import type { AppEdition } from "@/lib/edition";
import { priceYuanInput } from "@/lib/model-price";
import { ModelEditor } from "./AdminForms";

const subtle = "text-[var(--kada-text-secondary)]";

interface TestResult { ok: boolean; latencyMs?: number; message?: string; error?: string }

function connHealth(conn: ModelConnection): { dot: string; text: string; textClass: string } {
  if (!conn.enabled) return { dot: "bg-zinc-500", text: "已停用", textClass: subtle };
  if (conn.cooldownUntil && conn.cooldownUntil > Date.now()) {
    return { dot: "bg-amber-400", text: "冷却中", textClass: "text-amber-300" };
  }
  if (conn.lastError) return { dot: "bg-rose-400", text: "异常", textClass: "text-rose-300" };
  return { dot: "bg-emerald-400", text: "正常", textClass: "text-emerald-300" };
}

export function ModelDetailModal({
  model, gateways, edition, onClose, onNotice,
}: {
  model: ManagedModel;
  gateways: ManagedGateway[];
  edition: AppEdition;
  onClose: () => void;
  onNotice: (msg: string) => void;
}) {
  const router = useRouter();
  const [testingKey, setTestingKey] = useState("");
  const [testMap, setTestMap] = useState<Record<string, TestResult>>({});
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, { cost: string; priority: string; maxConcurrency: string }>>({});
  const [savingConnId, setSavingConnId] = useState("");
  const [attachTarget, setAttachTarget] = useState("");
  const [attachCost, setAttachCost] = useState("");
  const [attaching, setAttaching] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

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
      setDrafts((prev) => { const next = { ...prev }; delete next[conn.id]; return next; });
      onNotice(`已保存「${model.name}」在 ${conn.gatewayName} 的通道设置`);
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
      if (isLast) onClose();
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`管理模型 ${model.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-[4px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)]">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--kada-border)] px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-balance">{model.name}</h3>
            <p className={`dcc-mono mt-0.5 truncate text-xs ${subtle}`}>{model.modelId}</p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className={`cursor-pointer rounded-[2px] p-1 hover:bg-[var(--kada-hover)] hover:text-[var(--kada-text)] ${subtle}`}
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}

          <section className="space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h4 className="text-xs font-semibold">聚合通道与价格调度（{model.connections.length}）</h4>
              <span className={`text-[11px] ${subtle}`}>按优先级与进价低优先；同档多 Key 自动轮询，异常自动切备用</span>
            </div>

            <div className="space-y-2">
              {model.connections.map((conn, idx) => {
                const health = connHealth(conn);
                const d = getDraft(conn);
                const dirty = isDraftDirty(conn);
                const res = testMap[conn.id];
                return (
                  <div key={conn.id} className="rounded-[3px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`rounded-[2px] border px-1.5 py-0.5 text-[10px] ${
                          idx === 0 && conn.enabled
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                            : "border-[var(--kada-border)] text-[var(--kada-text-secondary)]"
                        }`}>
                          {idx === 0 && conn.enabled ? "主用" : `备用 ${idx}`}
                        </span>
                        <span className={`inline-block size-1.5 rounded-full ${health.dot}`} />
                        <span className="font-medium">{conn.gatewayName}</span>
                        <span className={`text-[11px] ${subtle}`}>{conn.keyLabel || "Key"}</span>
                        <span className={`dcc-mono text-[10.5px] ${subtle}`}>{conn.keyHint}</span>
                        <span className={`text-[11px] ${health.textClass}`}>{health.text}</span>
                        {conn.lastLatencyMs != null && <span className={`tabular-nums text-[11px] ${subtle}`}>{conn.lastLatencyMs}ms</span>}
                        {conn.lastError && <span className="text-[11px] text-rose-300">{conn.lastError}</span>}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <DccButton size="xs" variant="secondary" loading={testingKey === conn.id}
                          onClick={() => void testConnection(conn)}>测试</DccButton>
                        <DccButton size="xs" onClick={() => void toggleConnection(conn)}>
                          {conn.enabled ? "停用" : "启用"}
                        </DccButton>
                        <DccButton size="xs" variant="ghost" onClick={() => void removeConnection(conn)}>移除</DccButton>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-end gap-2.5 border-t border-[var(--kada-border)]/70 pt-2.5">
                      {model.kind === "image" && (
                        <label className={`text-[11px] ${subtle}`}>此网关进价（元/张）
                          <input type="number" min="0" max="100000" step="0.0001" value={d.cost}
                            onChange={(e) => setDrafts((prev) => ({ ...prev, [conn.id]: { ...d, cost: e.target.value } }))}
                            placeholder="未填" className="kada-account-input mt-0.5 block h-7 w-28 tabular-nums text-xs" />
                        </label>
                      )}
                      <label className={`text-[11px] ${subtle}`}>优先级（0 最高）
                        <input type="number" min="0" max="99" step="1" value={d.priority}
                          onChange={(e) => setDrafts((prev) => ({ ...prev, [conn.id]: { ...d, priority: e.target.value } }))}
                          className="kada-account-input mt-0.5 block h-7 w-20 tabular-nums text-xs" />
                      </label>
                      <label className={`text-[11px] ${subtle}`}>并发上限
                        <input type="number" min="1" max="100" step="1" value={d.maxConcurrency}
                          onChange={(e) => setDrafts((prev) => ({ ...prev, [conn.id]: { ...d, maxConcurrency: e.target.value } }))}
                          placeholder="全局默认" className="kada-account-input mt-0.5 block h-7 w-24 tabular-nums text-xs" />
                      </label>
                      {dirty && (
                        <DccButton size="xs" variant="accent" loading={savingConnId === conn.id}
                          onClick={() => void saveConnectionRow(conn)}>保存通道</DccButton>
                      )}
                      <span className={`ml-auto truncate text-[10.5px] ${subtle}`}>{conn.baseUrl}</span>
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
              <form onSubmit={submitAttach} className="flex flex-wrap items-end gap-2 rounded-[3px] border border-dashed border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3">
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
                      className="kada-account-input mt-1 block h-8 w-28 tabular-nums text-xs" />
                  </label>
                )}
                <DccButton type="submit" size="xs" variant="accent" icon={<Plus size={12} />}
                  loading={attaching} disabled={!attachTarget}>
                  挂入通道
                </DccButton>
              </form>
            )}
          </section>

          <section className="space-y-3 border-t border-[var(--kada-border)] pt-4">
            <h4 className="text-xs font-semibold">模型基础信息与对客售价</h4>
            <ModelEditor model={model} edition={edition} />
          </section>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { postJson, sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedModel, ModelKind } from "@/lib/server/models";
import type { AppEdition } from "@/lib/edition";
import { BILLING_OWNER_LABELS, DELIVERY_MODE_LABELS, type BillingOwner, type DeliveryMode } from "@/types/billing";
import type { GatewayModel } from "@/types/gateway";
import { formatModelImagePrice } from "@/lib/model-routing";
import { ModelEditor } from "./AdminForms";
import { PriceQuickConfig } from "./PriceQuickConfig";
import { formatOfficialPrice } from "@/lib/model-price";

const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4 sm:p-5";
const subtle = "text-[var(--kada-text-secondary)]";
const field = "kada-account-input mt-1.5 block w-full";
const metaChip = "rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-panel)] px-1.5 py-0.5 text-[10px] text-[var(--kada-text-secondary)]";

const PURPOSE: Record<ModelKind, string> = {
  image: "工作台出图：时光成片、排版、改图等所有需要生成图片的场景。",
  agent: "提示词助手：负责读图、改写提示词与对话辅助；同一时间只启用一个。",
};

interface TestResult { ok: boolean; latencyMs?: number; message?: string; error?: string }
interface ConnForm { id: string; baseUrl: string; apiKey: string; maxConcurrency: string }
const EMPTY_CONN: ConnForm = { id: "", baseUrl: "", apiKey: "", maxConcurrency: "" };

async function jsonResult<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || "操作失败，请重试");
  return data as T;
}

function connectionStatus(conn: ManagedModel["connections"][number]) {
  if (!conn.enabled) return { text: "已停用", className: subtle };
  if (conn.cooldownUntil && conn.cooldownUntil > Date.now()) return { text: "冷却中", className: "text-amber-300" };
  if (conn.lastError) return { text: "异常", className: "text-rose-300" };
  return { text: "正常", className: "text-emerald-300" };
}

export function GatewayManager({ models, kind, edition = "kada" }: {
  models: ManagedModel[]; kind: ModelKind; edition?: AppEdition;
}) {
  const router = useRouter();
  const shiguang = edition === "shiguang";
  const list = models.filter((m) => m.kind === kind);
  const [adding, setAdding] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [billingOwner, setBillingOwner] = useState<BillingOwner>("provider");
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>("direct");
  const [pricePerImageYuan, setPricePerImageYuan] = useState("");
  const [catalog, setCatalog] = useState<GatewayModel[] | null>(null);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connForm, setConnForm] = useState<ConnForm | null>(null);
  const [connModelId, setConnModelId] = useState("");
  const [connBusy, setConnBusy] = useState(false);
  const [testingKey, setTestingKey] = useState("");
  const [testResult, setTestResult] = useState<Record<string, TestResult>>({});
  const [showPrices, setShowPrices] = useState(false);
  const [openModels, setOpenModels] = useState<Record<string, boolean>>({});

  async function discover() {
    setLoading(true);
    setError("");
    setCatalog(null);
    setChoices({});
    try {
      const data = await jsonResult<{ models: GatewayModel[] }>(await sessionFetch("/api/admin/models/discover", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: baseUrl.trim(), apiKey }),
      }));
      setCatalog(data.models);
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法获取模型目录");
    } finally {
      setLoading(false);
    }
  }

  async function addGateway(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selected = (catalog ?? []).filter((m) => choices[m.id]);
    if (selected.length === 0) { setError("请先选择要接入的模型"); return; }
    setSaving(true);
    setError("");
    try {
      await postJson("/api/admin/models", "POST", {
        baseUrl: baseUrl.trim(), apiKey, billingOwner, deliveryMode,
        pricePerImageYuan: pricePerImageYuan.trim(),
        models: selected.map((m) => ({
          modelId: m.id, name: (m.name || m.id).slice(0, 100), kind,
          imageSizes: kind === "image" ? m.sizes : undefined,
        })),
      });
      setAdding(false);
      setBaseUrl(""); setApiKey(""); setCatalog(null); setChoices({}); setPricePerImageYuan("");
      setNotice(`已接入 ${selected.length} 个模型`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "接入失败");
    } finally {
      setSaving(false);
    }
  }

  async function toggleModel(model: ManagedModel) {
    try {
      await postJson("/api/admin/models", "PATCH", { id: model.id, enabled: !model.enabled });
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "操作失败"); }
  }

  async function deleteModel(model: ManagedModel) {
    if (!window.confirm(`删除模型「${model.name}」及其全部网关连接？`)) return;
    try {
      await postJson("/api/admin/models", "DELETE", { id: model.id });
      setNotice(`已删除模型「${model.name}」`);
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "删除失败"); }
  }

  async function testConnection(key: string, payload: Record<string, unknown>) {
    setTestingKey(key);
    setTestResult((prev) => ({ ...prev, [key]: { ok: true, message: "正在测试…" } }));
    try {
      const data = await jsonResult<TestResult>(await sessionFetch("/api/admin/models/test", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      }));
      setTestResult((prev) => ({ ...prev, [key]: data }));
    } catch (err) {
      setTestResult((prev) => ({ ...prev, [key]: { ok: false, error: err instanceof Error ? err.message : "测试失败" } }));
    } finally {
      setTestingKey("");
      router.refresh();
    }
  }

  async function testModel(model: ManagedModel) {
    const enabled = model.connections.filter((c) => c.enabled);
    if (enabled.length === 0) {
      setTestResult((prev) => ({ ...prev, [model.id]: { ok: false, error: "没有启用的网关连接" } }));
      return;
    }
    setTestingKey(model.id);
    let passed = 0;
    let lastError = "测试失败";
    for (const conn of enabled) {
      try {
        const data = await jsonResult<TestResult>(await sessionFetch("/api/admin/models/test", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ connectionId: conn.id, modelId: model.modelId }),
        }));
        setTestResult((prev) => ({ ...prev, [conn.id]: data }));
        if (data.ok) passed++;
        else lastError = data.error || "测试失败";
      } catch (err) {
        lastError = err instanceof Error ? err.message : "测试失败";
      }
    }
    setTestResult((prev) => ({
      ...prev,
      [model.id]: passed > 0
        ? { ok: true, message: `${passed}/${enabled.length} 条连接测试通过` }
        : { ok: false, error: lastError },
    }));
    setTestingKey("");
    router.refresh();
  }

  async function saveConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!connForm) return;
    setConnBusy(true);
    setError("");
    try {
      const payload = {
        baseUrl: connForm.baseUrl.trim(), apiKey: connForm.apiKey.trim() || undefined,
        maxConcurrency: connForm.maxConcurrency.trim() === "" ? null : Number(connForm.maxConcurrency),
      };
      if (connForm.id) await postJson("/api/admin/models/connections", "PATCH", { id: connForm.id, ...payload });
      else await postJson("/api/admin/models/connections", "POST", { modelRowId: connModelId, ...payload });
      setConnForm(null);
      setNotice(connForm.id ? "网关连接已更新" : "网关连接已添加");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存连接失败");
    } finally { setConnBusy(false); }
  }

  async function deleteConnection(id: string) {
    if (!window.confirm("删除这条网关连接？如果这是模型的最后一条连接，模型也会被删除。")) return;
    try {
      await postJson("/api/admin/models/connections", "DELETE", { id });
      setNotice("网关连接已删除");
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "删除连接失败"); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{kind === "image" ? (shiguang ? "生图模型" : "团队生图模型") : "视觉助手"}</h2>
          <p className={`mt-1 max-w-2xl text-xs leading-relaxed ${subtle}`}>{PURPOSE[kind]}</p>
          <p className={`mt-1 text-xs ${subtle}`}>
            {list.filter((m) => m.enabled).length} 个已启用 · 每个模型可配置多条网关连接，浏览器按请求轮换；单次生成失败不会盲目重投。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {kind === "image" && (
            <DccButton variant="secondary" size="md" onClick={() => { setShowPrices(true); setAdding(false); setError(""); setNotice(""); }}>
              快速配置价格
            </DccButton>
          )}
          <DccButton variant="accent" size="md" onClick={() => { setAdding(true); setShowPrices(false); setError(""); setNotice(""); }} icon={<Plus size={13} />}>
            接入网关
          </DccButton>
        </div>
      </div>

      {notice && <p role="status" className="text-emerald-300">{notice}</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}

      {showPrices && kind === "image" && (
        <PriceQuickConfig
          models={list}
          onCancel={() => setShowPrices(false)}
          onSaved={(count) => {
            setShowPrices(false);
            setNotice(`已保存 ${count} 个模型的实际售价`);
            router.refresh();
          }}
        />
      )}

      {adding && (
        <section className={panel} aria-label="接入网关">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">连接网关并选择模型</h3>
            <DccButton variant="ghost" onClick={() => setAdding(false)} disabled={saving}>关闭</DccButton>
          </div>
          <form onSubmit={addGateway} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={subtle}>网关地址
                <input type="url" value={baseUrl} required maxLength={512} onChange={(e) => { setBaseUrl(e.target.value); setCatalog(null); }}
                  placeholder="https://gateway.example.com/v1" className={field} />
              </label>
              <label className={subtle}>API Key
                <input type="password" autoComplete="new-password" value={apiKey} required maxLength={2048}
                  onChange={(e) => { setApiKey(e.target.value); setCatalog(null); }} className={field} />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className={subtle}>计费归属
                <select value={billingOwner} onChange={(e) => setBillingOwner(e.target.value as BillingOwner)} className={field}>
                  <option value="provider">{BILLING_OWNER_LABELS.provider}</option>
                  <option value="customer">{BILLING_OWNER_LABELS.customer}</option>
                </select>
              </label>
              <label className={subtle}>调用方式
                <select value={deliveryMode} onChange={(e) => setDeliveryMode(e.target.value as DeliveryMode)} className={field}>
                  <option value="direct">{DELIVERY_MODE_LABELS.direct}</option>
                  <option value="proxy">{DELIVERY_MODE_LABELS.proxy}</option>
                </select>
              </label>
              {kind === "image" && (
                <label className={subtle}>默认实际售价（元 / 张）
                  <input type="number" min="0" max="100000" step="0.0001" value={pricePerImageYuan}
                    onChange={(e) => setPricePerImageYuan(e.target.value)} placeholder="选填" className={field} />
                </label>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <DccButton type="button" variant="secondary" loading={loading} disabled={!baseUrl.trim() || !apiKey}
                onClick={() => void discover()} icon={<RefreshCw size={12} />}>测试连接并获取目录</DccButton>
              {catalog && <span className={subtle}>目录共 {catalog.length} 个模型</span>}
            </div>
            {catalog && catalog.length > 0 && (
              <ul className="max-h-[320px] overflow-auto divide-y divide-[var(--kada-border)] rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)]">
                {catalog.map((m) => {
                  const existing = models.find((x) => x.kind === kind && x.modelId === m.id);
                  return (
                    <li key={m.id} className="flex items-start justify-between gap-3 p-2.5">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                        <input type="checkbox" className="mt-1 accent-[var(--kada-amber)]" checked={Boolean(choices[m.id])}
                          onChange={(e) => setChoices((prev) => ({ ...prev, [m.id]: e.target.checked }))} />
                        <span className="min-w-0">
                          <span className="block break-all text-[12px] font-medium">{m.name || m.id}</span>
                          {m.name && m.name !== m.id && <span className={`block break-all text-[11px] ${subtle}`}>{m.id}</span>}
                          {existing?.officialPriceMicroCny != null && (
                            <span className={`mt-1 block text-[11px] text-amber-300`}>
                              官方参考价 {formatOfficialPrice(existing.officialPriceMicroCny, existing.officialPriceUnit)}
                            </span>
                          )}
                          {existing && (
                            <span className="mt-1 block text-[11px] text-amber-300">
                              已有模型 · 将添加为第 {existing.connections.length + 1} 条连接
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {catalog && catalog.length === 0 && <p className={subtle}>这个网关没有返回可用模型。</p>}
            <div className="flex justify-end">
              <DccButton type="submit" variant="accent" loading={saving} disabled={!catalog || catalog.length === 0}>
                接入所选模型
              </DccButton>
            </div>
          </form>
        </section>
      )}

      {list.length === 0 && !adding && (
        <div className={`${panel} text-sm ${subtle}`}>还没有配置{kind === "image" ? "生图模型" : "视觉助手"}。点击「接入网关」开始。</div>
      )}

      {list.map((model) => {
        const enabledConns = model.connections.filter((c) => c.enabled);
        const cooling = enabledConns.filter((c) => c.cooldownUntil && c.cooldownUntil > Date.now()).length;
        const normal = enabledConns.filter((c) => !(c.cooldownUntil && c.cooldownUntil > Date.now()) && !c.lastError).length;
        const result = testResult[model.id];
        const editingConn = connForm && connForm.id;
        return (
          <section key={model.id} className={panel}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="break-words text-sm font-semibold">{model.name}</h3>
                  <span className={model.enabled ? "text-[11px] text-emerald-300" : `text-[11px] ${subtle}`}>{model.enabled ? "已启用" : "已停用"}</span>
                  <span className="rounded-[2px] border border-[var(--kada-border)] px-1.5 py-0.5 text-[10px] text-[var(--kada-text-secondary)]">{model.modelId}</span>
                </div>
                <p className={`mt-1 text-[11px] ${subtle}`}>{PURPOSE[model.kind]}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className={metaChip}>{model.connections.length} 条连接 · {normal} 正常{cooling > 0 ? ` · ${cooling} 冷却中` : ""}</span>
                  <span className={metaChip}>{BILLING_OWNER_LABELS[model.billingOwner ?? "provider"]}</span>
                  {model.kind === "image" && <span className={metaChip}>实际 {formatModelImagePrice(model.pricePerImageMicroCny) || "未设单价"}</span>}
                  {model.kind === "image" && (
                    <span className={metaChip}>
                      {model.officialPriceMicroCny != null
                        ? `官方 ${formatOfficialPrice(model.officialPriceMicroCny, model.officialPriceUnit)}`
                        : "官方价未录入"}
                    </span>
                  )}
                  {model.kind === "image" && <span className={metaChip}>{DELIVERY_MODE_LABELS[model.deliveryMode ?? "direct"]}</span>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <DccButton size="xs" variant="secondary" onClick={() => setOpenModels((prev) => ({ ...prev, [model.id]: !prev[model.id] }))}>
                  {openModels[model.id] ? "收起" : "管理连接"}
                </DccButton>
              </div>
            </div>
            {result && (
              <p role="status" className={`mt-2 text-[11px] ${result.ok ? "text-emerald-300" : "text-rose-300"}`}>
                {result.ok ? (result.message || "测试通过") : (result.error || "测试失败")}
              </p>
            )}

            {openModels[model.id] && (<>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <DccButton size="xs" variant="secondary" loading={testingKey === model.id} onClick={() => void testModel(model)}>测试模型</DccButton>
              <DccButton size="xs" onClick={() => void toggleModel(model)}>{model.enabled ? "停用" : "启用"}</DccButton>
              <DccButton size="xs" variant="ghost" icon={<Trash2 className="h-3 w-3" />} onClick={() => void deleteModel(model)}>删除模型</DccButton>
            </div>
            <div className="mt-3 space-y-1.5">
              {model.connections.length === 0 && <p className={`text-[11px] ${subtle}`}>暂无网关连接，请添加连接。</p>}
              {model.connections.map((conn, index) => {
                const status = connectionStatus(conn);
                const connResult = testResult[conn.id];
                return (
                  <div key={conn.id} className="rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`text-[11px] ${subtle}`}>#{index + 1}</span>
                          <span className="break-all text-[12px]">{conn.baseUrl}</span>
                          <span className={`text-[11px] ${status.className}`}>{status.text}</span>
                        </div>
                        <div className={`mt-0.5 flex flex-wrap gap-2 text-[10.5px] ${subtle}`}>
                          <span>Key 已加密保存</span>
                          <span>并发上限 {conn.maxConcurrency ?? "全局默认"}</span>
                          {conn.lastLatencyMs != null && <span>延迟 {conn.lastLatencyMs}ms</span>}
                          {conn.lastError && <span className="text-rose-300">{conn.lastError}</span>}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <DccButton size="xs" variant="secondary" loading={testingKey === conn.id}
                          onClick={() => void testConnection(conn.id, { connectionId: conn.id, modelId: model.modelId })}>测试连接</DccButton>
                        <DccButton size="xs" variant="secondary" onClick={() => {
                          setConnModelId(model.id);
                          setConnForm({ id: conn.id, baseUrl: conn.baseUrl, apiKey: "", maxConcurrency: conn.maxConcurrency != null ? String(conn.maxConcurrency) : "" });
                          setError("");
                        }}>编辑</DccButton>
                        <DccButton size="xs" variant="ghost" icon={<Trash2 className="h-3 w-3" />} onClick={() => void deleteConnection(conn.id)}>删除</DccButton>
                      </div>
                    </div>
                    {connResult && (
                      <p className={`mt-1.5 text-[11px] ${connResult.ok ? "text-emerald-300" : "text-rose-300"}`}>
                        {connResult.ok ? (connResult.message || "测试通过") : (connResult.error || "测试失败")}
                      </p>
                    )}
                  </div>
                );
              })}
              {editingConn && connForm && connForm.id && model.connections.some((c) => c.id === connForm.id) && (
                <ConnectionForm form={connForm} setForm={setConnForm} busy={connBusy} onSubmit={saveConnection} onCancel={() => setConnForm(null)} editing />
              )}
              <div className="flex flex-wrap items-center gap-2">
                <DccButton size="xs" variant="secondary" icon={<Plus className="h-3 w-3" />} onClick={() => {
                  setConnModelId(model.id);
                  setConnForm({ ...EMPTY_CONN });
                  setError("");
                }}>添加连接</DccButton>
                {connForm && !connForm.id && connModelId === model.id && (
                  <span className={`text-[11px] ${subtle}`}>可在下方填写新的网关地址和 Key</span>
                )}
              </div>
              {connForm && !connForm.id && connModelId === model.id && (
                <ConnectionForm form={connForm} setForm={setConnForm} busy={connBusy} onSubmit={saveConnection} onCancel={() => setConnForm(null)} editing={false} />
              )}
            </div>

            <details className="mt-2">
              <summary className={`w-fit cursor-pointer text-[11px] ${subtle}`}>编辑模型名称、计费与启用状态</summary>
              <div className="mt-2 border-t border-[var(--kada-border)] pt-3"><ModelEditor model={model} edition={edition} /></div>
            </details>
            </>)}
          </section>
        );
      })}
    </div>
  );
}

function ConnectionForm({ form, setForm, busy, onSubmit, onCancel, editing }: {
  form: ConnForm; setForm: (next: ConnForm) => void; busy: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void; onCancel: () => void; editing: boolean;
}) {
  return (
    <form onSubmit={onSubmit} className="rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-2.5">
      <div className="grid gap-2 sm:grid-cols-3">
        <label className={`text-[11px] ${subtle}`}>Base URL
          <input type="url" required maxLength={512} value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
            placeholder="https://gateway.example.com/v1" className={field} />
        </label>
        <label className={`text-[11px] ${subtle}`}>API Key
          <input type="password" autoComplete="new-password" required={!editing} maxLength={2048} value={form.apiKey}
            onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
            placeholder={editing ? "留空保留原 Key" : "请输入 API Key"} className={field} />
        </label>
        <label className={`text-[11px] ${subtle}`}>并发上限
          <input type="number" min="1" max="100" step="1" value={form.maxConcurrency}
            onChange={(e) => setForm({ ...form, maxConcurrency: e.target.value })}
            placeholder="留空用全局默认" className={field} />
        </label>
      </div>
      {editing && <p className={`mt-1 text-[10.5px] ${subtle}`}>更换上游地址时必须填写新地址对应的 API Key。</p>}
      <div className="mt-2 flex justify-end gap-1.5">
        <DccButton type="button" size="xs" variant="ghost" onClick={onCancel} disabled={busy}>取消</DccButton>
        <DccButton type="submit" size="xs" variant="accent" loading={busy}>{editing ? "保存连接" : "添加连接"}</DccButton>
      </div>
    </form>
  );
}

"use client";

import { useEffect, useState, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { postJson, sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedModel, ModelKind } from "@/lib/server/models";
import { BILLING_OWNER_LABELS, DELIVERY_MODE_LABELS, type BillingOwner, type DeliveryMode } from "@/types/billing";
import type { GatewayModel } from "@/types/gateway";
import { formatModelImagePrice } from "@/lib/model-routing";
import { formatOfficialPrice } from "@/lib/model-price";

const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4 sm:p-5";
const subtle = "text-[var(--kada-text-secondary)]";
const field = "kada-account-input mt-1.5 block w-full";

async function jsonResult<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || "操作失败，请重试");
  return data as T;
}

export function GatewayConnectPanel({
  mode, connectionId, models, kind, onCancel, onSaved,
}: {
  mode: "new" | "existing";
  connectionId?: string;
  models: ManagedModel[];
  kind: ModelKind;
  onCancel: () => void;
  onSaved: (count: number) => void;
}) {
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [catalog, setCatalog] = useState<GatewayModel[] | null>(null);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  const [billingOwner, setBillingOwner] = useState<BillingOwner>("provider");
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>("direct");
  const [pricePerImageYuan, setPricePerImageYuan] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function discover(payload: Record<string, unknown>) {
    setLoading(true);
    setError("");
    try {
      const data = await jsonResult<{ models: GatewayModel[] }>(await sessionFetch("/api/admin/models/discover", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      }));
      setCatalog(data.models);
      setChoices({});
    } catch (err) {
      setCatalog(null);
      setError(err instanceof Error ? err.message : "无法获取模型目录");
    } finally {
      setLoading(false);
    }
  }

  // Existing connections can fetch their catalog immediately using the saved key.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (mode === "existing" && connectionId) void discover({ connectionId });
  }, [mode, connectionId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selected = (catalog ?? []).filter((m) => choices[m.id]);
    if (selected.length === 0) { setError("请先选择要接入的模型"); return; }
    setSaving(true);
    setError("");
    try {
      await postJson("/api/admin/models", "POST", {
        ...(mode === "existing" ? { connectionId } : { baseUrl: baseUrl.trim(), apiKey }),
        billingOwner, deliveryMode,
        pricePerImageYuan: pricePerImageYuan.trim(),
        models: selected.map((m) => ({
          modelId: m.id, name: (m.name || m.id).slice(0, 100), kind,
          imageSizes: kind === "image" ? m.sizes : undefined,
        })),
      });
      onSaved(selected.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "接入失败");
    } finally {
      setSaving(false);
    }
  }

  const visible = (catalog ?? []).filter((m) => {
    const query = search.trim().toLowerCase();
    return !query || m.id.toLowerCase().includes(query) || (m.name || "").toLowerCase().includes(query);
  });

  return (
    <section className={panel} aria-label={mode === "new" ? "接入网关" : "给网关添加模型"}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{mode === "new" ? "接入网关" : "给这个网关添加模型"}</h3>
          <p className={`mt-1 text-xs ${subtle}`}>
            {mode === "new" ? "先填入网关地址和 API Key，获取它提供的模型后再选择要接入的模型。" : "直接读取这个网关可用的模型；已有模型会作为新连接加入。"}
          </p>
        </div>
        <DccButton variant="ghost" onClick={onCancel} disabled={saving}>关闭</DccButton>
      </div>
      <form onSubmit={submit} className="space-y-3">
        {mode === "new" && (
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
        )}
        {mode === "new" && (
          <div className="flex flex-wrap items-center gap-2">
            <DccButton type="button" variant="secondary" loading={loading} disabled={!baseUrl.trim() || !apiKey}
              onClick={() => void discover({ baseUrl: baseUrl.trim(), apiKey })} icon={<RefreshCw size={12} />}>
              {catalog ? "重新测试并获取模型" : "测试连接并获取模型"}
            </DccButton>
            {catalog && <span className={subtle}>目录共 {catalog.length} 个模型</span>}
          </div>
        )}
        {mode === "existing" && loading && <p role="status" className={subtle}>正在读取这个网关的可用模型…</p>}
        {error && <p role="alert" className="text-rose-300">{error}</p>}

        {catalog && (
          <>
            <div className="grid gap-3 rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-3 sm:grid-cols-3">
              <label className={`text-[11px] ${subtle}`}>计费归属
                <select value={billingOwner} onChange={(e) => setBillingOwner(e.target.value as BillingOwner)} className={field}>
                  <option value="provider">{BILLING_OWNER_LABELS.provider}</option>
                  <option value="customer">{BILLING_OWNER_LABELS.customer}</option>
                </select>
              </label>
              <label className={`text-[11px] ${subtle}`}>调用方式
                <select value={deliveryMode} onChange={(e) => setDeliveryMode(e.target.value as DeliveryMode)} className={field}>
                  <option value="direct">{DELIVERY_MODE_LABELS.direct}</option>
                  <option value="proxy">{DELIVERY_MODE_LABELS.proxy}</option>
                </select>
              </label>
              {kind === "image" && (
                <label className={`text-[11px] ${subtle}`}>默认实际售价（元 / 张）
                  <input type="number" min="0" max="100000" step="0.0001" value={pricePerImageYuan}
                    onChange={(e) => setPricePerImageYuan(e.target.value)} placeholder="选填，接入后可单独调整" className={field} />
                </label>
              )}
            </div>
            <input type="search" aria-label="搜索可用模型" className={field} placeholder="搜索模型名称或 ID"
              value={search} onChange={(e) => setSearch(e.target.value)} />
            {catalog.length === 0 && <p className={subtle}>这个网关没有返回可用模型。</p>}
            {catalog.length > 0 && visible.length === 0 && <p className={subtle}>没有符合搜索条件的模型。</p>}
            {visible.length > 0 && (
              <ul className="max-h-[320px] overflow-auto divide-y divide-[var(--kada-border)] rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)]">
                {visible.map((m) => {
                  const existing = models.find((x) => x.kind === kind && x.modelId === m.id);
                  const official = existing?.officialPriceMicroCny != null
                    ? formatOfficialPrice(existing.officialPriceMicroCny, existing.officialPriceUnit) : "";
                  const actual = formatModelImagePrice(existing?.pricePerImageMicroCny);
                  return (
                    <li key={m.id} className="flex items-start justify-between gap-3 p-2.5">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                        <input type="checkbox" className="mt-1 accent-[var(--kada-amber)]" checked={Boolean(choices[m.id])}
                          onChange={(e) => setChoices((prev) => ({ ...prev, [m.id]: e.target.checked }))} />
                        <span className="min-w-0">
                          <span className="block break-all text-[12px] font-medium">{m.name || m.id}</span>
                          {m.name && m.name !== m.id && <span className={`block break-all text-[11px] ${subtle}`}>{m.id}</span>}
                          {existing && (
                            <span className="mt-1 block text-[11px] text-amber-300">
                              已有模型 · 将添加为第 {existing.connections.length + 1} 条连接
                              {official ? ` · 官方参考价 ${official}` : ""}
                              {actual ? ` · 实际 ${actual}` : ""}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`text-[11px] ${subtle}`}>
            {catalog ? `已选择 ${Object.values(choices).filter(Boolean).length} 个模型` : mode === "new" ? "先获取模型目录" : ""}
          </span>
          <DccButton type="submit" variant="accent" loading={saving} disabled={!catalog || catalog.length === 0}>
            接入所选模型
          </DccButton>
        </div>
      </form>
    </section>
  );
}

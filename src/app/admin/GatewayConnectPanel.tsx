"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedGateway } from "@/lib/server/gateways";
import type { ManagedModel, ModelKind } from "@/lib/server/models";
import { BILLING_OWNER_LABELS, DELIVERY_MODE_LABELS, type BillingOwner, type DeliveryMode } from "@/types/billing";
import type { GatewayModel } from "@/types/gateway";
import { formatModelImagePrice } from "@/lib/model-routing";

const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4 sm:p-5";
const subtle = "text-[var(--kada-text-secondary)]";
const field = "kada-account-input mt-1 block w-full";

async function jsonResult<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || "操作失败，请重试");
  return data as T;
}

function countKeyLines(raw: string): number {
  return raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).length;
}

export function GatewayConnectPanel({
  mode, gateway, models, kind, onCancel, onSaved,
}: {
  mode: "new" | "existing";
  gateway?: ManagedGateway;
  models: ManagedModel[];
  kind: ModelKind;
  onCancel: () => void;
  onSaved: (summary: string) => void;
}) {
  const [gatewayName, setGatewayName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKeysText, setApiKeysText] = useState("");
  const [selectedKeyIds, setSelectedKeyIds] = useState<Record<string, boolean>>(() =>
    Object.fromEntries((gateway?.keys ?? []).filter((k) => k.enabled === 1).map((k) => [k.id, true])),
  );
  const [catalog, setCatalog] = useState<GatewayModel[] | null>(null);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  const [billingOwner, setBillingOwner] = useState<BillingOwner>("provider");
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>("direct");
  const [costPerImageYuan, setCostPerImageYuan] = useState("");
  const [pricePerImageYuan, setPricePerImageYuan] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const existingById = useMemo(
    () => new Map(models.filter((m) => m.kind === kind).map((m) => [m.modelId, m])),
    [models, kind],
  );

  async function discover(payload: Record<string, unknown>) {
    setLoading(true);
    setError("");
    try {
      const data = await jsonResult<{ models: GatewayModel[] }>(await sessionFetch("/api/admin/models/discover", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      }));
      setCatalog(data.models);
      // 规则：自动默认勾选当前列表里已有的同名模型（未完全挂入的），新模型按需勾选。
      const autoChoices: Record<string, boolean> = {};
      for (const m of data.models) {
        const existing = existingById.get(m.id);
        if (!existing) continue;
        if (mode === "existing" && gateway) {
          const activeKeys = gateway.keys.filter((k) => selectedKeyIds[k.id] ?? k.enabled === 1);
          const alreadyBoundAll = activeKeys.length > 0 && activeKeys.every(
            (k) => existing.connections.some((c) => c.gatewayKeyId === k.id),
          );
          if (!alreadyBoundAll) autoChoices[m.id] = true;
        } else {
          autoChoices[m.id] = true;
        }
      }
      setChoices(autoChoices);
    } catch (err) {
      setCatalog(null);
      setError(err instanceof Error ? err.message : "无法获取模型目录");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (mode === "existing" && gateway) void discover({ gatewayId: gateway.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, gateway?.id]);

  const { matchedExisting, freshModels } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched: Array<{ item: GatewayModel; existing: ManagedModel }> = [];
    const fresh: GatewayModel[] = [];
    for (const item of catalog ?? []) {
      if (q && !item.id.toLowerCase().includes(q) && !(item.name || "").toLowerCase().includes(q)) continue;
      const existing = existingById.get(item.id);
      if (existing) matched.push({ item, existing });
      else fresh.push(item);
    }
    fresh.sort((a, b) => {
      const scoreA = a.suggestedUse === kind ? 0 : 1;
      const scoreB = b.suggestedUse === kind ? 0 : 1;
      return scoreA - scoreB || a.id.localeCompare(b.id);
    });
    return { matchedExisting: matched, freshModels: fresh };
  }, [catalog, existingById, kind, search]);

  const pickedList = (catalog ?? []).filter((m) => choices[m.id]);
  const pickedExistingCount = pickedList.filter((m) => existingById.has(m.id)).length;
  const pickedNewCount = pickedList.length - pickedExistingCount;
  const activeKeyIds = gateway ? gateway.keys.filter((k) => selectedKeyIds[k.id]).map((k) => k.id) : [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pickedList.length === 0) { setError("请至少勾选 1 个要聚合或新增的模型"); return; }
    if (mode === "existing" && activeKeyIds.length === 0) { setError("请至少勾选 1 把要使用的 Key"); return; }
    setSaving(true);
    setError("");
    try {
      const res = await jsonResult<{ createdModels?: number; addedConnections?: number; keyCount?: number }>(
        await sessionFetch("/api/admin/models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(mode === "existing" && gateway
              ? { gatewayId: gateway.id, gatewayKeyIds: activeKeyIds }
              : { gatewayName: gatewayName.trim(), baseUrl: baseUrl.trim(), apiKeysText }),
            billingOwner,
            deliveryMode,
            costPerImageYuan: costPerImageYuan.trim(),
            pricePerImageYuan: pricePerImageYuan.trim(),
            models: pickedList.map((m) => ({
              modelId: m.id, name: (m.name || m.id).slice(0, 100), kind,
              imageSizes: kind === "image" ? m.sizes : undefined,
            })),
          }),
        }),
      );
      const created = res.createdModels ?? 0;
      const conns = res.addedConnections ?? 0;
      onSaved(`已接入 ${created} 个新模型，新增 ${conns} 条通道（${res.keyCount ?? 1} 把 Key）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "接入失败");
    } finally { setSaving(false); }
  }

  return (
    <section className={panel} aria-label={mode === "new" ? "接入网关与密钥" : "从网关拉取并聚合模型"}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">
            {mode === "new" ? "接入网关 / 批量添加 Key" : `从「${gateway?.name}」拉取并聚合模型`}
          </h3>
          <p className={`mt-1 text-xs ${subtle}`}>
            {mode === "new"
              ? "可一次粘贴多把 API Key（每行一把，也支持 备注=sk-xxx）；测通后会自动勾选列表里已有的同名模型一键聚合。"
              : "已自动勾选当前列表里尚未挂入该网关的同名模型；其他新模型按需勾选即可。"}
          </p>
        </div>
        <DccButton variant="ghost" size="xs" onClick={onCancel} disabled={saving}>关闭</DccButton>
      </div>

      <form onSubmit={submit} className="space-y-3">
        {mode === "new" && (
          <div className="space-y-2.5">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className={`text-xs ${subtle}`}>网关名称（选填，用于列表区分）
                <input type="text" maxLength={60} value={gatewayName}
                  onChange={(e) => setGatewayName(e.target.value)}
                  placeholder="例如：CentOS 主站 / 备用中转" className={field} />
              </label>
              <label className={`text-xs ${subtle}`}>网关地址
                <input type="url" value={baseUrl} required maxLength={512}
                  onChange={(e) => { setBaseUrl(e.target.value); setCatalog(null); }}
                  placeholder="https://gateway.example.com/v1" className={field} />
              </label>
            </div>
            <label className={`block text-xs ${subtle}`}>
              API Key（支持多行粘贴多把 Key 一起扩容，每行一把，可选 <span className="dcc-mono">备注=sk-xxx</span>）
              <textarea
                rows={2}
                required
                value={apiKeysText}
                onChange={(e) => { setApiKeysText(e.target.value); setCatalog(null); }}
                placeholder={"sk-xxxx\n扩容Key2=sk-yyyy"}
                className={`${field} font-mono text-xs`}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <DccButton type="button" variant="secondary" loading={loading}
                disabled={!baseUrl.trim() || countKeyLines(apiKeysText) === 0}
                onClick={() => void discover({ baseUrl: baseUrl.trim(), apiKeysText })} icon={<RefreshCw size={12} />}>
                {catalog ? "重新测试并获取模型" : "测试连接并获取模型"}
              </DccButton>
              {countKeyLines(apiKeysText) > 1 && (
                <span className="text-xs text-amber-300">已识别 {countKeyLines(apiKeysText)} 把 Key，接入后将同时挂入所选模型并自动轮询</span>
              )}
              {catalog && <span className={`text-xs ${subtle}`}>目录共 {catalog.length} 个模型</span>}
            </div>
          </div>
        )}

        {mode === "existing" && gateway && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] px-3 py-2 text-xs">
              <span className={subtle}>挂入以下 Key：</span>
              {gateway.keys.map((k) => (
                <label key={k.id} className="inline-flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" className="accent-[var(--kada-amber)]"
                    checked={Boolean(selectedKeyIds[k.id])}
                    onChange={(e) => setSelectedKeyIds((prev) => ({ ...prev, [k.id]: e.target.checked }))} />
                  <span>{k.label || k.keyHint}</span>
                  <span className={`dcc-mono text-[10.5px] ${subtle}`}>{k.keyHint}</span>
                </label>
              ))}
            </div>
            {loading && <p role="status" className={`text-xs ${subtle}`}>正在读取该网关的可用模型…</p>}
          </div>
        )}

        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}

        {catalog && (
          <>
            <div className="grid gap-2.5 rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-3 sm:grid-cols-4">
              {kind === "image" && (
                <label className={`text-[11px] ${subtle}`}>此网关进价（元 / 张，选填）
                  <input type="number" min="0" max="100000" step="0.0001" value={costPerImageYuan}
                    onChange={(e) => setCostPerImageYuan(e.target.value)} placeholder="用于对比 & 低价优先" className={field} />
                </label>
              )}
              {kind === "image" && (
                <label className={`text-[11px] ${subtle}`}>新模型默认售价（元 / 张）
                  <input type="number" min="0" max="100000" step="0.0001" value={pricePerImageYuan}
                    onChange={(e) => setPricePerImageYuan(e.target.value)} placeholder="仅影响新增模型" className={field} />
                </label>
              )}
              <label className={`text-[11px] ${subtle}`}>计费归属（新模型）
                <select value={billingOwner} onChange={(e) => setBillingOwner(e.target.value as BillingOwner)} className={field}>
                  <option value="provider">{BILLING_OWNER_LABELS.provider}</option>
                  <option value="customer">{BILLING_OWNER_LABELS.customer}</option>
                </select>
              </label>
              <label className={`text-[11px] ${subtle}`}>调用方式（新模型）
                <select value={deliveryMode} onChange={(e) => setDeliveryMode(e.target.value as DeliveryMode)} className={field}>
                  <option value="direct">{DELIVERY_MODE_LABELS.direct}</option>
                  <option value="proxy">{DELIVERY_MODE_LABELS.proxy}</option>
                </select>
              </label>
            </div>

            <input type="search" aria-label="搜索可用模型" className={field} placeholder="搜索模型名称或 ID"
              value={search} onChange={(e) => setSearch(e.target.value)} />

            {matchedExisting.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-amber-300">
                    可聚合到已有模型（{matchedExisting.length} 个 · 默认已勾选）
                  </span>
                  <div className="flex gap-2">
                    <button type="button" className="text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"
                      onClick={() => setChoices((prev) => ({ ...prev, ...Object.fromEntries(matchedExisting.map(({ item }) => [item.id, true])) }))}>
                      全选已有
                    </button>
                    <button type="button" className="text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"
                      onClick={() => setChoices((prev) => ({ ...prev, ...Object.fromEntries(matchedExisting.map(({ item }) => [item.id, false])) }))}>
                      取消已有
                    </button>
                  </div>
                </div>
                <ul className="max-h-52 overflow-auto divide-y divide-[var(--kada-border)] rounded-[2px] border border-[var(--kada-amber)]/40 bg-[var(--kada-recessed)]">
                  {matchedExisting.map(({ item, existing }) => {
                    const actual = formatModelImagePrice(existing.pricePerImageMicroCny);
                    const minCost = existing.connections
                      .map((c) => c.costPerImageMicroCny)
                      .filter((v): v is number => v != null)
                      .sort((a, b) => a - b)[0];
                    return (
                      <li key={item.id} className="p-2.5">
                        <label className="flex cursor-pointer items-start gap-2">
                          <input type="checkbox" className="mt-1 accent-[var(--kada-amber)]" checked={Boolean(choices[item.id])}
                            onChange={(e) => setChoices((prev) => ({ ...prev, [item.id]: e.target.checked }))} />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2 text-xs font-medium">
                              <span>{existing.name}</span>
                              <span className={`dcc-mono text-[11px] font-normal ${subtle}`}>{item.id}</span>
                            </span>
                            <span className={`mt-0.5 block text-[11px] ${subtle}`}>
                              当前已有 {existing.connections.length} 条通道
                              {minCost != null ? ` · 最低进价 ${formatModelImagePrice(minCost)}` : ""}
                              {actual ? ` · 售价 ${actual}` : ""}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {freshModels.length > 0 && (
              <div className="space-y-1.5">
                <span className={`block text-[11px] font-medium ${subtle}`}>
                  网关提供的新模型（{freshModels.length} 个 · 按需勾选）
                </span>
                <ul className="max-h-56 overflow-auto divide-y divide-[var(--kada-border)] rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)]">
                  {freshModels.map((item) => (
                    <li key={item.id} className="p-2.5">
                      <label className="flex cursor-pointer items-start gap-2">
                        <input type="checkbox" className="mt-1 accent-[var(--kada-amber)]" checked={Boolean(choices[item.id])}
                          onChange={(e) => setChoices((prev) => ({ ...prev, [item.id]: e.target.checked }))} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2 text-xs font-medium">
                            <span>{item.name || item.id}</span>
                            {item.suggestedUse === kind && (
                              <span className="rounded-[2px] border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">推荐</span>
                            )}
                          </span>
                          {item.name && item.name !== item.id && (
                            <span className={`block break-all text-[11px] ${subtle}`}>{item.id}</span>
                          )}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {catalog.length > 0 && matchedExisting.length === 0 && freshModels.length === 0 && (
              <p className={`text-xs ${subtle}`}>没有符合搜索条件的模型。</p>
            )}
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className={`text-xs ${subtle}`}>
            {catalog
              ? `已选：聚合 ${pickedExistingCount} 个已有模型 + 新增 ${pickedNewCount} 个模型`
              : mode === "new" ? "先测试连接并获取模型目录" : ""}
          </span>
          <DccButton type="submit" variant="accent" loading={saving} disabled={!catalog || pickedList.length === 0}>
            确认接入{pickedList.length > 0 ? `（${pickedList.length}）` : ""}
          </DccButton>
        </div>
      </form>
    </section>
  );
}

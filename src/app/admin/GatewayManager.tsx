"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { postJson, sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedModel, ModelKind } from "@/lib/server/models";
import type { AppEdition } from "@/lib/edition";
import {
  BILLING_OWNER_LABELS,
  DELIVERY_MODE_LABELS,
  type BillingOwner,
  type DeliveryMode,
} from "@/types/billing";
import type { GatewayModel } from "@/types/gateway";
import { ModelEditor } from "./AdminForms";

interface Connection {
  id: string;
  baseUrl: string;
  models: ManagedModel[];
}

type ConnectionInput = { connectionId: string } | { baseUrl: string; apiKey: string };
type Directory = { models: GatewayModel[]; error?: string };
type CatalogFilter = "all" | "unregistered" | "image" | "agent";

const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4 sm:p-5";
const subtle = "text-[var(--kada-text-secondary)]";
const field = "kada-account-input mt-1.5 block w-full";
const kindLabel = { image: "生图", agent: "视觉助手" } as const;
const imageChoice = <option value="image">生图</option>;
const agentChoice = <option value="agent">视觉助手</option>;
const filterLabels: Record<CatalogFilter, string> = {
  all: "全部",
  unregistered: "未接入",
  image: "可生图",
  agent: "可做助手",
};
function chipClass(active: boolean) {
  return `rounded-[2px] border px-2 py-1 text-[11px] transition-colors ${
    active
      ? "border-[var(--kada-amber)] text-[var(--kada-amber)]"
      : "border-[var(--kada-border)] text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"
  }`;
}

function ModelSpecs({ model }: { model: GatewayModel }) {
  const details = [
    model.contextWindow && `上下文 ${model.contextWindow.toLocaleString("zh-CN")} Token`,
    model.maxInputTokens && `最大输入 ${model.maxInputTokens.toLocaleString("zh-CN")} Token`,
    model.maxOutputTokens && `最大输出 ${model.maxOutputTokens.toLocaleString("zh-CN")} Token`,
    model.inputModalities && `输入 ${model.inputModalities.join(" / ")}`,
    model.outputModalities && `输出 ${model.outputModalities.join(" / ")}`,
    model.sizes && `图片尺寸 ${model.sizes.join(" / ")}`,
    model.endpoints && `接口 ${model.endpoints.join(" / ")}`,
    model.parameters && `参数 ${model.parameters.join(" / ")}`,
  ].filter(Boolean);
  const unspecified = [
    !model.contextWindow && "上下文",
    !model.inputModalities && !model.outputModalities && "模态",
    model.suggestedUse !== "agent" && !model.sizes && "尺寸",
  ].filter(Boolean);
  return (
    <div className={`mt-1 space-y-0.5 break-words text-[11px] ${subtle}`}>
      {details.length > 0 && <p>{details.join(" · ")}</p>}
      {unspecified.length > 0 && <p>目录未提供{unspecified.join("、")}规格</p>}
    </div>
  );
}

const metaChip = "rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-panel)] px-1.5 py-0.5 text-[10px] text-[var(--kada-text-secondary)]";

function formatImagePrice(microCny: number | null | undefined): string {
  if (microCny == null) return "未设单价";
  const value = microCny / 1_000_000;
  return `¥${value.toFixed(value === 0 || value >= 0.1 ? 2 : value >= 0.01 ? 3 : 4)}/张`;
}

function ModelStatus({ model, edition }: { model: ManagedModel; edition: AppEdition }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function toggle() {
    setBusy(true);
    setError("");
    try {
      await postJson("/api/admin/models", "PATCH", { id: model.id, enabled: !model.enabled });
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="border-t border-[var(--kada-border)] px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-medium">{model.name}</p>
          <p className={`mt-0.5 break-all text-[11px] ${subtle}`}>
            {kindLabel[model.kind]} · {model.modelId}
            <span className={model.enabled ? "text-emerald-300" : ""}> · {model.enabled ? "已启用" : "已停用"}</span>
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className={model.billingOwner === "provider"
              ? "rounded-[2px] border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300"
              : metaChip}>
              {BILLING_OWNER_LABELS[model.billingOwner ?? "provider"]}
            </span>
            {model.kind === "image" && (
              <span className={metaChip}>{formatImagePrice(model.pricePerImageMicroCny)}</span>
            )}
            {edition === "shiguang" && model.kind === "image" && (
              <span className={metaChip}>{DELIVERY_MODE_LABELS[model.deliveryMode ?? "proxy"]}</span>
            )}
          </div>
        </div>
        <DccButton size="xs" loading={busy} onClick={toggle} aria-label={`${model.enabled ? "停用" : "启用"} ${model.name}`}>
          {model.enabled ? "停用" : "启用"}
        </DccButton>
      </div>
      {error && <p role="alert" className="mt-2 text-rose-300">{error}</p>}
      <details className="mt-1.5">
        <summary className={`w-fit cursor-pointer text-[11px] ${subtle}`}>编辑 {model.name}</summary>
        <div className="mt-2 border-t border-[var(--kada-border)] pt-3"><ModelEditor model={model} edition={edition} /></div>
      </details>
    </li>
  );
}

export function GatewayManager({ connections, edition = "kada" }: { connections: Connection[]; edition?: AppEdition }) {
  const shiguang = edition === "shiguang";
  const router = useRouter();
  const [editor, setEditor] = useState<"new" | Connection | null>(connections.length ? null : "new");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [billingOwner, setBillingOwner] = useState<BillingOwner>("provider");
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>(shiguang ? "proxy" : "direct");
  const [pricePerImageYuan, setPricePerImageYuan] = useState("");
  const [directory, setDirectory] = useState<Directory>();
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CatalogFilter>("all");
  const [choices, setChoices] = useState<Record<string, ModelKind | "">>({});
  const [manual, setManual] = useState(false);
  const [modelId, setModelId] = useState("");
  const [manualKind, setManualKind] = useState<ModelKind>("image");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController>(null);
  const lastLookup = useRef<ConnectionInput | null>(null);
  const registered = new Set(connections.flatMap(({ models }) => models.map(({ kind, modelId }) => `${kind}:${modelId}`)));
  const currentAgent = connections.flatMap(({ models }) => models).find((model) => model.kind === "agent" && model.enabled);

  useEffect(() => () => request.current?.abort(), []);

  function resetLookup() {
    request.current?.abort();
    request.current = null;
    lastLookup.current = null;
    setDirectory(undefined);
    setSearch("");
    setFilter("all");
    setChoices({});
    setLoading(false);
    setError("");
  }

  function openEditor(target: "new" | Connection | null) {
    resetLookup();
    setBaseUrl("");
    setApiKey("");
    setBillingOwner("provider");
    setDeliveryMode(shiguang ? "proxy" : "direct");
    setPricePerImageYuan("");
    setManual(false);
    setModelId("");
    setManualKind("image");
    setNotice("");
    setEditor(target);
  }

  function credentials(): ConnectionInput | undefined {
    if (!editor) return;
    if (editor !== "new") return { connectionId: editor.id };
    if (baseUrl.trim() && apiKey.trim()) return { baseUrl: baseUrl.trim(), apiKey: apiKey.trim() };
  }

  async function discover(input: ConnectionInput, force = false) {
    if (request.current && !request.current.signal.aborted) return;
    const last = lastLookup.current;
    if (!force && last && "baseUrl" in last && "baseUrl" in input &&
      last.baseUrl === input.baseUrl && last.apiKey === input.apiKey) return;
    request.current?.abort();
    lastLookup.current = input;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    setDirectory((previous) => previous ? { ...previous, error: undefined } : previous);
    try {
      const response = await sessionFetch("/api/admin/models/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (response.ok && Array.isArray(data?.models)) {
        setDirectory({ models: data.models });
        setChoices((previous) => Object.fromEntries(
          Object.entries(previous).filter(([id]) => data.models.some((model: GatewayModel) => model.id === id)),
        ));
      } else {
        const message = data?.error || "无法获取模型目录";
        setDirectory((previous) => previous?.models.length ? { ...previous, error: message } : { models: [], error: message });
      }
    } catch {
      if (!controller.signal.aborted) {
        setDirectory((previous) => previous?.models.length
          ? { ...previous, error: "连接失败，请重试" }
          : { models: [], error: "连接失败，请重试" });
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  function autoDiscover() {
    const input = credentials();
    if (input && "baseUrl" in input && /^https?:\/\/[^\s]+$/i.test(input.baseUrl)) void discover(input);
  }

  function capabilities(model: GatewayModel) {
    const imageRegistered = registered.has(`image:${model.id}`);
    const agentRegistered = registered.has(`agent:${model.id}`);
    const inputs = model.inputModalities?.map((kind) => kind.toLowerCase());
    const outputs = model.outputModalities?.map((kind) => kind.toLowerCase());
    const imagePossible = outputs?.includes("image") ?? model.suggestedUse !== "agent";
    const agentPossible = (inputs?.includes("image") ?? true) &&
      (outputs?.includes("text") ?? model.suggestedUse !== "image");
    return {
      imageRegistered,
      agentRegistered,
      imagePossible,
      agentPossible,
      canImage: imagePossible && !imageRegistered,
      canAgent: !shiguang && agentPossible && !agentRegistered,
    };
  }

  const catalog = directory?.models ?? [];
  const query = search.trim().toLowerCase();
  const visibleModels = catalog.filter((model) => {
    if (!`${model.id} ${model.name ?? ""}`.toLowerCase().includes(query)) return false;
    if (filter === "all") return true;
    const caps = capabilities(model);
    if (filter === "unregistered") return !caps.imageRegistered && !caps.agentRegistered;
    if (filter === "image") return caps.imagePossible;
    return caps.agentPossible;
  });
  const filterCounts: Record<CatalogFilter, number> = { all: catalog.length, unregistered: 0, image: 0, agent: 0 };
  for (const model of catalog) {
    const caps = capabilities(model);
    if (!caps.imageRegistered && !caps.agentRegistered) filterCounts.unregistered += 1;
    if (caps.imagePossible) filterCounts.image += 1;
    if (caps.agentPossible) filterCounts.agent += 1;
  }

  const selected = directory?.models.flatMap((model) => {
    const kind = Object.hasOwn(choices, model.id) ? choices[model.id] : "";
    return kind ? [{ modelId: model.id, name: model.name || model.id.slice(0, 100), kind, imageSizes: model.sizes }] : [];
  }) ?? [];
  const modelSelection = manual
    ? (modelId.trim() ? [{ modelId: modelId.trim(), name: modelId.trim().slice(0, 100), kind: manualKind }] : [])
    : selected;

  function selectAllImageModels() {
    setChoices((previous) => {
      const next = { ...previous };
      for (const model of catalog) {
        if (capabilities(model).canImage) next[model.id] = "image";
      }
      return next;
    });
  }

  async function addModels(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = credentials();
    if (!input || modelSelection.length === 0) return;
    setSaving(true);
    setError("");
    try {
      await postJson("/api/admin/models", "POST", {
        ...input,
        billingOwner,
        deliveryMode: shiguang && billingOwner === "provider" ? "proxy" : deliveryMode,
        pricePerImageYuan: pricePerImageYuan.trim(),
        models: modelSelection,
      });
      openEditor(null);
      setNotice(`已接入并启用 ${modelSelection.length} 个模型`);
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "接入失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{shiguang ? "生图模型网关" : "团队模型"}</h2>
          <p className={`mt-1 ${subtle}`}>
            {connections.flatMap(({ models }) => models).filter((model) => model.kind === "image" && model.enabled).length} 个生图模型已启用
            {!shiguang && (currentAgent ? ` · 视觉助手：${currentAgent.name}` : " · 视觉助手：本地提示词编译")}
          </p>
        </div>
        <DccButton variant="accent" size="md" onClick={() => openEditor("new")} icon={<Plus size={13} />}>接入网关</DccButton>
      </div>
      {notice && <p role="status" className="text-emerald-300">{notice}</p>}
      {editor && (
        <section aria-label="选择网关模型" className={panel}>
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="min-w-0 break-all text-sm font-semibold">{editor === "new" ? "连接网关" : editor.baseUrl}</h3>
            <DccButton variant="ghost" onClick={() => openEditor(null)} disabled={saving}>关闭</DccButton>
          </div>
          <form method="post" onSubmit={addModels} className="space-y-4">
            <fieldset disabled={saving} className="space-y-4">
              {editor === "new" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className={subtle}>网关地址
                    <input type="url" autoComplete="url" value={baseUrl} required maxLength={512}
                      onChange={(event) => { resetLookup(); setBaseUrl(event.target.value); }} onBlur={autoDiscover}
                      placeholder="https://gateway.example.com/v1" className={field} />
                    <span className="mt-1 block text-[11px]">填写 OpenAI 兼容地址，通常以 /v1 结尾。</span>
                  </label>
                  <label className={subtle}>API Key
                    <input type="password" autoComplete="new-password" value={apiKey} required maxLength={2048}
                      onChange={(event) => { resetLookup(); setApiKey(event.target.value); }} onBlur={autoDiscover}
                      className={field} />
                  </label>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={subtle}>计费归属
                  <select
                    value={billingOwner}
                    onChange={(event) => {
                      const next = event.target.value as BillingOwner;
                      setBillingOwner(next);
                      if (shiguang) setDeliveryMode(next === "provider" ? "proxy" : "direct");
                    }}
                    className={field}
                  >
                    <option value="provider">{BILLING_OWNER_LABELS.provider}</option>
                    <option value="customer">{BILLING_OWNER_LABELS.customer}</option>
                  </select>
                </label>
                <label className={subtle}>单张价格（元 / 张）
                  <input
                    type="number"
                    min="0"
                    max="100000"
                    step="0.0001"
                    value={pricePerImageYuan}
                    onChange={(event) => setPricePerImageYuan(event.target.value)}
                    placeholder="选填，留空未设单价"
                    className={field}
                  />
                </label>
                {shiguang && (
                  <div className="sm:col-span-2">
                    {billingOwner === "provider" ? (
                      <p className={`text-[11px] ${subtle}`}>
                        调用方式：<span className="text-[var(--kada-text)]">{DELIVERY_MODE_LABELS.proxy}</span>（我方接口强制服务端转发，保护密钥并确保精确对账）
                      </p>
                    ) : (
                      <label className={`block ${subtle}`}>调用方式
                        <select
                          value={deliveryMode}
                          onChange={(event) => setDeliveryMode(event.target.value as DeliveryMode)}
                          className={field}
                        >
                          <option value="direct">{DELIVERY_MODE_LABELS.direct}（节省服务器带宽）</option>
                          <option value="proxy">{DELIVERY_MODE_LABELS.proxy}（保留统一记账）</option>
                        </select>
                        {deliveryMode === "direct" && (
                          <span className="mt-1 block text-[11px]">直连模式下密钥仅登录后在浏览器内存按次下发；若使用共享渠道，建议先在上游为客户签发限额子 Key。</span>
                        )}
                      </label>
                    )}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <DccButton variant="secondary" loading={loading} disabled={!credentials()} icon={<RefreshCw size={12} />}
                  onClick={() => { const input = credentials(); if (input) void discover(input, true); }}>
                  {directory ? "重新测试并刷新目录" : "测试连接并获取目录"}
                </DccButton>
                {loading && <span role="status" className={subtle}>正在查询此 Key 可用的模型…</span>}
                {!directory && !loading && editor === "new" && <span className={subtle}>填好地址和 Key 后自动查询。</span>}
                {credentials() && (
                  <label className={`inline-flex items-center gap-2 ${subtle}`}>
                    <input type="checkbox" checked={manual} onChange={(event) => setManual(event.target.checked)}
                      className="accent-[var(--kada-amber)]" /> 手动填写模型 ID
                  </label>
                )}
              </div>
              {directory?.error && <p role="alert" className="text-rose-300">{directory.error}</p>}
              {manual && (
                <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
                  <label className={subtle}>模型 ID
                    <input value={modelId} maxLength={200} required onChange={(event) => setModelId(event.target.value)} className={field} />
                  </label>
                  <label className={subtle}>用途
                    <select value={manualKind} onChange={(event) => setManualKind(event.target.value as ModelKind)} className={field}>
                      {imageChoice}{!shiguang && agentChoice}
                    </select>
                  </label>
                </div>
              )}
              {catalog.length > 0 && (
                <div>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-medium">
                      可用模型（{catalog.length}）
                      {!manual && selected.length > 0 && <span className={subtle}> · 已选 {selected.length}</span>}
                    </h4>
                    {!manual && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <DccButton size="xs" disabled={filterCounts.unregistered === 0 && !catalog.some((model) => capabilities(model).canImage)}
                          onClick={selectAllImageModels}>选择全部可生图</DccButton>
                        <DccButton size="xs" disabled={selected.length === 0} onClick={() => setChoices({})}>清空选择</DccButton>
                      </div>
                    )}
                  </div>
                  {!manual && (
                    <p className={`mb-2 ${subtle}`}>
                      {shiguang ? "选择要接入的生图模型（识别与多模态接口在下方独立配置）。" : "给要启用的模型选用途。视觉助手需要能读图片、输出文字。"}
                    </p>
                  )}
                  <input type="search" aria-label="搜索可用模型" className={`${field} mb-2`}
                    placeholder="搜索模型名称或 ID" value={search} onChange={(event) => setSearch(event.target.value)} />
                  <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="筛选可用模型">
                    {(Object.keys(filterLabels) as CatalogFilter[])
                      .filter((key) => !shiguang || key !== "agent")
                      .map((key) => (
                        <button key={key} type="button" aria-pressed={filter === key} className={chipClass(filter === key)}
                          onClick={() => setFilter(key)}>
                          {filterLabels[key]}（{filterCounts[key]}）
                        </button>
                      ))}
                  </div>
                  {visibleModels.length === 0 && <p className={subtle}>没有符合筛选条件的模型。</p>}
                  <ul className="max-h-[360px] overflow-auto divide-y divide-[var(--kada-border)] rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)]">
                    {visibleModels.map((model) => {
                      const { imageRegistered, agentRegistered, imagePossible, agentPossible, canImage, canAgent } = capabilities(model);
                      const choice = Object.hasOwn(choices, model.id) ? choices[model.id] : "";
                      return (
                        <li key={model.id} className={`flex flex-wrap items-center justify-between gap-3 p-3 ${choice && !manual ? "bg-[var(--kada-panel)]" : ""}`}>
                          <div className="min-w-0 flex-1">
                            <p className="break-all font-medium">{model.name || model.id}</p>
                            {model.name && model.name !== model.id && <p className={`break-all text-[11px] ${subtle}`}>{model.id}</p>}
                            <ModelSpecs model={model} />
                            {!imagePossible && !agentPossible && <p className={`mt-1 text-[11px] ${subtle}`}>目录标注的模态与工作台用途不匹配</p>}
                            {imageRegistered && <p className="mt-1 text-[11px] text-emerald-300">已接入生图</p>}
                            {agentRegistered && <p className="mt-1 text-[11px] text-emerald-300">已接入视觉助手</p>}
                          </div>
                          {(canImage || canAgent) && !manual && (
                            <select aria-label={`${model.id} 的用途`} className="kada-account-input w-32" value={choice}
                              onChange={(event) => setChoices((previous) => ({ ...previous, [model.id]: event.target.value as ModelKind | "" }))}>
                              <option value="">不接入</option>
                              {canImage && imageChoice}
                              {canAgent && agentChoice}
                            </select>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {directory && !directory.error && catalog.length === 0 && (
                <p className={subtle}>这个 Key 的目录为空，可勾选“手动填写模型 ID”。</p>
              )}
            </fieldset>
            {modelSelection.some(({ kind }) => kind === "agent") && currentAgent && <p className={subtle}>接入后会替换当前视觉助手「{currentAgent.name}」。</p>}
            {error && <p role="alert" className="text-rose-300">{error}</p>}
            <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] px-3 py-2">
              <span className={subtle}>
                {modelSelection.length > 0 ? `已选择 ${modelSelection.length} 个模型` : manual ? "填写模型 ID 后接入" : "选择模型用途后接入"}
              </span>
              <DccButton type="submit" variant="accent" size="md" loading={saving}
                disabled={loading || !credentials() || modelSelection.length === 0}>
                接入 {modelSelection.length > 0 ? `${modelSelection.length} 个模型` : "模型"}
              </DccButton>
            </div>
          </form>
        </section>
      )}
      {connections.map((connection) => (
        <section key={connection.id} className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
            <h3 className="min-w-0 break-all text-sm font-medium">{connection.baseUrl}</h3>
            <DccButton size="xs" onClick={() => { openEditor(connection); void discover({ connectionId: connection.id }, true); }}>
              查看可用模型
            </DccButton>
          </div>
          <ul className="rounded-[2px] border-x border-b border-[var(--kada-border)] bg-[var(--kada-recessed)]">
            {connection.models.map((model) => <ModelStatus key={model.id} model={model} edition={edition} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, RefreshCw, Search, XCircle } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { sessionFetch } from "@/lib/authenticated-fetch";

async function sendAdminJson<T>(url: string, method: "POST" | "PUT", body: Record<string, unknown>): Promise<T> {
  const response = await sessionFetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error((data as { error?: string } | null)?.error || `请求失败（HTTP ${response.status}）`);
  }
  return data as T;
}
import {
  BILLING_OWNER_LABELS,
  type BillingOwner,
  type ManagedServiceConfig,
  type ReasoningEffortOption,
  type ServiceConfigSource,
  type ServiceKey,
} from "@/types/billing";
import type { GatewayModel } from "@/types/gateway";

const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4 sm:p-5";
const field = "kada-account-input mt-1 block w-full";
const labelCls = "text-xs text-[var(--kada-text-secondary)]";

const SOURCE_LABELS: Readonly<Record<ServiceConfigSource, string>> = {
  db: "后台配置",
  env: "环境变量默认",
  unconfigured: "未配置",
};
const SOURCE_STYLES: Readonly<Record<ServiceConfigSource, string>> = {
  db: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  env: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  unconfigured: "border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] text-[var(--kada-text-muted)]",
};
const EFFORT_OPTIONS: readonly { value: ReasoningEffortOption; label: string }[] = [
  { value: "none", label: "关闭 (none)" },
  { value: "", label: "不传（跟随网关默认）" },
  { value: "low", label: "low" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
];

interface TestResult {
  ok: boolean;
  status?: number;
  latencyMs: number;
  model?: string;
  message: string;
}

const microToYuan = (value: number | null) => (value == null ? "" : String(value / 1_000_000));

function parseFallbacks(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,，]/)) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function ServiceCard({
  config, title, subtitle, testLabel, showMultimodalFields, onSaved,
}: {
  config: ManagedServiceConfig;
  title: string;
  subtitle: string;
  testLabel: string;
  showMultimodalFields: boolean;
  onSaved: (next: ManagedServiceConfig) => void;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(config.enabled);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [modelId, setModelId] = useState(config.modelId);
  const [fallbacksText, setFallbacksText] = useState(config.fallbackModels.join(", "));
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffortOption>(config.reasoningEffort);
  const [billingOwner, setBillingOwner] = useState<BillingOwner>(config.billingOwner);
  const [priceInputYuan, setPriceInputYuan] = useState(microToYuan(config.priceInputPerMMicroCny));
  const [priceOutputYuan, setPriceOutputYuan] = useState(microToYuan(config.priceOutputPerMMicroCny));
  const [pricePerCallYuan, setPricePerCallYuan] = useState(microToYuan(config.pricePerCallMicroCny));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  const [testResult, setTestResult] = useState<TestResult>();
  const [discovering, setDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState("");
  const [catalog, setCatalog] = useState<GatewayModel[] | null>(null);
  const [catalogQuery, setCatalogQuery] = useState("");

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFeedback(undefined);
    try {
      const payload: Record<string, unknown> = {
        serviceKey: config.serviceKey,
        enabled,
        baseUrl: baseUrl.trim(),
        modelId: modelId.trim(),
        fallbackModels: showMultimodalFields ? parseFallbacks(fallbacksText) : [],
        reasoningEffort: showMultimodalFields ? reasoningEffort : "",
        billingOwner,
        priceInputPerMYuan: priceInputYuan.trim(),
        priceOutputPerMYuan: showMultimodalFields ? priceOutputYuan.trim() : "",
        pricePerCallYuan: pricePerCallYuan.trim(),
      };
      if (apiKey.trim()) payload.apiKey = apiKey.trim();
      const res = await sendAdminJson<{ service: ManagedServiceConfig }>("/api/admin/services", "PUT", payload);
      setApiKey("");
      if (res?.service) {
        const s = res.service;
        onSaved(s);
        setEnabled(s.enabled);
        setBaseUrl(s.baseUrl);
        setModelId(s.modelId);
        setFallbacksText(s.fallbackModels.join(", "));
        setReasoningEffort(s.reasoningEffort);
        setBillingOwner(s.billingOwner);
        setPriceInputYuan(microToYuan(s.priceInputPerMMicroCny));
        setPriceOutputYuan(microToYuan(s.priceOutputPerMMicroCny));
        setPricePerCallYuan(microToYuan(s.pricePerCallMicroCny));
      }
      setFeedback({ text: "已保存", error: false });
      router.refresh();
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "保存失败", error: true });
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(undefined);
    try {
      const payload: Record<string, unknown> = {
        serviceKey: config.serviceKey,
        baseUrl: baseUrl.trim(),
        modelId: modelId.trim(),
      };
      if (apiKey.trim()) payload.apiKey = apiKey.trim();
      if (showMultimodalFields) payload.reasoningEffort = reasoningEffort;
      setTestResult(await sendAdminJson<TestResult>("/api/admin/services/test", "POST", payload));
    } catch (error) {
      setTestResult({ ok: false, latencyMs: 0, message: error instanceof Error ? error.message : "测试请求失败" });
    } finally {
      setTesting(false);
    }
  }

  async function handleDiscover() {
    const trimmedUrl = baseUrl.trim();
    const trimmedKey = apiKey.trim();
    if (!trimmedUrl) return setDiscoverError("请先填写 Base URL");
    if (!trimmedKey) return setDiscoverError("拉取模型列表请先输入 API Key（已保存的密钥不会回显）");
    setDiscovering(true);
    setDiscoverError("");
    try {
      const response = await sessionFetch("/api/admin/models/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: trimmedUrl, apiKey: trimmedKey }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data?.models)) {
        setDiscoverError(data?.error || "无法拉取模型列表");
        return;
      }
      setCatalog(data.models as GatewayModel[]);
      setCatalogQuery("");
    } catch {
      setDiscoverError("拉取模型列表失败，请重试");
    } finally {
      setDiscovering(false);
    }
  }

  function appendFallback(id: string) {
    const list = parseFallbacks(fallbacksText);
    if (!list.includes(id) && id !== modelId.trim()) setFallbacksText([...list, id].join(", "));
  }

  const normalizedQuery = catalogQuery.trim().toLowerCase();
  const visibleCatalog = (catalog ?? []).filter((item) =>
    `${item.id} ${item.name ?? ""}`.toLowerCase().includes(normalizedQuery),
  );

  return (
    <section className={panel}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[var(--kada-text)]">{title}</h3>
            <span className={`rounded-[2px] border px-2 py-0.5 text-[11px] ${SOURCE_STYLES[config.source]}`}>
              {SOURCE_LABELS[config.source]}
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--kada-text-secondary)]">{subtitle}</p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--kada-text)]">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-[var(--kada-amber)]" />
          启用此接口
        </label>
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2 disabled:opacity-65">
          <label className={labelCls}>Base URL
            <input type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://gateway.example.com/v1" maxLength={512} className={field} />
          </label>
          <label className={labelCls}>API Key
            <input type="password" autoComplete="new-password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
              placeholder={config.hasApiKey ? "已配置，留空保留原 Key" : "未配置，请输入 API Key"} maxLength={2048} className={field} />
          </label>
          <label className={labelCls}>{showMultimodalFields ? "主模型 ID" : "模型 ID"}
            <input type="text" value={modelId} onChange={(e) => setModelId(e.target.value)}
              placeholder={showMultimodalFields ? "例如 auto/deepseek-v4.1-flash" : "例如 typesafe/jev-latest"} maxLength={200} className={field} />
          </label>
          <label className={labelCls}>计费归属
            <select value={billingOwner} onChange={(e) => setBillingOwner(e.target.value as BillingOwner)} className={field}>
              <option value="provider">{BILLING_OWNER_LABELS.provider}</option>
              <option value="customer">{BILLING_OWNER_LABELS.customer}</option>
            </select>
          </label>
          {showMultimodalFields && (
            <>
              <label className={`${labelCls} sm:col-span-2`}>备用模型（逗号分隔，按顺序兜底）
                <input type="text" value={fallbacksText} onChange={(e) => setFallbacksText(e.target.value)}
                  placeholder="例如 google/models/gemini-flash-lite-latest" maxLength={1000} className={field} />
              </label>
              <label className={labelCls}>思考强度
                <select value={reasoningEffort} onChange={(e) => setReasoningEffort(e.target.value as ReasoningEffortOption)} className={field}>
                  {EFFORT_OPTIONS.map((opt) => <option key={opt.value || "omit"} value={opt.value}>{opt.label}</option>)}
                </select>
              </label>
            </>
          )}
          <label className={labelCls}>输入单价（元 / 百万 Token）
            <input type="number" min="0" max="100000" step="0.0001" value={priceInputYuan}
              onChange={(e) => setPriceInputYuan(e.target.value)} placeholder="留空不计 Token 输入费" className={field} />
          </label>
          {showMultimodalFields && (
            <label className={labelCls}>输出单价（元 / 百万 Token）
              <input type="number" min="0" max="100000" step="0.0001" value={priceOutputYuan}
                onChange={(e) => setPriceOutputYuan(e.target.value)} placeholder="留空不计 Token 输出费" className={field} />
            </label>
          )}
          <label className={labelCls}>按次单价（元 / 次，选填，优先于 Token）
            <input type="number" min="0" max="100000" step="0.0001" value={pricePerCallYuan}
              onChange={(e) => setPricePerCallYuan(e.target.value)} placeholder="留空按 Token 计费" className={field} />
          </label>
        </fieldset>

        {showMultimodalFields && (
          <div className="space-y-2 rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <DccButton size="xs" loading={discovering} onClick={handleDiscover} icon={<RefreshCw size={12} />}>
                  拉取模型列表
                </DccButton>
                {catalog && (
                  <button type="button" onClick={() => setCatalog(null)} className="text-[11px] text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]">
                    收起列表（{catalog.length}）
                  </button>
                )}
              </div>
              {discoverError && <p role="alert" className="text-xs text-rose-300">{discoverError}</p>}
            </div>
            {catalog && (
              <div className="space-y-2 pt-1">
                <div className="relative">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--kada-text-muted)]" />
                  <input type="search" value={catalogQuery} onChange={(e) => setCatalogQuery(e.target.value)}
                    placeholder="搜索模型名称或 ID" className="kada-account-input block w-full pl-8" />
                </div>
                {visibleCatalog.length === 0 ? (
                  <p className="py-2 text-xs text-[var(--kada-text-secondary)]">没有匹配的模型。</p>
                ) : (
                  <ul className="max-h-56 divide-y divide-[var(--kada-border)] overflow-auto rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-panel)]">
                    {visibleCatalog.map((item) => (
                      <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-[var(--kada-text)]">{item.name || item.id}</p>
                          {item.name && item.name !== item.id && (
                            <p className="truncate font-mono text-[11px] text-[var(--kada-text-secondary)]">{item.id}</p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <DccButton size="xs" onClick={() => setModelId(item.id)}>设为主模型</DccButton>
                          <DccButton size="xs" onClick={() => appendFallback(item.id)}>加为备用</DccButton>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <DccButton type="submit" variant="accent" size="md" loading={saving}>保存配置</DccButton>
          <DccButton variant="secondary" size="md" loading={testing} disabled={saving} onClick={handleTest}>
            {testLabel}
          </DccButton>
          {feedback && (
            <p role={feedback.error ? "alert" : "status"} className={`text-xs ${feedback.error ? "text-rose-300" : "text-emerald-300"}`}>
              {feedback.text}
            </p>
          )}
        </div>

        {testResult && (
          <div
            role={testResult.ok ? "status" : "alert"}
            className={`flex flex-wrap items-center gap-2 rounded-[2px] border px-3 py-2 text-xs ${
              testResult.ok ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200" : "border-rose-500/40 bg-rose-500/10 text-rose-200"
            }`}
          >
            {testResult.ok ? <CheckCircle2 size={14} className="shrink-0" /> : <XCircle size={14} className="shrink-0" />}
            <span>{testResult.message}</span>
            {testResult.latencyMs > 0 && <span className="tabular-nums opacity-80">{testResult.latencyMs} ms</span>}
            {testResult.model && <span className="font-mono opacity-80">{testResult.model}</span>}
            {testResult.status != null && <span className="tabular-nums opacity-80">HTTP {testResult.status}</span>}
          </div>
        )}
      </form>
    </section>
  );
}

export function ServiceConfigPanel({ initialConfigs, section }: {
  initialConfigs: Record<ServiceKey, ManagedServiceConfig>;
  section?: "multimodal" | "jev";
}) {
  const [configs, setConfigs] = useState(initialConfigs);
  const updateConfig = (key: ServiceKey, next: ManagedServiceConfig) => setConfigs((prev) => ({ ...prev, [key]: next }));

  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-[var(--kada-text-secondary)]">
        由服务端统一调用并按单价记录费用；密钥仅在服务端加密保存，不会回传到浏览器。
      </p>
      {section !== "multimodal" && (
        <ServiceCard
          config={configs.jev}
          title="JEV 视觉判别接口"
          subtitle="照片读图、视线检查、抠图质检、场景判别；不是出图模型。"
          testLabel="测试连通"
          showMultimodalFields={false}
          onSaved={(next) => updateConfig("jev", next)}
        />
      )}
      {section !== "jev" && (
        <ServiceCard
          config={configs.multimodal}
          title="多模态 OpenAI 兼容接口"
          subtitle="智能选墙、文案推荐、排版规划；支持主模型和备用模型。"
          testLabel="测试对话"
          showMultimodalFields
          onSaved={(next) => updateConfig("multimodal", next)}
        />
      )}
    </div>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { postJson, sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedModel, ModelConnection, ModelKind } from "@/lib/server/models";
import type { AppEdition } from "@/lib/edition";
import { BILLING_OWNER_LABELS, DELIVERY_MODE_LABELS } from "@/types/billing";
import { formatModelImagePrice } from "@/lib/model-routing";
import { formatOfficialPrice } from "@/lib/model-price";
import { ModelEditor } from "./AdminForms";
import { GatewayConnectPanel } from "./GatewayConnectPanel";

const subtle = "text-[var(--kada-text-secondary)]";
const field = "kada-account-input mt-1.5 block w-full";
const metaChip = "rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-panel)] px-1.5 py-0.5 text-[10px] text-[var(--kada-text-secondary)]";

interface TestResult { ok: boolean; latencyMs?: number; message?: string; error?: string }
interface ConnForm { baseUrl: string; apiKey: string; maxConcurrency: string }

async function jsonResult<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || "操作失败，请重试");
  return data as T;
}

function connectionStatus(conn: ModelConnection) {
  if (!conn.enabled) return { text: "已停用", className: subtle };
  if (conn.cooldownUntil && conn.cooldownUntil > Date.now()) return { text: "冷却中", className: "text-amber-300" };
  if (conn.lastError) return { text: "异常", className: "text-rose-300" };
  return { text: "正常", className: "text-emerald-300" };
}

export function GatewayCard({
  connection, models, kind, edition, onChanged, onNotice,
}: {
  connection: ModelConnection;
  models: ManagedModel[];
  kind: ModelKind;
  edition: AppEdition;
  onChanged: () => void;
  onNotice: (message: string) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<ConnForm>({
    baseUrl: connection.baseUrl, apiKey: "",
    maxConcurrency: connection.maxConcurrency != null ? String(connection.maxConcurrency) : "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [testingKey, setTestingKey] = useState("");
  const [testResult, setTestResult] = useState<Record<string, TestResult>>({});
  const status = connectionStatus(connection);
  const enabledModels = models.filter((m) => m.enabled === 1).length;

  function refresh() {
    router.refresh();
    onChanged();
  }

  async function test(key: string, payload: Record<string, unknown>) {
    setTestingKey(key);
    setError("");
    try {
      const data = await jsonResult<TestResult>(await sessionFetch("/api/admin/models/test", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      }));
      setTestResult((prev) => ({ ...prev, [key]: data }));
    } catch (err) {
      setTestResult((prev) => ({ ...prev, [key]: { ok: false, error: err instanceof Error ? err.message : "测试失败" } }));
    } finally {
      setTestingKey("");
      refresh();
    }
  }

  async function saveConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await postJson("/api/admin/models/connections", "PATCH", {
        id: connection.id, baseUrl: form.baseUrl.trim(),
        apiKey: form.apiKey.trim() || undefined,
        maxConcurrency: form.maxConcurrency.trim() === "" ? null : Number(form.maxConcurrency),
      });
      setEditing(false);
      setForm((prev) => ({ ...prev, apiKey: "" }));
      onNotice("网关信息已更新");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存网关失败");
    } finally { setBusy(false); }
  }

  async function deleteGateway() {
    if (!window.confirm("删除这个网关？它下面只有这一条连接的模型会一起删除，其他模型不受影响。")) return;
    try {
      await postJson("/api/admin/models/connections", "DELETE", { id: connection.id });
      onNotice("网关已删除");
      refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "删除网关失败"); }
  }

  async function removeModel(model: ManagedModel) {
    const last = model.connections.length <= 1;
    const message = last
      ? `移除后模型「${model.name}」没有其他网关连接，会被一起删除。确定继续？`
      : `从当前网关移除「${model.name}」？它还有其他网关连接，不会删除模型。`;
    if (!window.confirm(message)) return;
    try {
      await postJson("/api/admin/models/connections", "DELETE", { id: connection.id });
      onNotice(last ? `已删除模型「${model.name}」` : `已从当前网关移除「${model.name}」`);
      refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "移除失败"); }
  }

  async function toggleModel(model: ManagedModel) {
    try {
      await postJson("/api/admin/models", "PATCH", { id: model.id, enabled: !model.enabled });
      refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "操作失败"); }
  }

  return (
    <section className="rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-all text-sm font-semibold">{connection.baseUrl}</h3>
            <span className={`text-[11px] ${status.className}`}>{status.text}</span>
            {connection.keyHint && <span className={`dcc-mono text-[10px] ${subtle}`}>Key {connection.keyHint}</span>}
          </div>
          <div className={`mt-1 flex flex-wrap items-center gap-2 text-[11px] ${subtle}`}>
            <span>{models.length} 个模型 · {enabledModels} 个已启用</span>
            {connection.maxConcurrency != null && <span>并发上限 {connection.maxConcurrency}</span>}
            {connection.lastLatencyMs != null && <span>延迟 {connection.lastLatencyMs}ms</span>}
            {connection.lastError && <span className="text-rose-300">{connection.lastError}</span>}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <DccButton size="xs" variant="secondary" onClick={() => setOpen((v) => !v)}>{open ? "收起" : "管理"}</DccButton>
        </div>
      </div>

      {open && (
        <div className="mt-3 space-y-3 border-t border-[var(--kada-border)] pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <DccButton size="xs" variant="secondary" loading={testingKey === connection.id}
              onClick={() => void test(connection.id, { connectionId: connection.id })}>测试网关</DccButton>
            <DccButton size="xs" variant="secondary" onClick={() => { setEditing((v) => !v); setAdding(false); setError(""); }}>
              {editing ? "收起编辑" : "编辑网关"}
            </DccButton>
            <DccButton size="xs" variant="secondary" icon={<Plus className="h-3 w-3" />}
              onClick={() => { setAdding((v) => !v); setEditing(false); setError(""); }}>
              {adding ? "收起添加" : "添加模型"}
            </DccButton>
            <DccButton size="xs" variant="ghost" icon={<Trash2 className="h-3 w-3" />} onClick={() => void deleteGateway()}>删除网关</DccButton>
          </div>
          {testResult[connection.id] && (
            <p className={`text-[11px] ${testResult[connection.id].ok ? "text-emerald-300" : "text-rose-300"}`}>
              {testResult[connection.id].ok
                ? (testResult[connection.id].message || "网关连接正常")
                : (testResult[connection.id].error || "测试失败")}
            </p>
          )}
          {error && <p role="alert" className="text-[11px] text-rose-300">{error}</p>}

          {editing && (
            <form onSubmit={saveConnection} className="rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-3">
              <div className="grid gap-2 sm:grid-cols-3">
                <label className={`text-[11px] ${subtle}`}>网关地址
                  <input type="url" required maxLength={512} value={form.baseUrl}
                    onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} className={field} />
                </label>
                <label className={`text-[11px] ${subtle}`}>API Key
                  <input type="password" autoComplete="new-password" maxLength={2048} value={form.apiKey}
                    onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                    placeholder="留空保留原 Key" className={field} />
                </label>
                <label className={`text-[11px] ${subtle}`}>并发上限
                  <input type="number" min="1" max="100" step="1" value={form.maxConcurrency}
                    onChange={(e) => setForm({ ...form, maxConcurrency: e.target.value })}
                    placeholder="留空用全局默认" className={field} />
                </label>
              </div>
              <p className={`mt-1 text-[10.5px] ${subtle}`}>更换网关地址时必须填写新地址对应的 API Key。</p>
              <div className="mt-2 flex justify-end gap-1.5">
                <DccButton type="button" size="xs" variant="ghost" onClick={() => setEditing(false)} disabled={busy}>取消</DccButton>
                <DccButton type="submit" size="xs" variant="accent" loading={busy}>保存网关</DccButton>
              </div>
            </form>
          )}

          {adding && (
            <GatewayConnectPanel
              mode="existing" connectionId={connection.id} models={models} kind={kind}
              onCancel={() => setAdding(false)}
              onSaved={(count) => { setAdding(false); onNotice(`已接入 ${count} 个模型`); refresh(); }}
            />
          )}

          <div className="space-y-1.5">
            {models.length === 0 && <p className={`text-[11px] ${subtle}`}>这个网关下还没有模型，点击「添加模型」选择。</p>}
            {models.map((model) => {
              const resultKey = `${connection.id}:${model.id}`;
              const result = testResult[resultKey];
              const official = model.officialPriceMicroCny != null
                ? formatOfficialPrice(model.officialPriceMicroCny, model.officialPriceUnit) : "";
              return (
                <div key={model.id} className="rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-words text-[12.5px] font-medium">{model.name}</span>
                        <span className="break-all text-[10.5px] text-[var(--kada-text-secondary)]">{model.modelId}</span>
                        <span className={model.enabled ? "text-[11px] text-emerald-300" : `text-[11px] ${subtle}`}>
                          {model.enabled ? "已启用" : "已停用"}
                        </span>
                        {model.connections.length > 1 && (
                          <span className="rounded-[2px] border border-[var(--kada-border)] px-1.5 py-0.5 text-[10px] text-[var(--kada-text-secondary)]">
                            共 {model.connections.length} 个网关
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className={metaChip}>{BILLING_OWNER_LABELS[model.billingOwner ?? "provider"]}</span>
                        {model.kind === "image" && (
                          <span className={metaChip}>实际 {formatModelImagePrice(model.pricePerImageMicroCny) || "未设单价"}</span>
                        )}
                        {model.kind === "image" && (
                          <span className={metaChip}>{official ? `官方 ${official}` : "官方价未录入"}</span>
                        )}
                        {model.kind === "image" && (
                          <span className={metaChip}>{DELIVERY_MODE_LABELS[model.deliveryMode ?? "direct"]}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <DccButton size="xs" variant="secondary" loading={testingKey === resultKey}
                        onClick={() => void test(resultKey, { connectionId: connection.id, modelId: model.modelId })}>测试模型</DccButton>
                      <DccButton size="xs" onClick={() => void toggleModel(model)}>{model.enabled ? "停用" : "启用"}</DccButton>
                      <DccButton size="xs" variant="ghost" onClick={() => void removeModel(model)}>
                        {model.connections.length > 1 ? "移出此网关" : "移除"}
                      </DccButton>
                    </div>
                  </div>
                  {result && (
                    <p className={`mt-1.5 text-[11px] ${result.ok ? "text-emerald-300" : "text-rose-300"}`}>
                      {result.ok ? (result.message || "测试通过") : (result.error || "测试失败")}
                    </p>
                  )}
                  <details className="mt-1.5">
                    <summary className={`w-fit cursor-pointer text-[11px] ${subtle}`}>编辑模型名称、计费与启用状态</summary>
                    <div className="mt-2 border-t border-[var(--kada-border)] pt-3"><ModelEditor model={model} edition={edition} /></div>
                  </details>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

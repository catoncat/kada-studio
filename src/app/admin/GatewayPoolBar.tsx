"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { postJson, sessionFetch } from "@/lib/authenticated-fetch";
import type { ManagedGateway, ManagedGatewayKey } from "@/lib/server/gateways";

const subtle = "text-[var(--kada-text-secondary)]";
const field = "kada-account-input mt-1 block w-full";

interface TestResult { ok: boolean; latencyMs?: number; message?: string; error?: string }

function gatewayHealth(gw: ManagedGateway): { dot: string; label: string } {
  const enabledKeys = gw.keys.filter((k) => k.enabled === 1);
  if (enabledKeys.length === 0) return { dot: "bg-zinc-500", label: "已停用" };
  const hasErrors = enabledKeys.some((k) => k.errorCount > 0);
  const allErrors = enabledKeys.every((k) => k.errorCount > 0 && k.healthyCount === 0);
  if (allErrors) return { dot: "bg-rose-400", label: "异常" };
  if (hasErrors) return { dot: "bg-amber-400", label: "部分异常" };
  return { dot: "bg-emerald-400", label: "正常" };
}

export function GatewayPoolBar({
  gateways, onNotice, onSyncModels,
}: {
  gateways: ManagedGateway[];
  onNotice: (msg: string) => void;
  onSyncModels: (gateway: ManagedGateway) => void;
}) {
  const router = useRouter();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editingMeta, setEditingMeta] = useState(false);
  const [addingKeys, setAddingKeys] = useState(false);
  const [metaForm, setMetaForm] = useState({ name: "", baseUrl: "" });
  const [keysText, setKeysText] = useState("");
  const [bindExisting, setBindExisting] = useState(true);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [keyForm, setKeyForm] = useState({ label: "", apiKey: "", maxConcurrency: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [testingKey, setTestingKey] = useState("");
  const [testMap, setTestMap] = useState<Record<string, TestResult>>({});

  const active = gateways.find((g) => g.id === activeId) ?? null;

  function openGateway(gw: ManagedGateway) {
    if (activeId === gw.id) {
      setActiveId(null);
      return;
    }
    setActiveId(gw.id);
    setEditingMeta(false);
    setAddingKeys(false);
    setEditingKeyId(null);
    setMetaForm({ name: gw.name, baseUrl: gw.baseUrl });
    setKeysText("");
    setBindExisting(true);
    setError("");
  }

  async function runTest(tag: string, payload: Record<string, unknown>) {
    setTestingKey(tag);
    setError("");
    try {
      const res = await sessionFetch("/api/admin/models/test", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({})) as TestResult;
      setTestMap((prev) => ({ ...prev, [tag]: res.ok ? data : { ok: false, error: data.error || "测试失败" } }));
      router.refresh();
    } catch (err) {
      setTestMap((prev) => ({ ...prev, [tag]: { ok: false, error: err instanceof Error ? err.message : "测试失败" } }));
    } finally {
      setTestingKey("");
    }
  }

  async function saveGatewayMeta(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active) return;
    setBusy(true);
    setError("");
    try {
      await postJson("/api/admin/gateways", "PATCH", {
        gatewayId: active.id,
        name: metaForm.name.trim(),
        baseUrl: metaForm.baseUrl.trim(),
      });
      setEditingMeta(false);
      onNotice(`已更新网关「${metaForm.name.trim() || active.name}」`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally { setBusy(false); }
  }

  async function submitAddKeys(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || !keysText.trim()) return;
    setBusy(true);
    setError("");
    try {
      const rawRes = await sessionFetch("/api/admin/gateways", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add-keys",
          gatewayId: active.id,
          apiKeysText: keysText,
          bindExistingModels: bindExisting,
        }),
      });
      const res = await rawRes.json().catch(() => ({})) as { addedKeyIds?: string[]; boundConnections?: number; error?: string };
      if (!rawRes.ok) throw new Error(res.error || "添加 Key 失败");
      setAddingKeys(false);
      setKeysText("");
      const added = res.addedKeyIds?.length ?? 0;
      const bound = res.boundConnections ?? 0;
      onNotice(added > 0
        ? `已给「${active.name}」新增 ${added} 把 Key${bound > 0 ? `，并自动聚合到 ${bound} 条模型通道` : ""}`
        : "所填 Key 已存在，无需重复添加");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加 Key 失败");
    } finally { setBusy(false); }
  }

  function startEditKey(key: ManagedGatewayKey) {
    setEditingKeyId(editingKeyId === key.id ? null : key.id);
    setKeyForm({
      label: key.label,
      apiKey: "",
      maxConcurrency: key.maxConcurrency != null ? String(key.maxConcurrency) : "",
    });
    setError("");
  }

  async function saveKey(event: FormEvent<HTMLFormElement>, keyId: string) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await postJson("/api/admin/gateways", "PATCH", {
        keyId,
        label: keyForm.label.trim(),
        apiKey: keyForm.apiKey.trim() || undefined,
        maxConcurrency: keyForm.maxConcurrency.trim() === "" ? null : Number(keyForm.maxConcurrency),
      });
      setEditingKeyId(null);
      onNotice("密钥配置已更新");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存密钥失败");
    } finally { setBusy(false); }
  }

  async function toggleKey(key: ManagedGatewayKey) {
    setError("");
    try {
      await postJson("/api/admin/gateways", "PATCH", { keyId: key.id, enabled: key.enabled !== 1 });
      onNotice(key.enabled === 1 ? `已停用 ${key.label || key.keyHint}` : `已启用 ${key.label || key.keyHint}`);
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "操作失败"); }
  }

  async function removeKey(key: ManagedGatewayKey) {
    if (!window.confirm(`删除密钥「${key.label || key.keyHint}」？只挂在这把密钥上的模型会一并移除，其他通道不受影响。`)) return;
    setError("");
    try {
      await postJson("/api/admin/gateways", "DELETE", { keyId: key.id });
      onNotice(`已删除密钥「${key.label || key.keyHint}」`);
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "删除失败"); }
  }

  async function removeGateway(gw: ManagedGateway) {
    if (!window.confirm(`删除网关「${gw.name}」（共 ${gw.keys.length} 把 Key）？仅挂在这个网关的模型会一起删除，挂了其他网关的模型保留。`)) return;
    setError("");
    try {
      await postJson("/api/admin/gateways", "DELETE", { gatewayId: gw.id });
      setActiveId(null);
      onNotice(`已删除网关「${gw.name}」`);
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "删除网关失败"); }
  }

  if (gateways.length === 0) return null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5 rounded-[3px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] px-3 py-2">
        <span className={`mr-1 inline-flex items-center gap-1 text-[11px] font-medium ${subtle}`}>
          <Server size={12} />已接入网关
        </span>
        {gateways.map((gw) => {
          const health = gatewayHealth(gw);
          const selected = gw.id === activeId;
          return (
            <button
              key={gw.id}
              type="button"
              onClick={() => openGateway(gw)}
              className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-[11px] transition-colors ${
                selected
                  ? "border-[var(--kada-amber)] bg-[var(--kada-panel)] text-[var(--kada-text)]"
                  : "border-[var(--kada-border-strong)] bg-[var(--kada-panel)] text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"
              }`}
            >
              <span className={`inline-block h-1.5 w-1.5 rounded-full ${health.dot}`} />
              <span className="font-medium text-[var(--kada-text)]">{gw.name}</span>
              <span>{gw.keys.length} Key</span>
              <span>· {gw.modelCount} 模型</span>
            </button>
          );
        })}
        <span className={`ml-auto text-[10.5px] ${subtle}`}>点击网关可增删多把 Key、测速或拉取模型</span>
      </div>

      {active && (
        <section className="rounded-[3px] border border-[var(--kada-amber)]/60 bg-[var(--kada-panel)] p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{active.name}</h3>
                <span className={`break-all text-xs ${subtle}`}>{active.baseUrl}</span>
              </div>
              <p className={`mt-0.5 text-[11px] ${subtle}`}>
                {active.keys.length} 把 Key · 关联 {active.modelCount} 个模型（同网关多把 Key 自动轮询分摊并发）
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <DccButton size="xs" variant="secondary" icon={<Plus size={12} />}
                onClick={() => { setAddingKeys((v) => !v); setEditingMeta(false); setError(""); }}>
                添加 Key
              </DccButton>
              <DccButton size="xs" variant="secondary" icon={<RefreshCw size={12} />}
                onClick={() => onSyncModels(active)}>
                拉取 / 聚合模型
              </DccButton>
              <DccButton size="xs" variant="secondary" loading={testingKey === `gw:${active.id}`}
                onClick={() => void runTest(`gw:${active.id}`, { gatewayId: active.id })}>
                测试网关
              </DccButton>
              <DccButton size="xs" variant="secondary"
                onClick={() => { setEditingMeta((v) => !v); setAddingKeys(false); setMetaForm({ name: active.name, baseUrl: active.baseUrl }); }}>
                改名 / 地址
              </DccButton>
              <DccButton size="xs" variant="ghost" icon={<Trash2 size={12} />}
                onClick={() => void removeGateway(active)}>
                删除网关
              </DccButton>
              <DccButton size="xs" variant="ghost" onClick={() => setActiveId(null)}>收起</DccButton>
            </div>
          </div>

          {testMap[`gw:${active.id}`] && (
            <p className={`mt-2 text-xs ${testMap[`gw:${active.id}`].ok ? "text-emerald-300" : "text-rose-300"}`}>
              {testMap[`gw:${active.id}`].ok ? testMap[`gw:${active.id}`].message : testMap[`gw:${active.id}`].error}
            </p>
          )}
          {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}

          {editingMeta && (
            <form onSubmit={saveGatewayMeta} className="mt-3 rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <label className={`text-[11px] ${subtle}`}>网关名称
                  <input type="text" required maxLength={60} value={metaForm.name}
                    onChange={(e) => setMetaForm({ ...metaForm, name: e.target.value })} className={field} />
                </label>
                <label className={`text-[11px] ${subtle}`}>网关地址
                  <input type="url" required maxLength={512} value={metaForm.baseUrl}
                    onChange={(e) => setMetaForm({ ...metaForm, baseUrl: e.target.value })} className={field} />
                </label>
              </div>
              <div className="mt-2 flex justify-end gap-1.5">
                <DccButton type="button" size="xs" variant="ghost" onClick={() => setEditingMeta(false)}>取消</DccButton>
                <DccButton type="submit" size="xs" variant="accent" loading={busy}>保存</DccButton>
              </div>
            </form>
          )}

          {addingKeys && (
            <form onSubmit={submitAddKeys} className="mt-3 space-y-2 rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-3">
              <label className={`block text-[11px] ${subtle}`}>
                粘贴 1 把或多把 API Key（每行一把，也支持 <span className="dcc-mono">备注=sk-xxx</span> 格式）
                <textarea
                  rows={3}
                  required
                  value={keysText}
                  onChange={(e) => setKeysText(e.target.value)}
                  placeholder={"主Key=sk-xxxx\n扩容Key2=sk-yyyy"}
                  className={`${field} font-mono text-xs`}
                />
              </label>
              {active.modelCount > 0 && (
                <label className="inline-flex items-center gap-2 text-xs text-[var(--kada-text)]">
                  <input type="checkbox" checked={bindExisting} onChange={(e) => setBindExisting(e.target.checked)}
                    className="accent-[var(--kada-amber)]" />
                  自动挂入该网关当前已关联的 {active.modelCount} 个模型（立即轮询扩容）
                </label>
              )}
              <div className="flex justify-end gap-1.5">
                <DccButton type="button" size="xs" variant="ghost" onClick={() => setAddingKeys(false)}>取消</DccButton>
                <DccButton type="submit" size="xs" variant="accent" loading={busy}>添加密钥</DccButton>
              </div>
            </form>
          )}

          <div className="mt-3 divide-y divide-[var(--kada-border)] rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)]">
            {active.keys.map((key) => {
              const res = testMap[`key:${key.id}`];
              return (
                <div key={key.id} className="p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <KeyRound size={12} className={subtle} />
                      <span className="font-medium">{key.label || "默认密钥"}</span>
                      <span className={`dcc-mono text-[11px] ${subtle}`}>{key.keyHint}</span>
                      <span className={key.enabled ? "text-[11px] text-emerald-300" : `text-[11px] ${subtle}`}>
                        {key.enabled ? "启用" : "已停用"}
                      </span>
                      <span className={`text-[11px] ${subtle}`}>
                        {key.connectionCount} 个模型
                        {key.maxConcurrency != null ? ` · 并发上限 ${key.maxConcurrency}` : ""}
                        {key.lastLatencyMs != null ? ` · ${key.lastLatencyMs}ms` : ""}
                      </span>
                      {key.errorCount > 0 && <span className="text-[11px] text-rose-300">{key.errorCount} 条异常</span>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <DccButton size="xs" variant="secondary" loading={testingKey === `key:${key.id}`}
                        onClick={() => void runTest(`key:${key.id}`, { gatewayKeyId: key.id })}>测试</DccButton>
                      <DccButton size="xs" variant="secondary" onClick={() => startEditKey(key)}>编辑</DccButton>
                      <DccButton size="xs" onClick={() => void toggleKey(key)}>{key.enabled ? "停用" : "启用"}</DccButton>
                      <DccButton size="xs" variant="ghost" onClick={() => void removeKey(key)}>删除</DccButton>
                    </div>
                  </div>
                  {res && (
                    <p className={`mt-1 text-[11px] ${res.ok ? "text-emerald-300" : "text-rose-300"}`}>
                      {res.ok ? res.message : res.error}
                    </p>
                  )}
                  {editingKeyId === key.id && (
                    <form onSubmit={(e) => void saveKey(e, key.id)} className="mt-2 grid gap-2 border-t border-[var(--kada-border)] pt-2 sm:grid-cols-4">
                      <label className={`text-[11px] ${subtle}`}>备注名
                        <input type="text" maxLength={40} value={keyForm.label}
                          onChange={(e) => setKeyForm({ ...keyForm, label: e.target.value })} className={field} />
                      </label>
                      <label className={`text-[11px] ${subtle}`}>替换 API Key
                        <input type="password" autoComplete="new-password" maxLength={2048} value={keyForm.apiKey}
                          onChange={(e) => setKeyForm({ ...keyForm, apiKey: e.target.value })} placeholder="留空不改" className={field} />
                      </label>
                      <label className={`text-[11px] ${subtle}`}>并发上限
                        <input type="number" min="1" max="100" step="1" value={keyForm.maxConcurrency}
                          onChange={(e) => setKeyForm({ ...keyForm, maxConcurrency: e.target.value })} placeholder="默认全局" className={field} />
                      </label>
                      <div className="flex items-end justify-end gap-1.5">
                        <DccButton type="button" size="xs" variant="ghost" onClick={() => setEditingKeyId(null)}>取消</DccButton>
                        <DccButton type="submit" size="xs" variant="accent" loading={busy}>保存</DccButton>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

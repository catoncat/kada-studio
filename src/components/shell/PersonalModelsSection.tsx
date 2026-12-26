"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { sessionFetch } from "@/lib/authenticated-fetch";
import { DccButton, PanelSection } from "@/components/ui/dcc-primitives";
import { useKadaStore } from "@/store/kada-store";

interface PersonalModel {
  id: string; name: string; modelId: string; baseUrl: string;
  enabled: number; createdAt: number; updatedAt: number;
}
interface TestResult { ok: boolean; latencyMs?: number; message?: string; error?: string }
interface FormState { id: string; name: string; modelId: string; baseUrl: string; apiKey: string }

const EMPTY_FORM: FormState = { id: "", name: "", modelId: "", baseUrl: "", apiKey: "" };

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || "操作失败，请重试");
  return data as T;
}

export function PersonalModelsSection() {
  const { refreshModels } = useKadaStore();
  const [models, setModels] = useState<PersonalModel[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await readJson<{ models: PersonalModel[] }>(await sessionFetch("/api/personal-models", { cache: "no-store" }));
      setModels(data.models);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取个人模型失败");
    } finally {
      setLoading(false);
    }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  function edit(model: PersonalModel) {
    setForm({ id: model.id, name: model.name, modelId: model.modelId, baseUrl: model.baseUrl, apiKey: "" });
    setTestResult(null);
    setError("");
  }

  function reset() {
    setForm(EMPTY_FORM);
    setTestResult(null);
    setError("");
  }

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    setError("");
    try {
      const data = await readJson<TestResult>(await sessionFetch("/api/personal-models/test", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: form.id || undefined, baseUrl: form.baseUrl, apiKey: form.apiKey || undefined, modelId: form.modelId }),
      }));
      setTestResult(data);
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : "测试失败" });
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const payload = { id: form.id || undefined, name: form.name, modelId: form.modelId, baseUrl: form.baseUrl, apiKey: form.apiKey || undefined };
      if (form.id) {
        await readJson(await sessionFetch("/api/personal-models", {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
        }));
        toast.success("个人模型已更新");
      } else {
        await readJson(await sessionFetch("/api/personal-models", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
        }));
        toast.success("个人模型已添加");
      }
      setForm(EMPTY_FORM);
      setTestResult(null);
      await Promise.all([load(), refreshModels()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setSaving(false);
    }
  }

  async function toggle(model: PersonalModel) {
    try {
      await readJson(await sessionFetch("/api/personal-models", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: model.id, enabled: model.enabled !== 1 }),
      }));
      await Promise.all([load(), refreshModels()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "更新失败");
    }
  }

  async function remove(model: PersonalModel) {
    if (!window.confirm(`删除个人模型「${model.name}」？`)) return;
    try {
      await readJson(await sessionFetch("/api/personal-models", {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: model.id }),
      }));
      if (form.id === model.id) reset();
      toast.success("已删除");
      await Promise.all([load(), refreshModels()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除失败");
    }
  }

  const inputClass = "kada-account-input h-7 min-w-0 flex-1 px-2 text-[11px]";

  return (
    <PanelSection title="我的模型" defaultOpen>
      <p className="text-[11px] leading-relaxed text-[#9E9EA6]">
        个人生图模型：用你自己的 Key 出图，不计入团队用量。密钥加密保存在服务端，仅你自己可用。
      </p>

      {loading ? (
        <div className="text-[11px] text-[#8E8E96]">正在读取个人模型…</div>
      ) : models.length === 0 ? (
        <div className="rounded-[2px] border border-[#242429] bg-[#141416] px-2.5 py-2 text-[11px] text-[#8E8E96]">
          还没有个人模型。在下方填写名称、模型 ID、网关地址和 API Key 即可添加。
        </div>
      ) : (
        <div className="space-y-1.5">
          {models.map((model) => (
            <div key={model.id} className="rounded-[2px] border border-[#242429] bg-[#141416] p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[11.5px] text-[#E4E4E8]">{model.name}</span>
                    <span className="shrink-0 rounded-[2px] border border-[#4A3820] bg-[#211B13] px-1 text-[9px] text-[#E8BA7E]">个人</span>
                    {model.enabled !== 1 && <span className="shrink-0 text-[9.5px] text-[#7E7E86]">已停用</span>}
                  </div>
                  <div className="dcc-mono truncate text-[10px] text-[#7E7E86]" title={`${model.modelId} · ${model.baseUrl}`}>
                    {model.modelId} · {model.baseUrl}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <DccButton size="xs" variant="secondary" onClick={() => edit(model)}>编辑</DccButton>
                  <DccButton size="xs" variant="ghost" onClick={() => void toggle(model)}>
                    {model.enabled === 1 ? "停用" : "启用"}
                  </DccButton>
                  <DccButton size="xs" variant="ghost" icon={<Trash2 className="h-3 w-3" />} onClick={() => void remove(model)}>
                    删除
                  </DccButton>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-1.5 rounded-[2px] border border-[#2A2A2E] bg-[#171719] p-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-[#C8C8D0]">{form.id ? "编辑个人模型" : "添加个人模型"}</span>
          {form.id && <button type="button" className="text-[10px] text-[#8E8E96] hover:text-[#E4E4E8]" onClick={reset}>取消编辑</button>}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <input className={inputClass} placeholder="名称（如：我的生图模型）" value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={100} />
          <input className={inputClass} placeholder="模型 ID（如 gpt-image-2.6-flare）" value={form.modelId}
            onChange={(e) => setForm({ ...form, modelId: e.target.value })} maxLength={200} />
        </div>
        <input className={`${inputClass} w-full`} placeholder="Base URL（如 https://api.example.com/v1）" value={form.baseUrl}
          onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} maxLength={512} />
        <input className={`${inputClass} w-full`} type="password" autoComplete="off"
          placeholder={form.id ? "API Key（留空保留原 Key）" : "API Key"}
          value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} maxLength={2048} />
        {testResult && (
          <div className={`flex items-center gap-1 text-[10.5px] ${testResult.ok ? "text-[#7DD6A4]" : "text-[#E88C8C]"}`}>
            {testResult.ok && <CheckCircle2 className="h-3 w-3 shrink-0" />}
            <span>{testResult.ok ? (testResult.message || "连接正常") : (testResult.error || "连接失败")}</span>
          </div>
        )}
        {error && <div className="text-[10.5px] text-[#E88C8C]">{error}</div>}
        <div className="flex items-center justify-end gap-1.5">
          <DccButton size="xs" variant="secondary" loading={testing} onClick={() => void testConnection()}>测试连接</DccButton>
          <DccButton size="xs" variant="accent" loading={saving} icon={<Plus className="h-3 w-3" />} onClick={() => void save()}>
            {form.id ? "保存修改" : "保存"}
          </DccButton>
        </div>
      </div>
    </PanelSection>
  );
}

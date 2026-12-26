"use client";

import { useMemo, useState } from "react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { postJson } from "@/lib/authenticated-fetch";
import type { ManagedModel } from "@/lib/server/models";
import { formatOfficialPrice, priceYuanInput } from "@/lib/model-price";

const panel = "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-4 sm:p-5";
const subtle = "text-[var(--kada-text-secondary)]";
const input = "kada-account-input mt-1 block w-full";

function parseDraftMicro(raw: string): { valid: boolean; micro: number | null } {
  const text = raw.trim();
  if (!text) return { valid: true, micro: null };
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > 100000) return { valid: false, micro: null };
  return { valid: true, micro: Math.round(value * 1_000_000) };
}

export function PriceQuickConfig({ models, onSaved, onCancel }: {
  models: ManagedModel[];
  onSaved: (count: number) => void;
  onCancel: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(models.map((model) => [model.id, priceYuanInput(model.pricePerImageMicroCny)])),
  );
  const [multiplier, setMultiplier] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sources = useMemo(
    () => Array.from(new Set(models.map((model) => model.officialPriceSource).filter((value): value is string => Boolean(value)))),
    [models],
  );

  const parsed = useMemo(
    () => models.map((model) => ({ model, result: parseDraftMicro(drafts[model.id] ?? "") })),
    [models, drafts],
  );
  const invalidCount = parsed.filter(({ result }) => !result.valid).length;
  const changed = parsed.filter(({ model, result }) => result.valid && result.micro !== model.pricePerImageMicroCny);

  function fillFromOfficial() {
    const factor = Number(multiplier);
    if (!Number.isFinite(factor) || factor <= 0 || factor > 100) {
      setError("倍率请填写大于 0 且不超过 100 的数字");
      return;
    }
    const next = { ...drafts };
    let filled = 0;
    for (const model of models) {
      if (model.officialPriceMicroCny == null) continue;
      next[model.id] = priceYuanInput(Math.round(model.officialPriceMicroCny * factor));
      filled += 1;
    }
    setDrafts(next);
    setError(filled === 0 ? "当前模型都没有录入官方参考价" : "");
  }

  function fillOne(model: ManagedModel) {
    if (model.officialPriceMicroCny == null) return;
    setDrafts((prev) => ({ ...prev, [model.id]: priceYuanInput(model.officialPriceMicroCny) }));
  }

  async function save() {
    if (invalidCount > 0) {
      setError("有价格格式不正确，请检查标红的输入框");
      return;
    }
    if (changed.length === 0) {
      setError("没有需要保存的价格变化");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await postJson("/api/admin/models/prices", "PATCH", {
        prices: changed.map(({ model }) => ({ id: model.id, pricePerImageYuan: (drafts[model.id] ?? "").trim() })),
      });
      onSaved(changed.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "价格保存失败，请重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={panel} aria-label="快速配置实际售价">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">快速配置实际售价</h3>
          <p className={`mt-1 text-xs leading-relaxed ${subtle}`}>
            官方参考价仅用于对照，不会参与计费；实际售价才会写入用量成本。
            {sources.length > 0 && ` 官方参考价来源：${sources.join("、")}。`}
          </p>
        </div>
        <DccButton variant="ghost" size="xs" onClick={onCancel} disabled={busy}>关闭</DccButton>
      </div>

      <div className="mb-3 flex flex-wrap items-end gap-2 rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-2.5">
        <label className={`text-[11px] ${subtle}`}>官方价倍率
          <input type="number" min="0" max="100" step="0.01" value={multiplier}
            onChange={(event) => setMultiplier(event.target.value)} className={`${input} w-24`} />
        </label>
        <DccButton type="button" size="xs" variant="secondary" onClick={fillFromOfficial} disabled={busy}>
          按官方价 × 倍率填入
        </DccButton>
        <span className={`text-[11px] ${subtle}`}>只填入有官方参考价的模型，填完可逐项微调。</span>
      </div>

      <ul className="divide-y divide-[var(--kada-border)] rounded-[2px] border border-[var(--kada-border)] bg-[var(--kada-recessed)]">
        {models.map((model) => {
          const result = parseDraftMicro(drafts[model.id] ?? "");
          const official = model.officialPriceMicroCny != null
            ? formatOfficialPrice(model.officialPriceMicroCny, model.officialPriceUnit)
            : "";
          return (
            <li key={model.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-2.5">
              <div className="min-w-0 flex-1 basis-52">
                <p className="break-all text-[12px] font-medium">{model.name}</p>
                <p className={`break-all text-[11px] ${subtle}`}>
                  {model.modelId} · {model.enabled ? "已启用" : "已停用"}
                </p>
                <p className={`mt-0.5 text-[11px] ${official ? "text-amber-300" : subtle}`}>
                  {official ? `官方参考价 ${official}` : "官方参考价未录入"}
                </p>
              </div>
              <label className={`text-[11px] ${subtle}`}>实际售价（元 / 张）
                <input
                  type="number"
                  min="0"
                  max="100000"
                  step="0.0001"
                  value={drafts[model.id] ?? ""}
                  onChange={(event) => setDrafts((prev) => ({ ...prev, [model.id]: event.target.value }))}
                  placeholder="留空表示未设单价"
                  aria-invalid={!result.valid}
                  className={`${input} w-32 ${result.valid ? "" : "border-rose-400"}`}
                />
              </label>
              <DccButton type="button" size="xs" variant="secondary" onClick={() => fillOne(model)}
                disabled={model.officialPriceMicroCny == null || busy}>
                用官方价
              </DccButton>
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className={`text-[11px] ${error ? "text-rose-300" : subtle}`} role={error ? "alert" : undefined}>
          {error || `已修改 ${changed.length} 个模型的价格`}
        </p>
        <div className="flex items-center gap-2">
          <DccButton type="button" size="xs" variant="ghost" onClick={onCancel} disabled={busy}>取消</DccButton>
          <DccButton type="button" size="md" variant="accent" loading={busy}
            disabled={invalidCount > 0 || changed.length === 0} onClick={() => void save()}>
            保存价格{changed.length > 0 ? `（${changed.length}）` : ""}
          </DccButton>
        </div>
      </div>
    </section>
  );
}

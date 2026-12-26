"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import type { ManagedGateway } from "@/lib/server/gateways";
import type { ManagedModel, ModelKind } from "@/lib/server/models";
import type { AppEdition } from "@/lib/edition";
import { GatewayConnectPanel } from "./GatewayConnectPanel";
import { GatewayPoolBar } from "./GatewayPoolBar";
import { ModelRowCard } from "./ModelRowCard";
import { PriceQuickConfig } from "./PriceQuickConfig";

const subtle = "text-[var(--kada-text-secondary)]";

const PURPOSE: Record<ModelKind, string> = {
  image: "按模型聚合所有已接入网关与密钥，一眼对比各网关进价、管理启用状态与主备通道。",
  agent: "提示词助手：负责读图、改写提示词与对话辅助；同一时间只启用一个。",
};

type FilterMode = "all" | "enabled" | "multi";

export function GatewayManager({
  models, gateways, kind, edition = "kada",
}: {
  models: ManagedModel[];
  gateways: ManagedGateway[];
  kind: ModelKind;
  edition?: AppEdition;
}) {
  const router = useRouter();
  const shiguang = edition === "shiguang";
  const list = useMemo(() => models.filter((m) => m.kind === kind), [models, kind]);
  const [connectTarget, setConnectTarget] = useState<{ mode: "new" } | { mode: "existing"; gateway: ManagedGateway } | null>(null);
  const [showPrices, setShowPrices] = useState(false);
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");

  const enabledCount = list.filter((m) => m.enabled === 1).length;
  const multiChannelCount = list.filter((m) => m.connections.length > 1).length;
  const totalKeys = gateways.reduce((sum, gw) => sum + gw.keys.length, 0);

  const visibleModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...list]
      .filter((model) => {
        if (filter === "enabled" && model.enabled !== 1) return false;
        if (filter === "multi" && model.connections.length <= 1) return false;
        if (!q) return true;
        if (model.name.toLowerCase().includes(q) || model.modelId.toLowerCase().includes(q)) return true;
        return model.connections.some(
          (c) => c.gatewayName.toLowerCase().includes(q) || c.baseUrl.toLowerCase().includes(q) || c.keyLabel.toLowerCase().includes(q),
        );
      })
      .sort((a, b) => {
        if (a.enabled !== b.enabled) return b.enabled - a.enabled;
        if (b.connections.length !== a.connections.length) return b.connections.length - a.connections.length;
        return a.name.localeCompare(b.name);
      });
  }, [list, filter, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">
            {kind === "image" ? (shiguang ? "生图模型" : "团队生图模型") : "视觉助手模型"}
          </h2>
          <p className={`mt-1 max-w-2xl text-xs leading-relaxed ${subtle}`}>{PURPOSE[kind]}</p>
          <p className={`mt-1 text-xs ${subtle}`}>
            共 {list.length} 个模型（{enabledCount} 个已启用）· 已接入 {gateways.length} 个网关 / {totalKeys} 把 Key
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {kind === "image" && list.length > 0 && (
            <DccButton variant="secondary" size="md"
              onClick={() => { setShowPrices((v) => !v); setConnectTarget(null); setNotice(""); }}>
              快速配置售价
            </DccButton>
          )}
          <DccButton variant="accent" size="md" icon={<Plus size={13} />}
            onClick={() => { setConnectTarget({ mode: "new" }); setShowPrices(false); setNotice(""); }}>
            接入网关 / 加 Key
          </DccButton>
        </div>
      </div>

      <GatewayPoolBar
        gateways={gateways}
        onNotice={setNotice}
        onSyncModels={(gateway) => {
          setConnectTarget({ mode: "existing", gateway });
          setShowPrices(false);
          setNotice("");
        }}
      />

      {notice && <p role="status" className="text-xs text-emerald-300">{notice}</p>}

      {connectTarget && (
        <GatewayConnectPanel
          mode={connectTarget.mode}
          gateway={connectTarget.mode === "existing" ? connectTarget.gateway : undefined}
          models={list}
          kind={kind}
          onCancel={() => setConnectTarget(null)}
          onSaved={(summary) => {
            setConnectTarget(null);
            setNotice(summary);
            router.refresh();
          }}
        />
      )}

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

      {list.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {([
              { id: "all", label: `全部 (${list.length})` },
              { id: "enabled", label: `已启用 (${enabledCount})` },
              ...(multiChannelCount > 0 ? [{ id: "multi", label: `多通道 (${multiChannelCount})` }] : []),
            ] as Array<{ id: FilterMode; label: string }>).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-[2px] border px-2.5 py-1 text-[11px] transition-colors ${
                  filter === tab.id
                    ? "border-[var(--kada-amber)] text-[var(--kada-amber)]"
                    : "border-[var(--kada-border)] text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {list.length > 4 && (
            <label className="relative flex items-center">
              <Search size={12} className={`pointer-events-none absolute left-2.5 ${subtle}`} />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜模型、ID 或网关"
                aria-label="搜索模型或网关"
                className="kada-account-input h-7 w-52 pl-7 pr-2 text-xs"
              />
            </label>
          )}
        </div>
      )}

      {list.length === 0 && !connectTarget && (
        <div className="rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-5 text-sm text-[var(--kada-text-secondary)]">
          还没有接入模型。点击右上角「接入网关 / 加 Key」，填写网关地址和一把或多把 API Key，即可拉取并聚合模型。
        </div>
      )}

      {list.length > 0 && visibleModels.length === 0 && (
        <div className="rounded-[3px] border border-[var(--kada-border)] bg-[var(--kada-panel)] p-4 text-xs text-[var(--kada-text-secondary)]">
          没有符合筛选条件的模型。
        </div>
      )}

      <div className="space-y-2">
        {visibleModels.map((model) => (
          <ModelRowCard
            key={model.id}
            model={model}
            gateways={gateways}
            edition={edition}
            onNotice={setNotice}
          />
        ))}
      </div>
    </div>
  );
}

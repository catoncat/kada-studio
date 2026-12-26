"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, Plus, Search } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import type { ManagedGateway } from "@/lib/server/gateways";
import type { ManagedModel, ModelKind } from "@/lib/server/models";
import type { AppEdition } from "@/lib/edition";
import { GatewayConnectPanel } from "./GatewayConnectPanel";
import { GatewayPoolBar } from "./GatewayPoolBar";
import { ModelCard } from "./ModelCard";
import { ModelDetailModal } from "./ModelDetailModal";
import { groupModelsByFamily, sortModelsByPrice } from "./model-grouping";
import { PriceQuickConfig } from "./PriceQuickConfig";

const subtle = "text-[var(--kada-text-secondary)]";

type FilterMode = "active" | "all" | "multi";
type SortMode = "family" | "price";

export function GatewayManager({
  models, gateways, kind, edition = "kada",
}: {
  models: ManagedModel[];
  gateways: ManagedGateway[];
  kind: ModelKind;
  edition?: AppEdition;
}) {
  const router = useRouter();
  const list = useMemo(() => models.filter((m) => m.kind === kind), [models, kind]);
  const [connectTarget, setConnectTarget] = useState<{ mode: "new" } | { mode: "existing"; gateway: ManagedGateway } | null>(null);
  const [showPrices, setShowPrices] = useState(false);
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterMode>("active");
  const [sortBy, setSortBy] = useState<SortMode>("family");
  const [showDisabled, setShowDisabled] = useState(false);
  const [managingModelId, setManagingModelId] = useState<string | null>(null);

  const enabledList = useMemo(() => list.filter((m) => m.enabled === 1), [list]);
  const disabledList = useMemo(() => list.filter((m) => m.enabled !== 1), [list]);
  const multiCount = useMemo(() => list.filter((m) => m.connections.length > 1).length, [list]);

  const matchesQuery = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (model: ManagedModel) => {
      if (!q) return true;
      if (model.name.toLowerCase().includes(q) || model.modelId.toLowerCase().includes(q)) return true;
      return model.connections.some(
        (c) => c.gatewayName.toLowerCase().includes(q) || c.baseUrl.toLowerCase().includes(q) || c.keyLabel.toLowerCase().includes(q),
      );
    };
  }, [search]);

  const primaryModels = useMemo(() => {
    const base = filter === "multi"
      ? list.filter((m) => m.connections.length > 1)
      : filter === "all"
        ? enabledList
        : enabledList;
    return base.filter(matchesQuery);
  }, [enabledList, filter, list, matchesQuery]);

  const filteredDisabled = useMemo(
    () => (filter === "multi" ? [] : disabledList.filter(matchesQuery)),
    [disabledList, filter, matchesQuery],
  );

  const groupedPrimary = useMemo(
    () => (sortBy === "family" ? groupModelsByFamily(primaryModels) : [{ id: "by-price", label: "", models: sortModelsByPrice(primaryModels) }]),
    [primaryModels, sortBy],
  );

  const managingModel = managingModelId ? list.find((m) => m.id === managingModelId) ?? null : null;

  return (
    <div className="space-y-4">
      {/* 顶部紧凑操作栏：筛选 + 排序 + 搜索 + 核心按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-[3px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-0.5 text-xs">
            {([
              { id: "active", label: `已启用 ${enabledList.length}` },
              { id: "all", label: `全部 ${list.length}` },
              ...(multiCount > 0 ? [{ id: "multi", label: `多通道 ${multiCount}` }] : []),
            ] as Array<{ id: FilterMode; label: string }>).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilter(tab.id);
                  if (tab.id === "all") setShowDisabled(true);
                }}
                className={`cursor-pointer rounded-[2px] px-2.5 py-1 text-[11.5px] tabular-nums transition-colors ${
                  filter === tab.id
                    ? "bg-[var(--kada-panel)] font-medium text-[var(--kada-amber)]"
                    : `${subtle} hover:text-[var(--kada-text)]`
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {kind === "image" && list.length > 2 && (
            <div className="flex items-center rounded-[3px] border border-[var(--kada-border)] bg-[var(--kada-recessed)] p-0.5 text-xs">
              {([
                { id: "family", label: "按系列" },
                { id: "price", label: "按价格" },
              ] as Array<{ id: SortMode; label: string }>).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortBy(opt.id)}
                  className={`cursor-pointer rounded-[2px] px-2 py-1 text-[11.5px] transition-colors ${
                    sortBy === opt.id
                      ? "bg-[var(--kada-panel)] font-medium text-[var(--kada-text)]"
                      : `${subtle} hover:text-[var(--kada-text)]`
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {list.length > 4 && (
            <label className="flex h-8 items-center gap-1.5 rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-2.5 focus-within:border-[var(--kada-amber)]">
              <Search size={13} className={`shrink-0 ${subtle}`} />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜模型或网关"
                aria-label="搜索模型或网关"
                className="w-36 bg-transparent text-xs text-[var(--kada-text)] placeholder:text-[var(--kada-text-secondary)] focus:outline-none sm:w-44"
              />
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {kind === "image" && list.length > 0 && (
            <DccButton variant="secondary" size="md"
              onClick={() => { setShowPrices((v) => !v); setConnectTarget(null); setNotice(""); }}>
              快速配价
            </DccButton>
          )}
          <DccButton variant="accent" size="md" icon={<Plus size={13} />}
            onClick={() => { setConnectTarget({ mode: "new" }); setShowPrices(false); setNotice(""); }}>
            接入网关 / 加 Key
          </DccButton>
        </div>
      </div>

      {/* 极简网关与密钥池条 */}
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

      {list.length === 0 && !connectTarget && (
        <div className="rounded-[4px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-6 text-center">
          <p className={`text-sm ${subtle}`}>还没有接入任何模型</p>
          <div className="mt-3">
            <DccButton variant="accent" size="md" icon={<Plus size={13} />}
              onClick={() => setConnectTarget({ mode: "new" })}>
              接入第一个网关
            </DccButton>
          </div>
        </div>
      )}

      {/* 主区域：按系列/价格分组的 3 列卡片网格 */}
      {primaryModels.length > 0 && (
        <div className="space-y-5">
          {groupedPrimary.map((group) => (
            <section key={group.id} className="space-y-2.5">
              {group.label && (
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-semibold text-[var(--kada-text)]">{group.label}</h3>
                  <span className={`tabular-nums text-[11px] ${subtle}`}>{group.models.length}</span>
                  <div className="h-px flex-1 bg-[var(--kada-border)]/70" />
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {group.models.map((model) => (
                  <ModelCard
                    key={model.id}
                    model={model}
                    onManage={(m) => setManagingModelId(m.id)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {list.length > 0 && primaryModels.length === 0 && filteredDisabled.length === 0 && (
        <div className="rounded-[4px] border border-[var(--kada-border)] bg-[var(--kada-panel)] p-5 text-xs text-[var(--kada-text-secondary)]">
          没有符合筛选条件的模型。
        </div>
      )}

      {/* 已停用模型：默认折叠收纳在底部，不干扰主视线 */}
      {filteredDisabled.length > 0 && (
        <section className="space-y-2.5 pt-1">
          <button
            type="button"
            onClick={() => setShowDisabled((v) => !v)}
            className={`inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium transition-colors hover:text-[var(--kada-text)] ${subtle}`}
          >
            {showDisabled || Boolean(search.trim()) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>已停用模型（{filteredDisabled.length}）</span>
          </button>
          {(showDisabled || Boolean(search.trim())) && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {sortModelsByPrice(filteredDisabled).map((model) => (
                <ModelCard
                  key={model.id}
                  model={model}
                  onManage={(m) => setManagingModelId(m.id)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {managingModel && (
        <ModelDetailModal
          model={managingModel}
          gateways={gateways}
          edition={edition}
          onClose={() => setManagingModelId(null)}
          onNotice={setNotice}
        />
      )}
    </div>
  );
}

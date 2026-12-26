"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { DccButton } from "@/components/ui/dcc-primitives";
import type { ManagedModel, ModelConnection, ModelKind } from "@/lib/server/models";
import type { AppEdition } from "@/lib/edition";
import { GatewayCard } from "./GatewayCard";
import { GatewayConnectPanel } from "./GatewayConnectPanel";
import { PriceQuickConfig } from "./PriceQuickConfig";

const subtle = "text-[var(--kada-text-secondary)]";

const PURPOSE: Record<ModelKind, string> = {
  image: "工作台出图：时光成片、排版、改图等所有需要生成图片的场景。",
  agent: "提示词助手：负责读图、改写提示词与对话辅助；同一时间只启用一个。",
};

interface GatewayGroup { connection: ModelConnection; models: ManagedModel[] }

export function GatewayManager({ models, kind, edition = "kada" }: {
  models: ManagedModel[]; kind: ModelKind; edition?: AppEdition;
}) {
  const router = useRouter();
  const shiguang = edition === "shiguang";
  const list = models.filter((m) => m.kind === kind);
  const [adding, setAdding] = useState(false);
  const [showPrices, setShowPrices] = useState(false);
  const [notice, setNotice] = useState("");

  const groups = new Map<string, GatewayGroup>();
  for (const model of list) {
    for (const connection of model.connections) {
      const group = groups.get(connection.id) ?? { connection, models: [] };
      group.models.push(model);
      groups.set(connection.id, group);
    }
  }
  const gateways = [...groups.values()].sort((a, b) => a.connection.createdAt - b.connection.createdAt);
  const enabledModels = list.filter((m) => m.enabled === 1).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{kind === "image" ? (shiguang ? "生图网关与模型" : "团队生图网关与模型") : "视觉助手网关与模型"}</h2>
          <p className={`mt-1 max-w-2xl text-xs leading-relaxed ${subtle}`}>{PURPOSE[kind]}</p>
          <p className={`mt-1 text-xs ${subtle}`}>
            {gateways.length} 个网关 · {list.length} 个模型 · {enabledModels} 个已启用。先接入网关，再选择它提供的模型；同一模型可挂在多个网关下。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {kind === "image" && (
            <DccButton variant="secondary" size="md" onClick={() => { setShowPrices(true); setAdding(false); setNotice(""); }}>
              快速配置价格
            </DccButton>
          )}
          <DccButton variant="accent" size="md" icon={<Plus size={13} />}
            onClick={() => { setAdding(true); setShowPrices(false); setNotice(""); }}>
            接入网关
          </DccButton>
        </div>
      </div>

      {notice && <p role="status" className="text-emerald-300">{notice}</p>}

      {adding && (
        <GatewayConnectPanel
          mode="new" models={list} kind={kind}
          onCancel={() => setAdding(false)}
          onSaved={(count) => {
            setAdding(false);
            setNotice(`已接入 ${count} 个模型`);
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

      {gateways.length === 0 && !adding && (
        <div className="rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-5 text-sm text-[var(--kada-text-secondary)]">
          还没有接入网关。点击右上角「接入网关」，填写网关地址和 API Key，再选择要接入的模型。
        </div>
      )}

      {gateways.map((gateway) => (
        <GatewayCard
          key={gateway.connection.id}
          connection={gateway.connection}
          models={gateway.models}
          kind={kind}
          edition={edition}
          onChanged={() => undefined}
          onNotice={setNotice}
        />
      ))}
    </div>
  );
}

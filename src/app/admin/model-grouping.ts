import type { ManagedModel, ModelConnection } from "@/lib/server/models";

export interface ModelGroup {
  id: string;
  label: string;
  models: ManagedModel[];
}

export interface GatewaySummaryItem {
  gatewayId: string;
  gatewayName: string;
  keyCount: number;
  enabledKeys: number;
  minCostMicro: number | null;
  minPriority: number;
  minLatencyMs: number | null;
  healthDot: string;
  isPrimary: boolean;
}

export function is4kVariant(model: ManagedModel): boolean {
  return /(?:^|[-_\s])4k(?:$|[-_\s])/i.test(model.modelId) || /(?:^|[-_\s])4k(?:$|[-_\s])/i.test(model.name);
}

export function detectModelFamily(model: ManagedModel): { id: string; label: string; rank: number } {
  const hay = `${model.modelId} ${model.name}`.toLowerCase();
  if (/gpt-?image/.test(hay)) return { id: "gpt-image", label: "GPT Image 系列", rank: 1 };
  if (/gemini|nano-?banana|imagen/.test(hay)) return { id: "gemini", label: "Gemini / Nano Banana 系列", rank: 2 };
  if (/flux|kontext/.test(hay)) return { id: "flux", label: "Flux 系列", rank: 3 };
  if (/seedream|doubao|jimeng|kolors|qwen/.test(hay)) return { id: "domestic", label: "国产视觉系列", rank: 4 };
  return { id: "other", label: "其他模型", rank: 9 };
}

function versionScore(modelId: string): number {
  const m = modelId.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

export function sortModelsWithinGroup(models: ManagedModel[]): ManagedModel[] {
  return [...models].sort((a, b) => {
    const a4k = is4kVariant(a) ? 1 : 0;
    const b4k = is4kVariant(b) ? 1 : 0;
    if (a4k !== b4k) return a4k - b4k;
    const pa = a.pricePerImageMicroCny ?? Number.MAX_SAFE_INTEGER;
    const pb = b.pricePerImageMicroCny ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    const va = versionScore(a.modelId);
    const vb = versionScore(b.modelId);
    if (va !== vb) return vb - va;
    return a.name.localeCompare(b.name);
  });
}

export function sortModelsByPrice(models: ManagedModel[]): ManagedModel[] {
  return [...models].sort((a, b) => {
    const pa = a.pricePerImageMicroCny ?? Number.MAX_SAFE_INTEGER;
    const pb = b.pricePerImageMicroCny ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    return a.name.localeCompare(b.name);
  });
}

export function groupModelsByFamily(models: ManagedModel[]): ModelGroup[] {
  const buckets = new Map<string, { label: string; rank: number; models: ManagedModel[] }>();
  for (const model of models) {
    const fam = detectModelFamily(model);
    const bucket = buckets.get(fam.id) ?? { label: fam.label, rank: fam.rank, models: [] };
    bucket.models.push(model);
    buckets.set(fam.id, bucket);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[1].rank - b[1].rank)
    .map(([id, b]) => ({ id, label: b.label, models: sortModelsWithinGroup(b.models) }));
}

export function summarizeModelGateways(connections: ModelConnection[]): GatewaySummaryItem[] {
  const byGw = new Map<string, ModelConnection[]>();
  for (const c of connections) {
    const arr = byGw.get(c.gatewayId) ?? [];
    arr.push(c);
    byGw.set(c.gatewayId, arr);
  }
  const items: GatewaySummaryItem[] = [];
  const now = Date.now();
  for (const [gatewayId, list] of byGw) {
    const enabled = list.filter((c) => c.enabled === 1);
    const activeCosts = enabled.map((c) => c.costPerImageMicroCny).filter((v): v is number => v != null);
    const allCosts = list.map((c) => c.costPerImageMicroCny).filter((v): v is number => v != null);
    const minCostMicro = activeCosts.length ? Math.min(...activeCosts) : (allCosts.length ? Math.min(...allCosts) : null);
    const minPriority = Math.min(...(enabled.length ? enabled : list).map((c) => c.priority));
    const latencies = list.map((c) => c.lastLatencyMs).filter((v): v is number => v != null);
    const anyHealthy = enabled.some((c) => !c.lastError && (!c.cooldownUntil || c.cooldownUntil <= now));
    const anyError = enabled.some((c) => Boolean(c.lastError) || (c.cooldownUntil != null && c.cooldownUntil > now));
    const healthDot = enabled.length === 0 ? "bg-zinc-500"
      : anyHealthy && !anyError ? "bg-emerald-400"
      : anyHealthy ? "bg-amber-400" : "bg-rose-400";
    items.push({
      gatewayId,
      gatewayName: list[0].gatewayName,
      keyCount: list.length,
      enabledKeys: enabled.length,
      minCostMicro,
      minPriority,
      minLatencyMs: latencies.length ? Math.min(...latencies) : null,
      healthDot,
      isPrimary: false,
    });
  }
  items.sort((a, b) => {
    if ((a.enabledKeys > 0) !== (b.enabledKeys > 0)) return a.enabledKeys > 0 ? -1 : 1;
    if (a.minPriority !== b.minPriority) return a.minPriority - b.minPriority;
    return (a.minCostMicro ?? Number.MAX_SAFE_INTEGER) - (b.minCostMicro ?? Number.MAX_SAFE_INTEGER);
  });
  const firstActive = items.find((i) => i.enabledKeys > 0);
  if (firstActive && items.length > 1) firstActive.isPrimary = true;
  return items;
}

export function formatCardYuan(microCny: number | null | undefined): string {
  if (microCny == null || !Number.isFinite(microCny) || microCny < 0) return "";
  const yuan = microCny / 1_000_000;
  if (yuan === 0) return "¥0";
  if (yuan >= 0.1) return `¥${yuan.toFixed(2)}`;
  return `¥${Number(yuan.toFixed(4))}`;
}

export function cleanCardDisplayName(name: string, is4k: boolean): string {
  if (!is4k) return name;
  return name.replace(/(?:[-_\s]+)4k$/i, "").trim() || name;
}

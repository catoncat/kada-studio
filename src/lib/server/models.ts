import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { imageSizesForModel, normalizeImageSizes } from "@/lib/image-output";
import { isAutoImageModelId, resolveImageModelForSpec } from "@/lib/model-routing";
import type { BillingOwner, DeliveryMode } from "@/types/billing";
import { db, transaction } from "./database";
import {
  defaultGatewayName, ensureGatewayAndKeysTx, ensureGatewaysBackfilled,
  keyHintOf, parseGatewayKeyList, resolveGatewayCredentials,
} from "./gateways";
import { getCooledDownImageModelIds } from "./model-health";
import {
  decryptSecret, encryptSecret, hasFiniteNonNeg, MICRO_PER_YUAN, ModelInputError,
  parseApiKey, parseBaseUrl, parseBillingOwner, parseDeliveryMode, parseMaxConcurrency,
  parseOptionalPriceField, resolveEffectiveDeliveryMode, text,
} from "./model-input";

export {
  decryptSecret, encryptSecret, ModelInputError, parseApiKey, parseBaseUrl,
  parseBillingOwner, parseDeliveryMode, parseYuanToMicroCny, parseMicroCny,
  resolveEffectiveDeliveryMode,
} from "./model-input";
export { resolveGatewayCredentials as resolveGateway } from "./gateways";

export type ModelKind = "image" | "agent";
export type PriceUnit = "per_image" | "per_request" | "per_call";

function normalizePriceUnit(value: unknown): PriceUnit | null {
  return value === "per_image" || value === "per_request" || value === "per_call" ? value : null;
}

export interface ModelConnection {
  id: string;
  modelRowId: string;
  gatewayId: string;
  gatewayName: string;
  gatewayKeyId: string;
  keyLabel: string;
  keyHint: string;
  baseUrl: string;
  enabled: number;
  priority: number;
  costPerImageMicroCny: number | null;
  maxConcurrency: number | null;
  cooldownUntil: number | null;
  lastCheckedAt: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  createdAt: number;
}

export interface ManagedModel {
  id: string;
  name: string;
  kind: ModelKind;
  modelId: string;
  baseUrl: string;
  enabled: number;
  billingOwner: BillingOwner;
  deliveryMode: DeliveryMode;
  pricePerImageMicroCny: number | null;
  priceInputPerMMicroCny: number | null;
  priceOutputPerMMicroCny: number | null;
  officialPriceMicroCny: number | null;
  officialPriceUnit: PriceUnit | null;
  officialPriceSource: string | null;
  officialPriceUpdatedAt: number | null;
  outputSizes?: string[];
  connections: ModelConnection[];
}

interface ModelRow extends Omit<ManagedModel, "outputSizes" | "connections"> {
  sizeList: string | null;
}

export interface ConnectionRow {
  id: string;
  modelRowId: string;
  gatewayId: string | null;
  gatewayName: string | null;
  gatewayKeyId: string | null;
  keyLabel: string | null;
  baseUrl: string;
  encryptedKey: string;
  enabled: number;
  priority: number;
  costPerImageMicroCny: number | null;
  maxConcurrency: number | null;
  cooldownUntil: number | null;
  lastCheckedAt: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  createdAt: number;
}

export interface UpstreamModel extends ManagedModel {
  apiKey: string;
  connectionId: string;
}

export function computeModelUsageCost(
  model: {
    pricePerImageMicroCny?: number | null;
    priceInputPerMMicroCny?: number | null;
    priceOutputPerMMicroCny?: number | null;
  },
  params: { images?: number | null; inputTokens?: number | null; outputTokens?: number | null },
): { costMicroCny: number | null; snapshot: string | null } {
  const images = hasFiniteNonNeg(params.images) ? params.images : 0;
  if (images > 0 && hasFiniteNonNeg(model.pricePerImageMicroCny)) {
    return {
      costMicroCny: Math.round(images * model.pricePerImageMicroCny),
      snapshot: JSON.stringify({ mode: "per_image", pricePerImageMicroCny: model.pricePerImageMicroCny }),
    };
  }
  const pIn = hasFiniteNonNeg(model.priceInputPerMMicroCny) ? model.priceInputPerMMicroCny : null;
  const pOut = hasFiniteNonNeg(model.priceOutputPerMMicroCny) ? model.priceOutputPerMMicroCny : null;
  const inputTokens = hasFiniteNonNeg(params.inputTokens) ? params.inputTokens : null;
  const outputTokens = hasFiniteNonNeg(params.outputTokens) ? params.outputTokens : null;
  if ((pIn !== null || pOut !== null) && (inputTokens !== null || outputTokens !== null)) {
    return {
      costMicroCny: Math.round(((inputTokens ?? 0) * (pIn ?? 0) + (outputTokens ?? 0) * (pOut ?? 0)) / MICRO_PER_YUAN),
      snapshot: JSON.stringify({ mode: "per_token", priceInputPerMMicroCny: model.priceInputPerMMicroCny ?? null, priceOutputPerMMicroCny: model.priceOutputPerMMicroCny ?? null }),
    };
  }
  return { costMicroCny: null, snapshot: null };
}

const MODEL_COLUMNS = `id, name, kind, model_id AS modelId, base_url AS baseUrl, enabled,
  billing_owner AS billingOwner, delivery_mode AS deliveryMode,
  price_per_image_micro_cny AS pricePerImageMicroCny,
  price_input_per_m_micro_cny AS priceInputPerMMicroCny,
  price_output_per_m_micro_cny AS priceOutputPerMMicroCny,
  official_price_micro_cny AS officialPriceMicroCny,
  official_price_unit AS officialPriceUnit,
  official_price_source AS officialPriceSource,
  official_price_updated_at AS officialPriceUpdatedAt,
  (SELECT sizes FROM model_image_sizes WHERE model_image_sizes.model_id = models.id) AS sizeList`;

const CONNECTION_JOIN_SELECT = `
  SELECT c.id, c.model_id AS modelRowId, c.gateway_id AS gatewayId, g.name AS gatewayName,
    c.gateway_key_id AS gatewayKeyId, k.label AS keyLabel, c.base_url AS baseUrl,
    c.encrypted_key AS encryptedKey, c.enabled, c.priority,
    c.cost_per_image_micro_cny AS costPerImageMicroCny,
    c.max_concurrency AS maxConcurrency, c.cooldown_until AS cooldownUntil,
    c.last_checked_at AS lastCheckedAt, c.last_latency_ms AS lastLatencyMs,
    c.last_error AS lastError, c.created_at AS createdAt
  FROM model_connections c
  LEFT JOIN gateways g ON g.id = c.gateway_id
  LEFT JOIN gateway_keys k ON k.id = c.gateway_key_id
`;

function describeModel({ sizeList, ...model }: ModelRow, connections: ModelConnection[] = []): ManagedModel {
  const billingOwner: BillingOwner = model.billingOwner === "customer" ? "customer" : "provider";
  return {
    ...model,
    baseUrl: connections[0]?.baseUrl ?? model.baseUrl,
    billingOwner,
    deliveryMode: resolveEffectiveDeliveryMode(billingOwner, model.deliveryMode),
    pricePerImageMicroCny: hasFiniteNonNeg(model.pricePerImageMicroCny) ? model.pricePerImageMicroCny : null,
    priceInputPerMMicroCny: hasFiniteNonNeg(model.priceInputPerMMicroCny) ? model.priceInputPerMMicroCny : null,
    priceOutputPerMMicroCny: hasFiniteNonNeg(model.priceOutputPerMMicroCny) ? model.priceOutputPerMMicroCny : null,
    officialPriceMicroCny: hasFiniteNonNeg(model.officialPriceMicroCny) ? model.officialPriceMicroCny : null,
    officialPriceUnit: normalizePriceUnit(model.officialPriceUnit),
    officialPriceSource: typeof model.officialPriceSource === "string" && model.officialPriceSource.trim() ? model.officialPriceSource.trim() : null,
    officialPriceUpdatedAt: typeof model.officialPriceUpdatedAt === "number" && Number.isFinite(model.officialPriceUpdatedAt) ? model.officialPriceUpdatedAt : null,
    outputSizes: model.kind === "image"
      ? imageSizesForModel(model.modelId, normalizeImageSizes(sizeList ? JSON.parse(sizeList) : []))
      : undefined,
    connections,
  };
}

function publicConnection(row: ConnectionRow): ModelConnection {
  let hint = "••••";
  try {
    hint = keyHintOf(decryptSecret(row.encryptedKey));
  } catch {
    hint = "••••";
  }
  return {
    id: row.id,
    modelRowId: row.modelRowId,
    gatewayId: row.gatewayId ?? row.baseUrl,
    gatewayName: row.gatewayName || defaultGatewayName(row.baseUrl),
    gatewayKeyId: row.gatewayKeyId ?? row.id,
    keyLabel: row.keyLabel || "",
    keyHint: hint,
    baseUrl: row.baseUrl,
    enabled: row.enabled,
    priority: row.priority,
    costPerImageMicroCny: hasFiniteNonNeg(row.costPerImageMicroCny) ? row.costPerImageMicroCny : null,
    maxConcurrency: row.maxConcurrency,
    cooldownUntil: row.cooldownUntil,
    lastCheckedAt: row.lastCheckedAt,
    lastLatencyMs: row.lastLatencyMs,
    lastError: row.lastError,
    createdAt: row.createdAt,
  };
}

function sortConnectionsForDisplay(list: ModelConnection[]): ModelConnection[] {
  return [...list].sort((a, b) => {
    if (a.enabled !== b.enabled) return b.enabled - a.enabled;
    if (a.priority !== b.priority) return a.priority - b.priority;
    const costA = a.costPerImageMicroCny ?? Number.MAX_SAFE_INTEGER;
    const costB = b.costPerImageMicroCny ?? Number.MAX_SAFE_INTEGER;
    if (costA !== costB) return costA - costB;
    return a.createdAt - b.createdAt;
  });
}

function connectionsByModel(connection: DatabaseSync = db()): Map<string, ModelConnection[]> {
  ensureGatewaysBackfilled(connection);
  const rows = connection.prepare(`${CONNECTION_JOIN_SELECT} ORDER BY c.priority, c.created_at, c.id`)
    .all() as unknown as ConnectionRow[];
  const map = new Map<string, ModelConnection[]>();
  for (const row of rows) {
    const list = map.get(row.modelRowId) ?? [];
    list.push(publicConnection(row));
    map.set(row.modelRowId, list);
  }
  for (const [key, list] of map) map.set(key, sortConnectionsForDisplay(list));
  return map;
}

function storedConnections(modelRowId: string, connection: DatabaseSync = db()): ConnectionRow[] {
  ensureGatewaysBackfilled(connection);
  return connection.prepare(`${CONNECTION_JOIN_SELECT} WHERE c.model_id = ? ORDER BY c.priority, c.created_at, c.id`)
    .all(modelRowId) as unknown as ConnectionRow[];
}

export function listManagedModels(): ManagedModel[] {
  const grouped = connectionsByModel();
  const rows = db().prepare(`SELECT ${MODEL_COLUMNS} FROM models ORDER BY kind, created_at, id`)
    .all() as unknown as ModelRow[];
  return rows.map((row) => describeModel(row, grouped.get(row.id) ?? []));
}

export function listEnabledModels() {
  const cooledDown = new Set(getCooledDownImageModelIds());
  const models = listManagedModels().filter((model) => model.enabled === 1 && model.connections.some((c) => c.enabled === 1));
  return models.map(({ name, kind, modelId, outputSizes, deliveryMode, pricePerImageMicroCny, connections }) => {
    const allCooling = connections.length > 0 && connections.every((c) => (c.cooldownUntil ?? 0) > Date.now());
    return {
      name, kind, modelId, outputSizes, deliveryMode,
      ...(kind === "image" && (cooledDown.has(modelId.trim().toLowerCase()) || allCooling) ? { coolingDown: true } : {}),
      ...(kind === "image" && pricePerImageMicroCny !== null ? { pricePerImageMicroCny } : {}),
    };
  });
}

const roundRobin = new Map<string, number>();

/**
 * 调度顺序：
 * 1. 按手动优先级（priority 越小越优先），同优先级按通道进价（便宜优先，未填进价排在已标价之后）；
 * 2. 同一档位（如同一网关的多把 Key 或同价网关）自动轮询分摊并发；
 * 3. 健康通道优先，全部冷却时回退到冷却池。
 */
function buildTieredCandidates(connections: ConnectionRow[], excludeIds?: string[]): ConnectionRow[] {
  const excluded = new Set(excludeIds ?? []);
  const enabled = connections.filter((c) => c.enabled === 1 && !excluded.has(c.id));
  if (enabled.length === 0) return [];
  const now = Date.now();
  const healthy = enabled.filter((c) => !c.cooldownUntil || c.cooldownUntil <= now);
  const cooling = enabled.filter((c) => c.cooldownUntil != null && c.cooldownUntil > now);
  const modelKey = enabled[0]?.modelRowId ?? "";
  const cursor = roundRobin.get(modelKey) ?? 0;

  const orderPool = (pool: ConnectionRow[]): ConnectionRow[] => {
    const tiers = new Map<string, { priority: number; cost: number; items: ConnectionRow[] }>();
    for (const item of pool) {
      const cost = hasFiniteNonNeg(item.costPerImageMicroCny) ? item.costPerImageMicroCny : Number.MAX_SAFE_INTEGER;
      const tierKey = `${item.priority}:${cost}`;
      const tier = tiers.get(tierKey) ?? { priority: item.priority, cost, items: [] };
      tier.items.push(item);
      tiers.set(tierKey, tier);
    }
    const sortedTiers = [...tiers.values()].sort((a, b) => (a.priority - b.priority) || (a.cost - b.cost));
    const ordered: ConnectionRow[] = [];
    for (const tier of sortedTiers) {
      const len = tier.items.length;
      const start = cursor % len;
      for (let i = 0; i < len; i += 1) ordered.push(tier.items[(start + i) % len]);
    }
    return ordered;
  };

  return [...orderPool(healthy), ...orderPool(cooling)];
}

function pickHealthyConnection(connections: ConnectionRow[], excludeIds?: string[]): ConnectionRow | undefined {
  const ordered = buildTieredCandidates(connections, excludeIds);
  const chosen = ordered[0];
  if (chosen) roundRobin.set(chosen.modelRowId, (roundRobin.get(chosen.modelRowId) ?? 0) + 1);
  return chosen;
}

export function findModel(kind: ModelKind, modelId = "", connection: DatabaseSync = db()): UpstreamModel | undefined {
  const row = connection.prepare(`
    SELECT ${MODEL_COLUMNS} FROM models
    WHERE kind = ? AND enabled = 1 AND (? = '' OR model_id = ?)
    ORDER BY created_at, id LIMIT 1
  `).get(kind, modelId, modelId) as unknown as ModelRow | undefined;
  if (!row) return undefined;
  const connections = storedConnections(row.id, connection);
  const picked = pickHealthyConnection(connections);
  if (!picked) return undefined;
  const publicConnections = sortConnectionsForDisplay(connections.map(publicConnection));
  return {
    ...describeModel(row, publicConnections),
    baseUrl: picked.baseUrl,
    apiKey: decryptSecret(picked.encryptedKey),
    connectionId: picked.id,
  };
}

export function resolveImageModel(
  requestedModelId = "",
  options?: { resolution?: string; ratio?: string; mode?: string; excludeModelIds?: string[] },
): UpstreamModel | undefined {
  const resolved = resolveImageModelForSpec({
    requestedModelId,
    resolution: options?.resolution,
    ratio: options?.ratio,
    mode: options?.mode,
    models: listEnabledModels(),
    excludeModelIds: options?.excludeModelIds,
    deprioritizeModelIds: isAutoImageModelId(requestedModelId) ? getCooledDownImageModelIds() : undefined,
  });
  return resolved ? findModel("image", resolved.modelId) : undefined;
}

export function findModelRowId(kind: ModelKind, modelId: string, connection: DatabaseSync = db()): string | undefined {
  const row = connection.prepare("SELECT id FROM models WHERE kind = ? AND model_id = ? LIMIT 1")
    .get(kind, modelId) as { id: string } | undefined;
  return row?.id;
}

export function upstreamModelForConnection(
  modelRowId: string, connectionId: string, connection: DatabaseSync = db(),
): UpstreamModel | undefined {
  const row = connection.prepare(`SELECT ${MODEL_COLUMNS} FROM models WHERE id = ?`).get(modelRowId) as unknown as ModelRow | undefined;
  if (!row) return undefined;
  const connections = storedConnections(modelRowId, connection);
  const picked = connections.find((c) => c.id === connectionId);
  if (!picked) return undefined;
  const publicConnections = sortConnectionsForDisplay(connections.map(publicConnection));
  return {
    ...describeModel(row, publicConnections),
    baseUrl: picked.baseUrl,
    apiKey: decryptSecret(picked.encryptedKey),
    connectionId: picked.id,
  };
}

export function selectConnectionForAttempt(
  modelRowId: string,
  excludeConnectionIds: string[] = [],
  connection: DatabaseSync = db(),
): { connection: ConnectionRow; model: ModelRow } | undefined {
  const row = connection.prepare(`SELECT ${MODEL_COLUMNS} FROM models WHERE id = ?`).get(modelRowId) as unknown as ModelRow | undefined;
  if (!row) return undefined;
  const candidates = buildTieredCandidates(storedConnections(modelRowId, connection), excludeConnectionIds);
  if (candidates.length === 0) return undefined;
  const now = Date.now();
  const fallbackLimit = Number(process.env.KADA_UPSTREAM_CONCURRENCY || 6);
  const globalLimit = Number.isInteger(fallbackLimit) && fallbackLimit > 0 ? Math.min(fallbackLimit, 24) : 6;
  for (const candidate of candidates) {
    const limit = candidate.maxConcurrency ?? globalLimit;
    const occupied = connection.prepare(
      "SELECT COUNT(*) AS count FROM usage WHERE connection_id = ? AND status = 'pending' AND lease_until > ?",
    ).get(candidate.id, now) as { count: number };
    if (occupied.count < limit) {
      roundRobin.set(modelRowId, (roundRobin.get(modelRowId) ?? 0) + 1);
      return { connection: candidate, model: row };
    }
  }
  return undefined;
}

export function connectionCredentials(connectionId: string): { baseUrl: string; apiKey: string } {
  return resolveGatewayCredentials({ connectionId });
}

interface ResolvedTargetKey {
  gatewayId: string;
  gatewayKeyId: string;
  baseUrl: string;
  encryptedKey: string;
  maxConcurrency: number | null;
}

function resolveTargetKeysTx(connection: DatabaseSync, input: Record<string, unknown>): ResolvedTargetKey[] {
  ensureGatewaysBackfilled(connection);
  if (typeof input.gatewayKeyId === "string" && input.gatewayKeyId) {
    const row = connection.prepare(`
      SELECT k.id AS gatewayKeyId, k.gateway_id AS gatewayId, g.base_url AS baseUrl,
        k.encrypted_key AS encryptedKey, k.max_concurrency AS maxConcurrency
      FROM gateway_keys k JOIN gateways g ON g.id = k.gateway_id WHERE k.id = ?
    `).get(input.gatewayKeyId) as ResolvedTargetKey | undefined;
    if (!row) throw new ModelInputError("指定的 API Key 不存在");
    return [row];
  }
  if (typeof input.gatewayId === "string" && input.gatewayId) {
    const wantedIds = Array.isArray(input.gatewayKeyIds)
      ? input.gatewayKeyIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
    const rows = connection.prepare(`
      SELECT k.id AS gatewayKeyId, k.gateway_id AS gatewayId, g.base_url AS baseUrl,
        k.encrypted_key AS encryptedKey, k.max_concurrency AS maxConcurrency, k.enabled
      FROM gateway_keys k JOIN gateways g ON g.id = k.gateway_id
      WHERE k.gateway_id = ? ORDER BY k.created_at, k.id
    `).all(input.gatewayId) as unknown as Array<ResolvedTargetKey & { enabled: number }>;
    const filtered = wantedIds.length > 0
      ? rows.filter((r) => wantedIds.includes(r.gatewayKeyId))
      : rows.filter((r) => r.enabled === 1);
    const chosen = filtered.length > 0 ? filtered : rows;
    if (chosen.length === 0) throw new ModelInputError("该网关下没有可用的 API Key");
    return chosen;
  }
  if (typeof input.connectionId === "string" && input.connectionId) {
    const row = connection.prepare(`
      SELECT gateway_id AS gatewayId, gateway_key_id AS gatewayKeyId, base_url AS baseUrl,
        encrypted_key AS encryptedKey, max_concurrency AS maxConcurrency
      FROM model_connections WHERE id = ?
    `).get(input.connectionId) as ResolvedTargetKey | undefined;
    if (!row || !row.gatewayId || !row.gatewayKeyId) throw new ModelInputError("此网关连接已移除，请重新接入");
    return [row];
  }
  const baseUrl = parseBaseUrl(input.baseUrl);
  const name = typeof input.gatewayName === "string" ? input.gatewayName : (typeof input.name === "string" ? input.name : "");
  const keys = parseGatewayKeyList(input);
  const { gatewayId, keyIds } = ensureGatewayAndKeysTx(connection, { baseUrl, name, keys });
  const rows = connection.prepare(`
    SELECT k.id AS gatewayKeyId, k.gateway_id AS gatewayId, g.base_url AS baseUrl,
      k.encrypted_key AS encryptedKey, k.max_concurrency AS maxConcurrency
    FROM gateway_keys k JOIN gateways g ON g.id = k.gateway_id WHERE k.gateway_id = ?
  `).all(gatewayId) as unknown as ResolvedTargetKey[];
  const idSet = new Set(keyIds);
  return rows.filter((r) => idSet.has(r.gatewayKeyId));
}

export function addModelConnection(modelRowId: string, input: Record<string, unknown>) {
  const priority = typeof input.priority === "number" && Number.isFinite(input.priority) ? Math.round(input.priority) : 0;
  const maxConcurrency = input.maxConcurrency === undefined ? undefined : parseMaxConcurrency(input.maxConcurrency);
  const cost = parseOptionalPriceField(input, "costPerImageYuan", "costPerImageMicroCny", "通道进价");

  return transaction((connection) => {
    const model = connection.prepare("SELECT id FROM models WHERE id = ?").get(modelRowId);
    if (!model) throw new ModelInputError("模型不存在");
    const targetKeys = resolveTargetKeysTx(connection, input);
    const checkDup = connection.prepare("SELECT 1 FROM model_connections WHERE model_id = ? AND gateway_key_id = ? LIMIT 1");
    const insertConn = connection.prepare(`
      INSERT INTO model_connections
        (id, model_id, base_url, encrypted_key, enabled, priority, max_concurrency, created_at, gateway_id, gateway_key_id, cost_per_image_micro_cny)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `);
    let added = 0;
    const now = Date.now();
    for (const target of targetKeys) {
      if (checkDup.get(modelRowId, target.gatewayKeyId)) continue;
      insertConn.run(
        randomUUID(), modelRowId, target.baseUrl, target.encryptedKey,
        priority, maxConcurrency === undefined ? target.maxConcurrency : maxConcurrency,
        now, target.gatewayId, target.gatewayKeyId, cost.provided ? cost.value : null,
      );
      added += 1;
    }
    if (added === 0) throw new ModelInputError("该模型已经挂入了所选网关密钥");
    return { added };
  });
}

export function updateModelConnection(connectionId: string, input: Record<string, unknown>) {
  const current = db().prepare("SELECT * FROM model_connections WHERE id = ?").get(connectionId) as unknown as {
    id: string; model_id: string; base_url: string; encrypted_key: string; enabled: number;
    priority: number; max_concurrency: number | null; cost_per_image_micro_cny: number | null;
  } | undefined;
  if (!current) throw new ModelInputError("网关连接不存在");
  const nextBaseUrl = input.baseUrl !== undefined ? parseBaseUrl(input.baseUrl) : current.base_url;
  const rawKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  const nextKey = rawKey ? parseApiKey(rawKey) : null;
  if (nextBaseUrl !== current.base_url && !nextKey) {
    throw new ModelInputError("更换上游地址时，请填写新地址对应的 API Key");
  }
  const nextEnabled = typeof input.enabled === "boolean" ? Number(input.enabled) : current.enabled;
  const nextPriority = typeof input.priority === "number" && Number.isFinite(input.priority)
    ? Math.max(0, Math.min(99, Math.round(input.priority)))
    : current.priority;
  const nextMaxConcurrency = input.maxConcurrency === undefined
    ? current.max_concurrency
    : parseMaxConcurrency(input.maxConcurrency);
  const cost = parseOptionalPriceField(input, "costPerImageYuan", "costPerImageMicroCny", "通道进价");
  const nextCost = cost.provided ? cost.value : current.cost_per_image_micro_cny;

  transaction((connection) => {
    connection.prepare(`
      UPDATE model_connections
      SET base_url = ?, encrypted_key = COALESCE(?, encrypted_key),
        enabled = ?, priority = ?, max_concurrency = ?, cost_per_image_micro_cny = ?
      WHERE id = ?
    `).run(
      nextBaseUrl,
      nextKey ? encryptSecret(nextKey) : null,
      nextEnabled,
      nextPriority,
      nextMaxConcurrency,
      nextCost,
      connectionId,
    );
  });
}

export function deleteModelConnection(connectionId: string) {
  transaction((connection) => {
    const row = connection.prepare("SELECT model_id AS modelId FROM model_connections WHERE id = ?").get(connectionId) as { modelId: string } | undefined;
    if (!row) throw new ModelInputError("网关连接不存在");
    connection.prepare("DELETE FROM model_connections WHERE id = ?").run(connectionId);
    const remaining = connection.prepare("SELECT COUNT(*) AS count FROM model_connections WHERE model_id = ?").get(row.modelId) as { count: number };
    if (remaining.count === 0) connection.prepare("DELETE FROM models WHERE id = ?").run(row.modelId);
  });
}

export function recordConnectionHealth(connectionId: string, result: {
  ok: boolean; latencyMs?: number; status?: number; error?: string;
}, connection: DatabaseSync = db()) {
  if (!connectionId) return;
  const now = Date.now();
  if (result.ok) {
    connection.prepare(`UPDATE model_connections SET last_checked_at = ?, last_latency_ms = ?, last_error = NULL, cooldown_until = NULL WHERE id = ?`)
      .run(now, result.latencyMs ?? null, connectionId);
    return;
  }
  const cooldown = result.status === 429 || (result.status ?? 0) >= 500 ? now + 60_000 : null;
  connection.prepare(`UPDATE model_connections SET last_checked_at = ?, last_latency_ms = ?, last_error = ?,
    cooldown_until = COALESCE(?, cooldown_until) WHERE id = ?`)
    .run(now, result.latencyMs ?? null, result.error?.slice(0, 300) ?? "测试失败", cooldown, connectionId);
}

export function recordGatewayHealth(target: { gatewayKeyId?: string; gatewayId?: string }, result: {
  ok: boolean; latencyMs?: number; error?: string;
}, connection: DatabaseSync = db()) {
  const now = Date.now();
  const where = target.gatewayKeyId ? "gateway_key_id = ?" : target.gatewayId ? "gateway_id = ?" : "";
  const arg = target.gatewayKeyId || target.gatewayId;
  if (!where || !arg) return;
  if (result.ok) {
    connection.prepare(`UPDATE model_connections SET last_checked_at = ?, last_latency_ms = ?, last_error = NULL, cooldown_until = NULL WHERE ${where}`)
      .run(now, result.latencyMs ?? null, arg);
  } else {
    connection.prepare(`UPDATE model_connections SET last_checked_at = ?, last_latency_ms = ?, last_error = ? WHERE ${where}`)
      .run(now, result.latencyMs ?? null, result.error?.slice(0, 300) ?? "测试失败", arg);
  }
}

export function addGatewayModels(input: Record<string, unknown>) {
  if (!Array.isArray(input.models) || input.models.length < 1 || input.models.length > 80) {
    throw new ModelInputError("每次请选择 1–80 个模型");
  }
  const defaultBillingOwner = parseBillingOwner(input.billingOwner);
  const explicitDefaultDeliveryMode =
    input.deliveryMode === "proxy" || input.deliveryMode === "direct"
      ? input.deliveryMode
      : input.deliveryMode === undefined || input.deliveryMode === null || input.deliveryMode === ""
        ? undefined
        : (() => { throw new ModelInputError("请选择有效的调用方式"); })();
  const defaultPricePerImage = parseOptionalPriceField(input, "pricePerImageYuan", "pricePerImageMicroCny", "单张图片价格").value;
  const defaultCostPerImage = parseOptionalPriceField(input, "costPerImageYuan", "costPerImageMicroCny", "通道进价").value;
  const defaultPriceInput = parseOptionalPriceField(input, "priceInputPerMYuan", "priceInputPerMMicroCny", "输入单价").value;
  const defaultPriceOutput = parseOptionalPriceField(input, "priceOutputPerMYuan", "priceOutputPerMMicroCny", "输出单价").value;

  const selected = input.models.map((item: unknown) => {
    if (!item || typeof item !== "object") throw new ModelInputError("模型选择无效");
    const rec = item as Record<string, unknown>;
    const { kind, name, modelId, imageSizes } = rec;
    if (kind !== "image" && kind !== "agent") throw new ModelInputError("请选择模型用途");
    const billingOwner = rec.billingOwner !== undefined ? parseBillingOwner(rec.billingOwner) : defaultBillingOwner;
    const deliveryMode: DeliveryMode = rec.deliveryMode !== undefined
      ? parseDeliveryMode(rec.deliveryMode, billingOwner)
      : parseDeliveryMode(explicitDefaultDeliveryMode, billingOwner);
    const perImage = parseOptionalPriceField(rec, "pricePerImageYuan", "pricePerImageMicroCny", "单张图片价格");
    const perCost = parseOptionalPriceField(rec, "costPerImageYuan", "costPerImageMicroCny", "通道进价");
    const perInput = parseOptionalPriceField(rec, "priceInputPerMYuan", "priceInputPerMMicroCny", "输入单价");
    const perOutput = parseOptionalPriceField(rec, "priceOutputPerMYuan", "priceOutputPerMMicroCny", "输出单价");
    return {
      kind, name: text(name, "显示名称", 100), modelId: text(modelId, "模型 ID", 200),
      imageSizes: normalizeImageSizes(imageSizes), billingOwner, deliveryMode,
      pricePerImageMicroCny: perImage.provided ? perImage.value : defaultPricePerImage,
      costPerImageMicroCny: perCost.provided ? perCost.value : defaultCostPerImage,
      priceInputPerMMicroCny: perInput.provided ? perInput.value : defaultPriceInput,
      priceOutputPerMMicroCny: perOutput.provided ? perOutput.value : defaultPriceOutput,
    };
  });
  if (selected.filter(({ kind }) => kind === "agent").length > 1) {
    throw new ModelInputError("工作台同一时间只启用一个视觉助手");
  }

  return transaction((connection) => {
    const targetKeys = resolveTargetKeysTx(connection, input);
    const findExisting = connection.prepare("SELECT id FROM models WHERE kind = ? AND model_id = ?");
    const checkDup = connection.prepare("SELECT 1 FROM model_connections WHERE model_id = ? AND gateway_key_id = ? LIMIT 1");
    const insertModel = connection.prepare(`
      INSERT INTO models (
        id, name, kind, model_id, base_url, encrypted_key, enabled, created_at,
        billing_owner, delivery_mode, price_per_image_micro_cny,
        price_input_per_m_micro_cny, price_output_per_m_micro_cny
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `);
    const insertConnection = connection.prepare(`
      INSERT INTO model_connections
        (id, model_id, base_url, encrypted_key, enabled, priority, max_concurrency, created_at, gateway_id, gateway_key_id, cost_per_image_micro_cny)
      VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)
    `);
    const insertSizes = connection.prepare("INSERT INTO model_image_sizes (model_id, sizes) VALUES (?, ?)");
    let createdModels = 0;
    let addedConnections = 0;
    const now = Date.now();

    for (const item of selected) {
      const existing = findExisting.get(item.kind, item.modelId) as { id: string } | undefined;
      let modelRowId = existing?.id;
      if (!modelRowId) {
        if (item.kind === "agent") connection.prepare("UPDATE models SET enabled = 0 WHERE kind = 'agent'").run();
        modelRowId = randomUUID();
        const first = targetKeys[0];
        insertModel.run(
          modelRowId, item.name, item.kind, item.modelId, first.baseUrl, first.encryptedKey, now,
          item.billingOwner, item.deliveryMode, item.pricePerImageMicroCny,
          item.priceInputPerMMicroCny, item.priceOutputPerMMicroCny,
        );
        if (item.kind === "image" && item.imageSizes.length) insertSizes.run(modelRowId, JSON.stringify(item.imageSizes));
        createdModels += 1;
      }
      for (const target of targetKeys) {
        if (checkDup.get(modelRowId, target.gatewayKeyId)) continue;
        insertConnection.run(
          randomUUID(), modelRowId, target.baseUrl, target.encryptedKey,
          target.maxConcurrency, now, target.gatewayId, target.gatewayKeyId, item.costPerImageMicroCny,
        );
        addedConnections += 1;
      }
    }
    if (createdModels === 0 && addedConnections === 0) {
      throw new ModelInputError("所选模型已全部挂入这些密钥，无需重复接入");
    }
    return { createdModels, addedConnections, keyCount: targetKeys.length };
  });
}

export function saveModel(input: Record<string, unknown>, id: string) {
  const name = text(input.name, "显示名称", 100);
  const modelId = text(input.modelId, "模型 ID", 200);
  const { kind, enabled } = input;
  if (kind !== "image" && kind !== "agent") throw new ModelInputError("请选择模型用途");
  if (typeof enabled !== "boolean") throw new ModelInputError("请选择启用状态");
  const parsedBillingOwner = input.billingOwner !== undefined ? parseBillingOwner(input.billingOwner) : null;
  const parsedDeliveryMode = input.deliveryMode !== undefined && input.deliveryMode !== ""
    ? (input.deliveryMode === "proxy" || input.deliveryMode === "direct" ? input.deliveryMode : (() => { throw new ModelInputError("请选择有效的调用方式"); })())
    : null;
  const perImage = parseOptionalPriceField(input, "pricePerImageYuan", "pricePerImageMicroCny", "单张图片价格");
  const perInput = parseOptionalPriceField(input, "priceInputPerMYuan", "priceInputPerMMicroCny", "输入单价");
  const perOutput = parseOptionalPriceField(input, "priceOutputPerMYuan", "priceOutputPerMMicroCny", "输出单价");

  transaction((connection) => {
    const previous = connection.prepare(`
      SELECT model_id AS modelId, billing_owner AS billingOwner, delivery_mode AS deliveryMode,
        price_per_image_micro_cny AS pricePerImageMicroCny,
        price_input_per_m_micro_cny AS priceInputPerMMicroCny,
        price_output_per_m_micro_cny AS priceOutputPerMMicroCny
      FROM models WHERE id = ?
    `).get(id) as {
      modelId: string; billingOwner: BillingOwner; deliveryMode: DeliveryMode;
      pricePerImageMicroCny: number | null; priceInputPerMMicroCny: number | null; priceOutputPerMMicroCny: number | null;
    } | undefined;
    if (!previous) throw new ModelInputError("模型不存在");
    const duplicate = connection.prepare("SELECT 1 FROM models WHERE kind = ? AND model_id = ? AND id != ?").get(kind, modelId, id);
    if (duplicate) throw new ModelInputError("该用途下已存在相同的模型 ID");
    if (enabled && kind === "agent") connection.prepare("UPDATE models SET enabled = 0 WHERE kind = 'agent' AND id != ?").run(id);
    const nextBillingOwner: BillingOwner = parsedBillingOwner ?? previous.billingOwner ?? "provider";
    const nextDeliveryMode: DeliveryMode = resolveEffectiveDeliveryMode(nextBillingOwner, parsedDeliveryMode ?? previous.deliveryMode ?? "direct");
    connection.prepare(`UPDATE models SET name = ?, kind = ?, model_id = ?, enabled = ?,
      billing_owner = ?, delivery_mode = ?, price_per_image_micro_cny = ?,
      price_input_per_m_micro_cny = ?, price_output_per_m_micro_cny = ? WHERE id = ?`)
      .run(name, kind, modelId, Number(enabled), nextBillingOwner, nextDeliveryMode,
        perImage.provided ? perImage.value : previous.pricePerImageMicroCny,
        perInput.provided ? perInput.value : previous.priceInputPerMMicroCny,
        perOutput.provided ? perOutput.value : previous.priceOutputPerMMicroCny, id);
    if (previous.modelId !== modelId || kind !== "image") {
      connection.prepare("DELETE FROM model_image_sizes WHERE model_id = ?").run(id);
    }
  });
}

export function updateModelPrices(input: Record<string, unknown>) {
  if (!Array.isArray(input.prices) || input.prices.length < 1 || input.prices.length > 200) {
    throw new ModelInputError("请选择要更新价格的模型");
  }
  const prices = input.prices.map((item) => {
    if (!item || typeof item !== "object") throw new ModelInputError("价格配置无效");
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== "string" || !rec.id) throw new ModelInputError("缺少模型 ID");
    const price = parseOptionalPriceField(rec, "pricePerImageYuan", "pricePerImageMicroCny", "单张图片价格");
    if (!price.provided) throw new ModelInputError("请填写价格");
    return { id: rec.id, value: price.value };
  });
  transaction((connection) => {
    const findModel = connection.prepare("SELECT kind FROM models WHERE id = ?");
    const update = connection.prepare("UPDATE models SET price_per_image_micro_cny = ? WHERE id = ?");
    for (const item of prices) {
      const row = findModel.get(item.id) as { kind: ModelKind } | undefined;
      if (!row) throw new ModelInputError("模型不存在");
      if (row.kind !== "image") throw new ModelInputError("仅生图模型支持单张价格");
      update.run(item.value, item.id);
    }
  });
}

export function setModelEnabled(id: string, enabled: unknown) {
  if (typeof enabled !== "boolean") throw new ModelInputError("请选择启用状态");
  transaction((connection) => {
    const model = connection.prepare("SELECT kind FROM models WHERE id = ?").get(id) as { kind: ModelKind } | undefined;
    if (!model) throw new ModelInputError("模型不存在");
    if (enabled && model.kind === "agent") connection.prepare("UPDATE models SET enabled = 0 WHERE kind = 'agent' AND id != ?").run(id);
    connection.prepare("UPDATE models SET enabled = ? WHERE id = ?").run(Number(enabled), id);
  });
}

export function deleteModel(id: string) {
  if (!db().prepare("DELETE FROM models WHERE id = ?").run(id).changes) throw new ModelInputError("模型不存在");
}

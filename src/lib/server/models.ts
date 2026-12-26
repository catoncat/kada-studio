import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { imageSizesForModel, normalizeImageSizes } from "@/lib/image-output";
import { isAutoImageModelId, resolveImageModelForSpec } from "@/lib/model-routing";
import type { BillingOwner, DeliveryMode } from "@/types/billing";
import { db, transaction } from "./database";
import { getCooledDownImageModelIds } from "./model-health";
import {
  decryptSecret, encryptSecret, hasFiniteNonNeg, MICRO_PER_YUAN, ModelInputError,
  parseApiKey, parseBaseUrl, parseBillingOwner, parseDeliveryMode, parseMaxConcurrency,
  parseOptionalPriceField, resolveEffectiveDeliveryMode, text,
} from "./model-input";

export { decryptSecret, encryptSecret, ModelInputError, parseApiKey, parseBaseUrl, parseBillingOwner, parseDeliveryMode, parseYuanToMicroCny, parseMicroCny, resolveEffectiveDeliveryMode } from "./model-input";

export type ModelKind = "image" | "agent";
export type PriceUnit = "per_image" | "per_request" | "per_call";

function normalizePriceUnit(value: unknown): PriceUnit | null {
  return value === "per_image" || value === "per_request" || value === "per_call" ? value : null;
}

export interface ModelConnection {
  id: string;
  keyHint?: string;
  modelRowId: string;
  baseUrl: string;
  enabled: number;
  priority: number;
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
  id: string; modelRowId: string; baseUrl: string; encryptedKey: string; enabled: number;
  priority: number; maxConcurrency: number | null; cooldownUntil: number | null;
  lastCheckedAt: number | null; lastLatencyMs: number | null; lastError: string | null; createdAt: number;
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

const CONNECTION_COLUMNS = `id, model_id AS modelRowId, base_url AS baseUrl, encrypted_key AS encryptedKey,
  enabled, priority, max_concurrency AS maxConcurrency, cooldown_until AS cooldownUntil,
  last_checked_at AS lastCheckedAt, last_latency_ms AS lastLatencyMs, last_error AS lastError, created_at AS createdAt`;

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
  return {
    id: row.id, modelRowId: row.modelRowId, baseUrl: row.baseUrl, enabled: row.enabled,
    priority: row.priority, maxConcurrency: row.maxConcurrency, cooldownUntil: row.cooldownUntil,
    lastCheckedAt: row.lastCheckedAt, lastLatencyMs: row.lastLatencyMs, lastError: row.lastError,
    createdAt: row.createdAt,
  };
}

function connectionsByModel(connection: DatabaseSync = db()): Map<string, ModelConnection[]> {
  const rows = connection.prepare(`SELECT ${CONNECTION_COLUMNS} FROM model_connections ORDER BY priority, created_at, id`)
    .all() as unknown as ConnectionRow[];
  const map = new Map<string, ModelConnection[]>();
  for (const row of rows) {
    const list = map.get(row.modelRowId) ?? [];
    list.push(publicConnection(row));
    map.set(row.modelRowId, list);
  }
  return map;
}

function storedConnections(modelRowId: string, connection: DatabaseSync = db()): ConnectionRow[] {
  return connection.prepare(`SELECT ${CONNECTION_COLUMNS} FROM model_connections WHERE model_id = ? ORDER BY priority, created_at, id`)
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

function pickHealthyConnection(connections: ConnectionRow[], excludeIds?: string[]): ConnectionRow | undefined {
  const excluded = new Set(excludeIds ?? []);
  const enabled = connections.filter((c) => c.enabled === 1 && !excluded.has(c.id));
  if (enabled.length === 0) return undefined;
  const now = Date.now();
  const healthy = enabled.filter((c) => !c.cooldownUntil || c.cooldownUntil <= now);
  const pool = healthy.length > 0 ? healthy : enabled;
  const index = roundRobin.get(connections[0]?.modelRowId ?? "") ?? 0;
  const chosen = pool[index % pool.length];
  roundRobin.set(connections[0]?.modelRowId ?? "", index + 1);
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
  const publicConnections = connections.map(publicConnection);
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
  const publicConnections = connections.map(publicConnection);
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
  const connections = storedConnections(modelRowId, connection);
  const excluded = new Set(excludeConnectionIds);
  const enabled = connections.filter((c) => c.enabled === 1 && !excluded.has(c.id));
  const now = Date.now();
  const healthy = enabled.filter((c) => !c.cooldownUntil || c.cooldownUntil <= now);
  const candidates = healthy.length > 0 ? healthy : enabled;
  if (candidates.length === 0) return undefined;
  const fallbackLimit = Number(process.env.KADA_UPSTREAM_CONCURRENCY || 6);
  const globalLimit = Number.isInteger(fallbackLimit) && fallbackLimit > 0 ? Math.min(fallbackLimit, 24) : 6;
  const start = (roundRobin.get(modelRowId) ?? 0) % candidates.length;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[(start + i) % candidates.length];
    const limit = candidate.maxConcurrency ?? globalLimit;
    const occupied = connection.prepare(
      "SELECT COUNT(*) AS count FROM usage WHERE connection_id = ? AND status = 'pending' AND lease_until > ?",
    ).get(candidate.id, now) as { count: number };
    if (occupied.count < limit) {
      roundRobin.set(modelRowId, start + i + 1);
      return { connection: candidate, model: row };
    }
  }
  return undefined;
}

export function connectionCredentials(connectionId: string): { baseUrl: string; apiKey: string } {
  const row = db().prepare("SELECT base_url AS baseUrl, encrypted_key AS encryptedKey FROM model_connections WHERE id = ?")
    .get(connectionId) as { baseUrl: string; encryptedKey: string } | undefined;
  if (!row) throw new ModelInputError("此网关连接已移除，请重新接入");
  return { baseUrl: row.baseUrl, apiKey: decryptSecret(row.encryptedKey) };
}

export function resolveGateway(input: Record<string, unknown>) {
  if (typeof input.connectionId === "string" && input.connectionId) return connectionCredentials(input.connectionId);
  return { baseUrl: parseBaseUrl(input.baseUrl), apiKey: parseApiKey(input.apiKey) };
}

function parseConnectionInput(input: Record<string, unknown>, requireKey: boolean) {
  const baseUrl = parseBaseUrl(input.baseUrl);
  const rawKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  const apiKey = rawKey ? parseApiKey(input.apiKey) : (requireKey ? (() => { throw new ModelInputError("请填写 API Key"); })() : null);
  return {
    baseUrl,
    apiKey,
    enabled: typeof input.enabled === "boolean" ? Number(input.enabled) : undefined,
    priority: typeof input.priority === "number" && Number.isFinite(input.priority) ? Math.round(input.priority) : undefined,
    maxConcurrency: parseMaxConcurrency(input.maxConcurrency),
  };
}

export function addModelConnection(modelRowId: string, input: Record<string, unknown>) {
  const parsed = parseConnectionInput(input, true);
  const encrypted = encryptSecret(parsed.apiKey!);
  transaction((connection) => {
    const model = connection.prepare("SELECT id FROM models WHERE id = ?").get(modelRowId);
    if (!model) throw new ModelInputError("模型不存在");
    const existing = storedConnections(modelRowId, connection);
    for (const item of existing) {
      if (item.baseUrl === parsed.baseUrl && decryptSecret(item.encryptedKey) === parsed.apiKey) {
        throw new ModelInputError("该模型已存在相同的网关连接");
      }
    }
    const max = connection.prepare("SELECT COALESCE(MAX(priority), -1) AS max FROM model_connections WHERE model_id = ?")
      .get(modelRowId) as { max: number };
    connection.prepare(`INSERT INTO model_connections
      (id, model_id, base_url, encrypted_key, enabled, priority, max_concurrency, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), modelRowId, parsed.baseUrl, encrypted, parsed.enabled ?? 1, parsed.priority ?? max.max + 1, parsed.maxConcurrency, Date.now());
  });
}

export function updateModelConnection(connectionId: string, input: Record<string, unknown>) {
  const current = db().prepare("SELECT * FROM model_connections WHERE id = ?").get(connectionId) as unknown as ConnectionRow | undefined;
  if (!current) throw new ModelInputError("网关连接不存在");
  const parsed = parseConnectionInput({ ...input, baseUrl: input.baseUrl ?? current.baseUrl }, false);
  if (parsed.baseUrl !== current.baseUrl && !parsed.apiKey) {
    throw new ModelInputError("更换上游地址时，请填写新地址对应的 API Key");
  }
  transaction((connection) => {
    connection.prepare(`UPDATE model_connections SET base_url = ?, encrypted_key = COALESCE(?, encrypted_key),
      enabled = ?, priority = ?, max_concurrency = ? WHERE id = ?`)
      .run(
        parsed.baseUrl,
        parsed.apiKey ? encryptSecret(parsed.apiKey) : null,
        parsed.enabled ?? current.enabled,
        parsed.priority ?? current.priority,
        input.maxConcurrency === undefined ? current.maxConcurrency : parsed.maxConcurrency,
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

export function addGatewayModels(input: Record<string, unknown>) {
  if (!Array.isArray(input.models) || input.models.length < 1 || input.models.length > 50) {
    throw new ModelInputError("每次请选择 1–50 个模型");
  }
  const defaultBillingOwner = parseBillingOwner(input.billingOwner);
  const explicitDefaultDeliveryMode =
    input.deliveryMode === "proxy" || input.deliveryMode === "direct"
      ? input.deliveryMode
      : input.deliveryMode === undefined || input.deliveryMode === null || input.deliveryMode === ""
        ? undefined
        : (() => { throw new ModelInputError("请选择有效的调用方式"); })();
  const defaultPricePerImage = parseOptionalPriceField(input, "pricePerImageYuan", "pricePerImageMicroCny", "单张图片价格").value;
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
    const perInput = parseOptionalPriceField(rec, "priceInputPerMYuan", "priceInputPerMMicroCny", "输入单价");
    const perOutput = parseOptionalPriceField(rec, "priceOutputPerMYuan", "priceOutputPerMMicroCny", "输出单价");
    return {
      kind, name: text(name, "显示名称", 100), modelId: text(modelId, "模型 ID", 200),
      imageSizes: normalizeImageSizes(imageSizes), billingOwner, deliveryMode,
      pricePerImageMicroCny: perImage.provided ? perImage.value : defaultPricePerImage,
      priceInputPerMMicroCny: perInput.provided ? perInput.value : defaultPriceInput,
      priceOutputPerMMicroCny: perOutput.provided ? perOutput.value : defaultPriceOutput,
    };
  });
  if (selected.filter(({ kind }) => kind === "agent").length > 1) {
    throw new ModelInputError("工作台同一时间只启用一个视觉助手");
  }
  const { baseUrl, apiKey } = resolveGateway(input);
  const encrypted = encryptSecret(apiKey);
  transaction((connection) => {
    const findExisting = connection.prepare("SELECT id FROM models WHERE kind = ? AND model_id = ?");
    const insertModel = connection.prepare(`
      INSERT INTO models (
        id, name, kind, model_id, base_url, encrypted_key, enabled, created_at,
        billing_owner, delivery_mode, price_per_image_micro_cny,
        price_input_per_m_micro_cny, price_output_per_m_micro_cny
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `);
    const insertConnection = connection.prepare(`
      INSERT INTO model_connections (id, model_id, base_url, encrypted_key, enabled, priority, created_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `);
    const insertSizes = connection.prepare("INSERT INTO model_image_sizes (model_id, sizes) VALUES (?, ?)");
    for (const item of selected) {
      const existing = findExisting.get(item.kind, item.modelId) as { id: string } | undefined;
      if (existing) {
        const connections = storedConnections(existing.id, connection);
        const duplicate = connections.some((c) => c.baseUrl === baseUrl && decryptSecret(c.encryptedKey) === apiKey);
        if (duplicate) throw new ModelInputError(`模型 ${item.modelId} 已接入这条网关连接`);
        const max = connection.prepare("SELECT COALESCE(MAX(priority), -1) AS max FROM model_connections WHERE model_id = ?")
          .get(existing.id) as { max: number };
        insertConnection.run(randomUUID(), existing.id, baseUrl, encrypted, max.max + 1, Date.now());
        continue;
      }
      if (item.kind === "agent") connection.prepare("UPDATE models SET enabled = 0 WHERE kind = 'agent'").run();
      const id = randomUUID();
      insertModel.run(id, item.name, item.kind, item.modelId, baseUrl, encrypted, Date.now(),
        item.billingOwner, item.deliveryMode, item.pricePerImageMicroCny, item.priceInputPerMMicroCny, item.priceOutputPerMMicroCny);
      insertConnection.run(id, id, baseUrl, encrypted, 0, Date.now());
      if (item.kind === "image" && item.imageSizes.length) insertSizes.run(id, JSON.stringify(item.imageSizes));
    }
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

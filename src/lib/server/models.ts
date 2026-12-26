import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { imageSizesForModel, normalizeImageSizes } from "@/lib/image-output";
import { isAutoImageModelId, resolveImageModelForSpec } from "@/lib/model-routing";
import type { BillingOwner, DeliveryMode } from "@/types/billing";
import { db, transaction } from "./database";
import { getCooledDownImageModelIds } from "./model-health";

export type ModelKind = "image" | "agent";

const MAX_PRICE_YUAN = 100_000;
const MICRO_PER_YUAN = 1_000_000;
const MAX_PRICE_MICRO_CNY = MAX_PRICE_YUAN * MICRO_PER_YUAN;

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
  outputSizes?: string[];
}

interface ModelRow extends Omit<ManagedModel, "outputSizes"> {
  sizeList: string | null;
}

interface StoredModel extends ModelRow {
  encryptedKey: string;
}

export interface UpstreamModel extends ManagedModel {
  apiKey: string;
}

export class ModelInputError extends Error {}

function encryptionKey(): Buffer {
  const value = process.env.KADA_MODEL_ENCRYPTION_KEY || "";
  if (!/^[a-f\d]{64}$/i.test(value)) {
    throw new ModelInputError("服务端需要配置 KADA_MODEL_ENCRYPTION_KEY 才能使用模型接入");
  }
  return Buffer.from(value, "hex");
}

export function encryptSecret(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

export function decryptSecret(value: string): string {
  const [iv, tag, encrypted] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

function text(value: unknown, label: string, max: number) {
  const result = typeof value === "string" ? value.trim() : "";
  if (!result || result.length > max) throw new ModelInputError(`请填写有效的${label}`);
  return result;
}

export function parseBaseUrl(value: unknown): string {
  const input = text(value, "上游 Base URL", 512);
  try {
    const url = new URL(input);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || /[?#]/.test(input)) {
      throw new Error();
    }
    return url.href.replace(/\/+$/, "");
  } catch {
    throw new ModelInputError("Base URL 需为 HTTP 或 HTTPS 地址，且不能包含登录信息、查询参数或片段");
  }
}

export function parseBillingOwner(value: unknown): BillingOwner {
  if (value === undefined || value === null || value === "") return "provider";
  if (value === "provider" || value === "customer") return value;
  throw new ModelInputError("请选择有效的计费归属");
}

export function resolveEffectiveDeliveryMode(
  _billingOwner: BillingOwner,
  requested?: DeliveryMode | string | null,
): DeliveryMode {
  return requested === "proxy" ? "proxy" : "direct";
}

export function parseDeliveryMode(value: unknown, billingOwner: BillingOwner = "provider"): DeliveryMode {
  if (value === undefined || value === null || value === "") {
    return resolveEffectiveDeliveryMode(billingOwner, "direct");
  }
  if (value === "proxy" || value === "direct") {
    return resolveEffectiveDeliveryMode(billingOwner, value);
  }
  throw new ModelInputError("请选择有效的调用方式");
}

export function parseYuanToMicroCny(value: unknown, label: string): number | null {
  if (value === undefined || value === null) return null;
  let num: number;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
      throw new ModelInputError(`请填写有效的${label}（0–${MAX_PRICE_YUAN} 元）`);
    }
    num = Number(trimmed);
  } else if (typeof value === "number") {
    num = value;
  } else {
    throw new ModelInputError(`请填写有效的${label}（0–${MAX_PRICE_YUAN} 元）`);
  }
  if (!Number.isFinite(num) || num < 0 || num > MAX_PRICE_YUAN) {
    throw new ModelInputError(`请填写有效的${label}（0–${MAX_PRICE_YUAN} 元）`);
  }
  return Math.round(num * MICRO_PER_YUAN);
}

function parseMicroCny(value: unknown, label: string): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value > MAX_PRICE_MICRO_CNY) {
    throw new ModelInputError(`请填写有效的${label}`);
  }
  return value;
}

function parseOptionalPriceField(
  source: Record<string, unknown>,
  yuanKey: string,
  microKey: string,
  label: string,
): { provided: boolean; value: number | null } {
  if (Object.prototype.hasOwnProperty.call(source, yuanKey) && source[yuanKey] !== undefined) {
    return { provided: true, value: parseYuanToMicroCny(source[yuanKey], label) };
  }
  if (Object.prototype.hasOwnProperty.call(source, microKey) && source[microKey] !== undefined) {
    return { provided: true, value: parseMicroCny(source[microKey], label) };
  }
  return { provided: false, value: null };
}

function hasFiniteNonNeg(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function computeModelUsageCost(
  model: {
    pricePerImageMicroCny?: number | null;
    priceInputPerMMicroCny?: number | null;
    priceOutputPerMMicroCny?: number | null;
  },
  params: {
    images?: number | null;
    inputTokens?: number | null;
    outputTokens?: number | null;
  },
): { costMicroCny: number | null; snapshot: string | null } {
  const images = hasFiniteNonNeg(params.images) ? params.images : 0;
  if (images > 0 && hasFiniteNonNeg(model.pricePerImageMicroCny)) {
    return {
      costMicroCny: Math.round(images * model.pricePerImageMicroCny),
      snapshot: JSON.stringify({
        mode: "per_image",
        pricePerImageMicroCny: model.pricePerImageMicroCny,
      }),
    };
  }
  const pIn = hasFiniteNonNeg(model.priceInputPerMMicroCny) ? model.priceInputPerMMicroCny : null;
  const pOut = hasFiniteNonNeg(model.priceOutputPerMMicroCny) ? model.priceOutputPerMMicroCny : null;
  const inputTokens = hasFiniteNonNeg(params.inputTokens) ? params.inputTokens : null;
  const outputTokens = hasFiniteNonNeg(params.outputTokens) ? params.outputTokens : null;
  if ((pIn !== null || pOut !== null) && (inputTokens !== null || outputTokens !== null)) {
    return {
      costMicroCny: Math.round(((inputTokens ?? 0) * (pIn ?? 0) + (outputTokens ?? 0) * (pOut ?? 0)) / MICRO_PER_YUAN),
      snapshot: JSON.stringify({
        mode: "per_token",
        priceInputPerMMicroCny: model.priceInputPerMMicroCny ?? null,
        priceOutputPerMMicroCny: model.priceOutputPerMMicroCny ?? null,
      }),
    };
  }
  return { costMicroCny: null, snapshot: null };
}

const MODEL_COLUMNS = `id, name, kind, model_id AS modelId, base_url AS baseUrl, enabled,
  billing_owner AS billingOwner, delivery_mode AS deliveryMode,
  price_per_image_micro_cny AS pricePerImageMicroCny,
  price_input_per_m_micro_cny AS priceInputPerMMicroCny,
  price_output_per_m_micro_cny AS priceOutputPerMMicroCny,
  (SELECT sizes FROM model_image_sizes WHERE model_image_sizes.model_id = models.id) AS sizeList`;

function describeModel({ sizeList, ...model }: ModelRow): ManagedModel {
  const billingOwner: BillingOwner = model.billingOwner === "customer" ? "customer" : "provider";
  return {
    ...model,
    billingOwner,
    deliveryMode: resolveEffectiveDeliveryMode(billingOwner, model.deliveryMode),
    pricePerImageMicroCny: hasFiniteNonNeg(model.pricePerImageMicroCny) ? model.pricePerImageMicroCny : null,
    priceInputPerMMicroCny: hasFiniteNonNeg(model.priceInputPerMMicroCny) ? model.priceInputPerMMicroCny : null,
    priceOutputPerMMicroCny: hasFiniteNonNeg(model.priceOutputPerMMicroCny) ? model.priceOutputPerMMicroCny : null,
    outputSizes: model.kind === "image"
      ? imageSizesForModel(model.modelId, normalizeImageSizes(sizeList ? JSON.parse(sizeList) : []))
      : undefined,
  };
}

export function listEnabledModels() {
  const cooledDown = new Set(getCooledDownImageModelIds());
  const rows = db().prepare(`SELECT ${MODEL_COLUMNS} FROM models WHERE enabled = 1 ORDER BY kind, created_at, id`)
    .all() as unknown as ModelRow[];
  return rows.map(describeModel).map(({ name, kind, modelId, outputSizes, deliveryMode, pricePerImageMicroCny }) => ({
    name,
    kind,
    modelId,
    outputSizes,
    deliveryMode,
    ...(kind === "image" && cooledDown.has(modelId.trim().toLowerCase()) ? { coolingDown: true } : {}),
    ...(kind === "image" && pricePerImageMicroCny !== null ? { pricePerImageMicroCny } : {}),
  }));
}

export function findModel(kind: ModelKind, modelId = ""): UpstreamModel | undefined {
  const row = db().prepare(`
    SELECT ${MODEL_COLUMNS}, encrypted_key AS encryptedKey FROM models
    WHERE kind = ? AND enabled = 1 AND (? = '' OR model_id = ?)
    ORDER BY created_at, id LIMIT 1
  `).get(kind, modelId, modelId) as StoredModel | undefined;
  if (!row) return;
  const { encryptedKey, ...model } = row;
  return { ...describeModel(model), apiKey: decryptSecret(encryptedKey) };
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
    deprioritizeModelIds: isAutoImageModelId(requestedModelId)
      ? getCooledDownImageModelIds()
      : undefined,
  });
  return resolved ? findModel("image", resolved.modelId) : undefined;
}

export function parseApiKey(value: unknown): string {
  const key = text(value, "API Key", 2048);
  if (!/^[\x21-\x7e]+$/.test(key)) throw new ModelInputError("API Key 不能包含空白或非 ASCII 字符");
  return key;
}

function savedGateway(id: string) {
  const row = db().prepare("SELECT base_url AS baseUrl, encrypted_key AS encryptedKey FROM models WHERE id = ?")
    .get(id) as { baseUrl: string; encryptedKey: string } | undefined;
  if (!row) throw new ModelInputError("此网关连接已移除，请重新接入");
  return row;
}

export function resolveGateway(input: Record<string, unknown>) {
  if (typeof input.connectionId === "string" && input.connectionId) {
    const saved = savedGateway(input.connectionId);
    return { baseUrl: saved.baseUrl, apiKey: decryptSecret(saved.encryptedKey) };
  }
  return { baseUrl: parseBaseUrl(input.baseUrl), apiKey: parseApiKey(input.apiKey) };
}

export function listGatewayConnections() {
  const rows = db().prepare(`SELECT ${MODEL_COLUMNS}, encrypted_key AS encryptedKey FROM models ORDER BY created_at, id`)
    .all() as unknown as StoredModel[];
  const connections = new Map<string, { id: string; baseUrl: string; models: ManagedModel[] }>();
  for (const { encryptedKey, ...row } of rows) {
    const model = describeModel(row);
    let identity: string;
    try {
      identity = JSON.stringify([model.baseUrl, decryptSecret(encryptedKey)]);
    } catch {
      identity = model.id;
    }
    const connection = connections.get(identity);
    if (connection) connection.models.push(model);
    else connections.set(identity, { id: model.id, baseUrl: model.baseUrl, models: [model] });
  }
  return Array.from(connections.values());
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
      kind,
      name: text(name, "显示名称", 100),
      modelId: text(modelId, "模型 ID", 200),
      imageSizes: normalizeImageSizes(imageSizes),
      billingOwner,
      deliveryMode,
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
    const exists = connection.prepare("SELECT 1 FROM models WHERE kind = ? AND model_id = ?");
    const insert = connection.prepare(`
      INSERT INTO models (
        id, name, kind, model_id, base_url, encrypted_key, enabled, created_at,
        billing_owner, delivery_mode, price_per_image_micro_cny,
        price_input_per_m_micro_cny, price_output_per_m_micro_cny
      )
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `);
    const insertSizes = connection.prepare("INSERT INTO model_image_sizes (model_id, sizes) VALUES (?, ?)");
    for (const item of selected) {
      if (exists.get(item.kind, item.modelId)) throw new ModelInputError(`已接入模型 ${item.modelId}`);
      if (item.kind === "agent") connection.prepare("UPDATE models SET enabled = 0 WHERE kind = 'agent'").run();
      const id = randomUUID();
      insert.run(
        id,
        item.name,
        item.kind,
        item.modelId,
        baseUrl,
        encrypted,
        Date.now(),
        item.billingOwner,
        item.deliveryMode,
        item.pricePerImageMicroCny,
        item.priceInputPerMMicroCny,
        item.priceOutputPerMMicroCny,
      );
      if (item.kind === "image" && item.imageSizes.length) insertSizes.run(id, JSON.stringify(item.imageSizes));
    }
  });
}

export function saveModel(input: Record<string, unknown>, id: string) {
  const name = text(input.name, "显示名称", 100);
  const modelId = text(input.modelId, "模型 ID", 200);
  const baseUrl = parseBaseUrl(input.baseUrl);
  const { kind, enabled } = input;
  if (kind !== "image" && kind !== "agent") throw new ModelInputError("请选择模型用途");
  if (typeof enabled !== "boolean") throw new ModelInputError("请选择启用状态");

  const hasBillingOwner = input.billingOwner !== undefined;
  const parsedBillingOwner = hasBillingOwner ? parseBillingOwner(input.billingOwner) : null;
  const hasDeliveryMode = input.deliveryMode !== undefined && input.deliveryMode !== "";
  const parsedDeliveryMode = hasDeliveryMode
    ? (input.deliveryMode === "proxy" || input.deliveryMode === "direct"
      ? input.deliveryMode
      : (() => { throw new ModelInputError("请选择有效的调用方式"); })())
    : null;
  const perImage = parseOptionalPriceField(input, "pricePerImageYuan", "pricePerImageMicroCny", "单张图片价格");
  const perInput = parseOptionalPriceField(input, "priceInputPerMYuan", "priceInputPerMMicroCny", "输入单价");
  const perOutput = parseOptionalPriceField(input, "priceOutputPerMYuan", "priceOutputPerMMicroCny", "输出单价");

  const hasNewKey = typeof input.apiKey === "string" && Boolean(input.apiKey.trim());
  const newKey = hasNewKey ? parseApiKey(input.apiKey) : null;
  const encrypted = newKey ? encryptSecret(newKey) : null;

  transaction((connection) => {
    const previous = connection.prepare(`
      SELECT base_url AS baseUrl, model_id AS modelId,
        billing_owner AS billingOwner, delivery_mode AS deliveryMode,
        price_per_image_micro_cny AS pricePerImageMicroCny,
        price_input_per_m_micro_cny AS priceInputPerMMicroCny,
        price_output_per_m_micro_cny AS priceOutputPerMMicroCny
      FROM models WHERE id = ?
    `).get(id) as {
      baseUrl: string;
      modelId: string;
      billingOwner: BillingOwner;
      deliveryMode: DeliveryMode;
      pricePerImageMicroCny: number | null;
      priceInputPerMMicroCny: number | null;
      priceOutputPerMMicroCny: number | null;
    } | undefined;
    if (!previous) throw new ModelInputError("模型不存在");
    if (previous.baseUrl !== baseUrl && !encrypted) {
      throw new ModelInputError("更换上游地址时，请填写新地址对应的 API Key");
    }
    const duplicate = connection.prepare("SELECT 1 FROM models WHERE kind = ? AND model_id = ? AND id != ?")
      .get(kind, modelId, id);
    if (duplicate) throw new ModelInputError("该用途下已存在相同的模型 ID");

    if (enabled && kind === "agent") {
      connection.prepare("UPDATE models SET enabled = 0 WHERE kind = 'agent' AND id != ?").run(id);
    }
    const nextBillingOwner: BillingOwner = parsedBillingOwner ?? previous.billingOwner ?? "provider";
    const nextDeliveryMode: DeliveryMode = resolveEffectiveDeliveryMode(
      nextBillingOwner,
      parsedDeliveryMode ?? previous.deliveryMode ?? "direct",
    );
    connection.prepare(`
      UPDATE models SET name = ?, kind = ?, model_id = ?, base_url = ?,
        encrypted_key = COALESCE(?, encrypted_key), enabled = ?,
        billing_owner = ?, delivery_mode = ?,
        price_per_image_micro_cny = ?, price_input_per_m_micro_cny = ?, price_output_per_m_micro_cny = ?
      WHERE id = ?
    `).run(
      name,
      kind,
      modelId,
      baseUrl,
      encrypted,
      Number(enabled),
      nextBillingOwner,
      nextDeliveryMode,
      perImage.provided ? perImage.value : previous.pricePerImageMicroCny,
      perInput.provided ? perInput.value : previous.priceInputPerMMicroCny,
      perOutput.provided ? perOutput.value : previous.priceOutputPerMMicroCny,
      id,
    );
    if (previous.baseUrl !== baseUrl || previous.modelId !== modelId || kind !== "image") {
      connection.prepare("DELETE FROM model_image_sizes WHERE model_id = ?").run(id);
    }
  });
}

export function setModelEnabled(id: string, enabled: unknown) {
  if (typeof enabled !== "boolean") throw new ModelInputError("请选择启用状态");
  transaction((connection) => {
    const model = connection.prepare("SELECT kind FROM models WHERE id = ?").get(id);
    if (!model) throw new ModelInputError("模型不存在");
    if (enabled && model.kind === "agent") {
      connection.prepare("UPDATE models SET enabled = 0 WHERE kind = 'agent' AND id != ?").run(id);
    }
    connection.prepare("UPDATE models SET enabled = ? WHERE id = ?").run(Number(enabled), id);
  });
}

export function deleteModel(id: string) {
  if (!db().prepare("DELETE FROM models WHERE id = ?").run(id).changes) {
    throw new ModelInputError("模型不存在");
  }
}

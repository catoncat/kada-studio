import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { imageSizesForModel, normalizeImageSizes } from "@/lib/image-output";
import { resolveImageModelForSpec } from "@/lib/model-routing";
import { db, transaction } from "./database";

export type ModelKind = "image" | "agent";

export interface ManagedModel {
  id: string;
  name: string;
  kind: ModelKind;
  modelId: string;
  baseUrl: string;
  enabled: number;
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

function encryptKey(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

function decryptKey(value: string) {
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

function parseBaseUrl(value: unknown) {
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

const MODEL_COLUMNS = `id, name, kind, model_id AS modelId, base_url AS baseUrl, enabled,
  (SELECT sizes FROM model_image_sizes WHERE model_image_sizes.model_id = models.id) AS sizeList`;

function describeModel({ sizeList, ...model }: ModelRow): ManagedModel {
  return {
    ...model,
    outputSizes: model.kind === "image"
      ? imageSizesForModel(model.modelId, normalizeImageSizes(sizeList ? JSON.parse(sizeList) : []))
      : undefined,
  };
}

export function listEnabledModels() {
  const rows = db().prepare(`SELECT ${MODEL_COLUMNS} FROM models WHERE enabled = 1 ORDER BY kind, created_at, id`)
    .all() as unknown as ModelRow[];
  return rows.map(describeModel).map(({ name, kind, modelId, outputSizes }) => ({ name, kind, modelId, outputSizes }));
}

export function findModel(kind: ModelKind, modelId = ""): UpstreamModel | undefined {
  const row = db().prepare(`
    SELECT ${MODEL_COLUMNS}, encrypted_key AS encryptedKey FROM models
    WHERE kind = ? AND enabled = 1 AND (? = '' OR model_id = ?)
    ORDER BY created_at, id LIMIT 1
  `).get(kind, modelId, modelId) as StoredModel | undefined;
  if (!row) return;
  const { encryptedKey, ...model } = row;
  return { ...describeModel(model), apiKey: decryptKey(encryptedKey) };
}

export function resolveImageModel(
  requestedModelId = "",
  options?: { resolution?: string; ratio?: string; mode?: string },
): UpstreamModel | undefined {
  const resolved = resolveImageModelForSpec({
    requestedModelId,
    resolution: options?.resolution,
    ratio: options?.ratio,
    mode: options?.mode,
    models: listEnabledModels(),
  });
  return resolved ? findModel("image", resolved.modelId) : undefined;
}

function parseApiKey(value: unknown) {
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
    return { baseUrl: saved.baseUrl, apiKey: decryptKey(saved.encryptedKey) };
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
      identity = JSON.stringify([model.baseUrl, decryptKey(encryptedKey)]);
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
  const selected = input.models.map((item: unknown) => {
    if (!item || typeof item !== "object") throw new ModelInputError("模型选择无效");
    const { kind, name, modelId, imageSizes } = item as Record<string, unknown>;
    if (kind !== "image" && kind !== "agent") throw new ModelInputError("请选择模型用途");
    return { kind, name: text(name, "显示名称", 100), modelId: text(modelId, "模型 ID", 200), imageSizes: normalizeImageSizes(imageSizes) };
  });
  if (selected.filter(({ kind }) => kind === "agent").length > 1) {
    throw new ModelInputError("工作台同一时间只启用一个视觉助手");
  }
  const { baseUrl, apiKey } = resolveGateway(input);
  const encrypted = encryptKey(apiKey);
  transaction((connection) => {
    const exists = connection.prepare("SELECT 1 FROM models WHERE kind = ? AND model_id = ?");
    const insert = connection.prepare(`
      INSERT INTO models (id, name, kind, model_id, base_url, encrypted_key, enabled, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `);
    const insertSizes = connection.prepare("INSERT INTO model_image_sizes (model_id, sizes) VALUES (?, ?)");
    for (const { kind, modelId, name, imageSizes } of selected) {
      if (exists.get(kind, modelId)) throw new ModelInputError(`已接入模型 ${modelId}`);
      if (kind === "agent") connection.prepare("UPDATE models SET enabled = 0 WHERE kind = 'agent'").run();
      const id = randomUUID();
      insert.run(id, name, kind, modelId, baseUrl, encrypted, Date.now());
      if (kind === "image" && imageSizes.length) insertSizes.run(id, JSON.stringify(imageSizes));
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

  const hasNewKey = typeof input.apiKey === "string" && Boolean(input.apiKey.trim());
  const newKey = hasNewKey ? parseApiKey(input.apiKey) : null;
  const encrypted = newKey ? encryptKey(newKey) : null;

  transaction((connection) => {
    const previous = connection.prepare("SELECT base_url AS baseUrl, model_id AS modelId FROM models WHERE id = ?").get(id);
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
    connection.prepare(`
      UPDATE models SET name = ?, kind = ?, model_id = ?, base_url = ?,
        encrypted_key = COALESCE(?, encrypted_key), enabled = ? WHERE id = ?
    `).run(name, kind, modelId, baseUrl, encrypted, Number(enabled), id);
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

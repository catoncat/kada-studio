import { randomUUID } from "node:crypto";
import { imageSizesForModel, normalizeImageSizes } from "@/lib/image-output";
import type { ManagedModelOption } from "@/types/kada";
import { db, transaction } from "./database";
import {
  decryptSecret, encryptSecret, ModelInputError, parseApiKey, parseBaseUrl, text,
} from "./model-input";
import { assertPublicHttpsUrlSyntax } from "./ssrf-guard";
import type { UpstreamModel } from "./models";

export interface PersonalModel {
  id: string;
  name: string;
  modelId: string;
  baseUrl: string;
  enabled: number;
  outputSizes: string[];
  createdAt: number;
  updatedAt: number;
}

interface PersonalRow {
  id: string; name: string; modelId: string; baseUrl: string; encryptedKey: string;
  enabled: number; createdAt: number; updatedAt: number;
}

const COLUMNS = `id, name, model_id AS modelId, base_url AS baseUrl, encrypted_key AS encryptedKey,
  enabled, created_at AS createdAt, updated_at AS updatedAt`;

function describe(row: PersonalRow): PersonalModel {
  return {
    id: row.id, name: row.name, modelId: row.modelId, baseUrl: row.baseUrl, enabled: row.enabled,
    outputSizes: imageSizesForModel(row.modelId, normalizeImageSizes([])),
    createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}

export function listPersonalModels(userId: string): PersonalModel[] {
  const rows = db().prepare(`SELECT ${COLUMNS} FROM user_models WHERE user_id = ? ORDER BY created_at, id`)
    .all(userId) as unknown as PersonalRow[];
  return rows.map(describe);
}

export function listPersonalModelOptions(userId: string): ManagedModelOption[] {
  return listPersonalModels(userId).filter((model) => model.enabled === 1).map((model) => ({
    name: model.name,
    kind: "image",
    modelId: `personal:${model.id}`,
    upstreamModelId: model.modelId,
    outputSizes: model.outputSizes,
    deliveryMode: "direct",
    personal: true,
  }));
}

export function createPersonalModel(userId: string, input: Record<string, unknown>): PersonalModel {
  const modelId = text(input.modelId, "模型 ID", 200);
  const name = text(input.name ?? modelId, "显示名称", 100);
  const baseUrl = parseBaseUrl(input.baseUrl);
  assertPublicHttpsUrlSyntax(baseUrl);
  const apiKey = parseApiKey(input.apiKey);
  const id = randomUUID();
  const now = Date.now();
  transaction((connection) => {
    const duplicate = connection.prepare("SELECT 1 FROM user_models WHERE user_id = ? AND kind = 'image' AND model_id = ?")
      .get(userId, modelId);
    if (duplicate) throw new ModelInputError("你的模型里已经有相同的模型 ID，可直接编辑它");
    connection.prepare(`INSERT INTO user_models
      (id, user_id, name, kind, model_id, base_url, encrypted_key, enabled, created_at, updated_at)
      VALUES (?, ?, ?, 'image', ?, ?, ?, 1, ?, ?)`)
      .run(id, userId, name, modelId, baseUrl, encryptSecret(apiKey), now, now);
  });
  return describe({ id, name, modelId, baseUrl, encryptedKey: "", enabled: 1, createdAt: now, updatedAt: now });
}

export function updatePersonalModel(userId: string, id: string, input: Record<string, unknown>): PersonalModel {
  const row = db().prepare(`SELECT ${COLUMNS} FROM user_models WHERE id = ? AND user_id = ?`)
    .get(id, userId) as unknown as PersonalRow | undefined;
  if (!row) throw new ModelInputError("个人模型不存在");
  const baseUrl = input.baseUrl !== undefined ? parseBaseUrl(input.baseUrl) : row.baseUrl;
  assertPublicHttpsUrlSyntax(baseUrl);
  const rawKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (baseUrl !== row.baseUrl && !rawKey) throw new ModelInputError("更换网关地址时，请填写对应的 API Key");
  const encryptedKey = rawKey ? encryptSecret(parseApiKey(rawKey)) : row.encryptedKey;
  const name = input.name !== undefined ? text(input.name, "显示名称", 100) : row.name;
  const modelId = input.modelId !== undefined ? text(input.modelId, "模型 ID", 200) : row.modelId;
  const enabled = typeof input.enabled === "boolean" ? Number(input.enabled) : row.enabled;
  const now = Date.now();
  transaction((connection) => {
    const duplicate = connection.prepare("SELECT 1 FROM user_models WHERE user_id = ? AND kind = 'image' AND model_id = ? AND id != ?")
      .get(userId, modelId, id);
    if (duplicate) throw new ModelInputError("你的模型里已经有相同的模型 ID");
    connection.prepare(`UPDATE user_models SET name = ?, model_id = ?, base_url = ?, encrypted_key = ?, enabled = ?, updated_at = ?
      WHERE id = ? AND user_id = ?`)
      .run(name, modelId, baseUrl, encryptedKey, enabled, now, id, userId);
  });
  return describe({ ...row, name, modelId, baseUrl, encryptedKey, enabled, updatedAt: now });
}

export function deletePersonalModel(userId: string, id: string) {
  const result = db().prepare("DELETE FROM user_models WHERE id = ? AND user_id = ?").run(id, userId);
  if (!result.changes) throw new ModelInputError("个人模型不存在");
}

export function personalCredentials(userId: string, id: string): { baseUrl: string; apiKey: string } | undefined {
  const row = db().prepare("SELECT base_url AS baseUrl, encrypted_key AS encryptedKey FROM user_models WHERE id = ? AND user_id = ? AND enabled = 1")
    .get(id, userId) as { baseUrl: string; encryptedKey: string } | undefined;
  return row ? { baseUrl: row.baseUrl, apiKey: decryptSecret(row.encryptedKey) } : undefined;
}

export function resolvePersonalModel(userId: string, selectionId: string): UpstreamModel | undefined {
  const id = selectionId.startsWith("personal:") ? selectionId.slice("personal:".length) : "";
  if (!id) return undefined;
  const row = db().prepare(`SELECT ${COLUMNS} FROM user_models WHERE id = ? AND user_id = ? AND enabled = 1`)
    .get(id, userId) as unknown as PersonalRow | undefined;
  if (!row) return undefined;
  const outputSizes = imageSizesForModel(row.modelId, normalizeImageSizes([]));
  return {
    id: `personal:${row.id}`, name: row.name, kind: "image", modelId: row.modelId,
    baseUrl: row.baseUrl, enabled: 1, billingOwner: "customer", deliveryMode: "direct",
    pricePerImageMicroCny: null, priceInputPerMMicroCny: null, priceOutputPerMMicroCny: null,
    officialPriceMicroCny: null, officialPriceUnit: null, officialPriceSource: null, officialPriceUpdatedAt: null,
    outputSizes, connections: [], apiKey: decryptSecret(row.encryptedKey), connectionId: `personal:${row.id}`,
  };
}

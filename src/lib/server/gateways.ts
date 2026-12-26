import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { db, transaction } from "./database";
import {
  decryptSecret, encryptSecret, ModelInputError,
  parseApiKey, parseBaseUrl, parseMaxConcurrency, text,
} from "./model-input";

export interface ManagedGatewayKey {
  id: string;
  gatewayId: string;
  label: string;
  keyHint: string;
  enabled: number;
  maxConcurrency: number | null;
  connectionCount: number;
  healthyCount: number;
  errorCount: number;
  lastLatencyMs: number | null;
  createdAt: number;
}

export interface ManagedGateway {
  id: string;
  name: string;
  baseUrl: string;
  keys: ManagedGatewayKey[];
  modelCount: number;
  createdAt: number;
}

export interface ParsedKeyEntry {
  apiKey: string;
  label: string;
  maxConcurrency: number | null;
}

export function keyHintOf(secret: string): string {
  return secret.length <= 4 ? "••••" : `••••${secret.slice(-4)}`;
}

export function keyFingerprint(secret: string): string {
  return createHash("sha256").update(secret).digest("hex").slice(0, 16);
}

export function defaultGatewayName(baseUrl: string): string {
  try {
    return new URL(baseUrl).host.slice(0, 60);
  } catch {
    return baseUrl.slice(0, 60) || "上游网关";
  }
}

export function parseGatewayKeyList(input: Record<string, unknown>): ParsedKeyEntry[] {
  const rawList: ParsedKeyEntry[] = [];
  if (Array.isArray(input.keys)) {
    for (const item of input.keys) {
      if (typeof item === "string") {
        const trimmed = item.trim();
        if (!trimmed) continue;
        rawList.push(parseKeyLine(trimmed));
      } else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        const apiKey = parseApiKey(rec.apiKey);
        const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 40) : "";
        const maxConcurrency = parseMaxConcurrency(rec.maxConcurrency);
        rawList.push({ apiKey, label, maxConcurrency });
      }
    }
  } else if (typeof input.apiKeysText === "string" && input.apiKeysText.trim()) {
    for (const line of input.apiKeysText.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      rawList.push(parseKeyLine(trimmed));
    }
  } else if (typeof input.apiKey === "string" && input.apiKey.trim()) {
    const label = typeof input.keyLabel === "string" ? input.keyLabel.trim().slice(0, 40) : "";
    const maxConcurrency = parseMaxConcurrency(input.maxConcurrency);
    for (const line of input.apiKey.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parsed = parseKeyLine(trimmed);
      rawList.push({
        apiKey: parsed.apiKey,
        label: parsed.label || label,
        maxConcurrency: parsed.maxConcurrency ?? maxConcurrency,
      });
    }
  }
  const seen = new Set<string>();
  const deduped: ParsedKeyEntry[] = [];
  for (const entry of rawList) {
    if (seen.has(entry.apiKey)) continue;
    seen.add(entry.apiKey);
    deduped.push(entry);
  }
  if (deduped.length === 0) throw new ModelInputError("请至少填写 1 把有效的 API Key");
  if (deduped.length > 20) throw new ModelInputError("单次最多添加 20 把 API Key");
  return deduped;
}

function parseKeyLine(line: string): ParsedKeyEntry {
  const eq = line.indexOf("=");
  if (eq > 0 && eq < 40) {
    const maybeLabel = line.slice(0, eq).trim();
    const maybeKey = line.slice(eq + 1).trim();
    if (maybeLabel && maybeKey && !/\s/.test(maybeKey)) {
      return { apiKey: parseApiKey(maybeKey), label: maybeLabel.slice(0, 40), maxConcurrency: null };
    }
  }
  return { apiKey: parseApiKey(line), label: "", maxConcurrency: null };
}

function safeDecrypt(encryptedKey: string): string | null {
  try {
    return decryptSecret(encryptedKey);
  } catch {
    return null;
  }
}

export function ensureGatewaysBackfilled(connection: DatabaseSync = db()) {
  const missing = connection.prepare(
    "SELECT COUNT(*) AS count FROM model_connections WHERE gateway_id IS NULL OR gateway_key_id IS NULL",
  ).get() as { count: number };
  if (!missing.count) return;

  const rows = connection.prepare(`
    SELECT id, base_url AS baseUrl, encrypted_key AS encryptedKey, enabled, max_concurrency AS maxConcurrency, created_at AS createdAt
    FROM model_connections
    WHERE gateway_id IS NULL OR gateway_key_id IS NULL
    ORDER BY created_at, id
  `).all() as Array<{
    id: string; baseUrl: string; encryptedKey: string; enabled: number; maxConcurrency: number | null; createdAt: number;
  }>;

  const findGateway = connection.prepare("SELECT id FROM gateways WHERE base_url = ?");
  const insertGateway = connection.prepare("INSERT INTO gateways (id, name, base_url, created_at) VALUES (?, ?, ?, ?)");
  const listKeys = connection.prepare("SELECT id, encrypted_key AS encryptedKey FROM gateway_keys WHERE gateway_id = ? ORDER BY created_at, id");
  const insertKey = connection.prepare(
    "INSERT INTO gateway_keys (id, gateway_id, label, encrypted_key, enabled, max_concurrency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const patchConn = connection.prepare("UPDATE model_connections SET gateway_id = ?, gateway_key_id = ? WHERE id = ?");

  const keyIndexCache = new Map<string, Map<string, string>>();
  const keyCountCache = new Map<string, number>();

  for (const row of rows) {
    let gw = findGateway.get(row.baseUrl) as { id: string } | undefined;
    if (!gw) {
      const id = randomUUID();
      insertGateway.run(id, defaultGatewayName(row.baseUrl), row.baseUrl, row.createdAt);
      gw = { id };
    }
    let fpMap = keyIndexCache.get(gw.id);
    if (!fpMap) {
      fpMap = new Map<string, string>();
      const existingKeys = listKeys.all(gw.id) as Array<{ id: string; encryptedKey: string }>;
      for (const k of existingKeys) {
        const plain = safeDecrypt(k.encryptedKey);
        fpMap.set(plain ? keyFingerprint(plain) : k.encryptedKey, k.id);
      }
      keyIndexCache.set(gw.id, fpMap);
      keyCountCache.set(gw.id, existingKeys.length);
    }
    const plain = safeDecrypt(row.encryptedKey);
    const fp = plain ? keyFingerprint(plain) : row.encryptedKey;
    let keyId = fpMap.get(fp);
    if (!keyId) {
      const nextNum = (keyCountCache.get(gw.id) ?? 0) + 1;
      keyId = randomUUID();
      insertKey.run(keyId, gw.id, `Key ${nextNum}`, row.encryptedKey, row.enabled, row.maxConcurrency, row.createdAt);
      fpMap.set(fp, keyId);
      keyCountCache.set(gw.id, nextNum);
    }
    patchConn.run(gw.id, keyId, row.id);
  }
}

export function listGateways(): ManagedGateway[] {
  const connection = db();
  ensureGatewaysBackfilled(connection);
  const gwRows = connection.prepare(
    "SELECT id, name, base_url AS baseUrl, created_at AS createdAt FROM gateways ORDER BY created_at, id",
  ).all() as Array<{ id: string; name: string; baseUrl: string; createdAt: number }>;
  const keyRows = connection.prepare(
    "SELECT id, gateway_id AS gatewayId, label, encrypted_key AS encryptedKey, enabled, max_concurrency AS maxConcurrency, created_at AS createdAt FROM gateway_keys ORDER BY created_at, id",
  ).all() as Array<{
    id: string; gatewayId: string; label: string; encryptedKey: string; enabled: number; maxConcurrency: number | null; createdAt: number;
  }>;
  const connRows = connection.prepare(
    "SELECT gateway_id AS gatewayId, gateway_key_id AS gatewayKeyId, model_id AS modelRowId, enabled, last_latency_ms AS lastLatencyMs, last_error AS lastError, cooldown_until AS cooldownUntil FROM model_connections",
  ).all() as Array<{
    gatewayId: string | null; gatewayKeyId: string | null; modelRowId: string; enabled: number;
    lastLatencyMs: number | null; lastError: string | null; cooldownUntil: number | null;
  }>;

  const modelsPerGateway = new Map<string, Set<string>>();
  const statsByKey = new Map<string, { count: number; healthy: number; errors: number; latency: number | null }>();
  const now = Date.now();
  for (const c of connRows) {
    if (c.gatewayId) {
      const set = modelsPerGateway.get(c.gatewayId) ?? new Set<string>();
      set.add(c.modelRowId);
      modelsPerGateway.set(c.gatewayId, set);
    }
    if (c.gatewayKeyId) {
      const st = statsByKey.get(c.gatewayKeyId) ?? { count: 0, healthy: 0, errors: 0, latency: null };
      st.count += 1;
      const bad = Boolean(c.lastError) || (c.cooldownUntil != null && c.cooldownUntil > now);
      if (bad) st.errors += 1;
      else if (c.enabled === 1) st.healthy += 1;
      if (c.lastLatencyMs != null && (st.latency == null || c.lastLatencyMs < st.latency)) {
        st.latency = c.lastLatencyMs;
      }
      statsByKey.set(c.gatewayKeyId, st);
    }
  }

  const keysByGateway = new Map<string, ManagedGatewayKey[]>();
  for (const k of keyRows) {
    const plain = safeDecrypt(k.encryptedKey);
    const st = statsByKey.get(k.id);
    const list = keysByGateway.get(k.gatewayId) ?? [];
    list.push({
      id: k.id,
      gatewayId: k.gatewayId,
      label: k.label,
      keyHint: plain ? keyHintOf(plain) : "••••",
      enabled: k.enabled,
      maxConcurrency: k.maxConcurrency,
      connectionCount: st?.count ?? 0,
      healthyCount: st?.healthy ?? 0,
      errorCount: st?.errors ?? 0,
      lastLatencyMs: st?.latency ?? null,
      createdAt: k.createdAt,
    });
    keysByGateway.set(k.gatewayId, list);
  }

  return gwRows.map((gw) => ({
    id: gw.id,
    name: gw.name,
    baseUrl: gw.baseUrl,
    keys: keysByGateway.get(gw.id) ?? [],
    modelCount: modelsPerGateway.get(gw.id)?.size ?? 0,
    createdAt: gw.createdAt,
  }));
}

export function ensureGatewayAndKeysTx(
  connection: DatabaseSync,
  params: { baseUrl: string; name?: string; keys: ParsedKeyEntry[] },
): { gatewayId: string; keyIds: string[]; addedKeyIds: string[]; gatewayName: string } {
  ensureGatewaysBackfilled(connection);
  const now = Date.now();
  const existingGw = connection.prepare("SELECT id, name FROM gateways WHERE base_url = ?")
    .get(params.baseUrl) as { id: string; name: string } | undefined;
  let gatewayId: string;
  let gatewayName: string;
  if (existingGw) {
    gatewayId = existingGw.id;
    gatewayName = params.name?.trim() ? params.name.trim().slice(0, 60) : existingGw.name;
    if (params.name?.trim() && gatewayName !== existingGw.name) {
      connection.prepare("UPDATE gateways SET name = ? WHERE id = ?").run(gatewayName, gatewayId);
    }
  } else {
    gatewayId = randomUUID();
    gatewayName = params.name?.trim() ? params.name.trim().slice(0, 60) : defaultGatewayName(params.baseUrl);
    connection.prepare("INSERT INTO gateways (id, name, base_url, created_at) VALUES (?, ?, ?, ?)")
      .run(gatewayId, gatewayName, params.baseUrl, now);
  }

  const existingKeys = connection.prepare(
    "SELECT id, encrypted_key AS encryptedKey FROM gateway_keys WHERE gateway_id = ? ORDER BY created_at, id",
  ).all(gatewayId) as Array<{ id: string; encryptedKey: string }>;
  const fpToId = new Map<string, string>();
  for (const k of existingKeys) {
    const plain = safeDecrypt(k.encryptedKey);
    if (plain) fpToId.set(keyFingerprint(plain), k.id);
  }

  const keyIds: string[] = [];
  const addedKeyIds: string[] = [];
  let seq = existingKeys.length;
  const insertKey = connection.prepare(
    "INSERT INTO gateway_keys (id, gateway_id, label, encrypted_key, enabled, max_concurrency, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
  );
  for (const entry of params.keys) {
    const fp = keyFingerprint(entry.apiKey);
    const hit = fpToId.get(fp);
    if (hit) {
      keyIds.push(hit);
      continue;
    }
    seq += 1;
    const keyId = randomUUID();
    const label = entry.label || `Key ${seq}`;
    insertKey.run(keyId, gatewayId, label, encryptSecret(entry.apiKey), entry.maxConcurrency, now + seq);
    fpToId.set(fp, keyId);
    keyIds.push(keyId);
    addedKeyIds.push(keyId);
  }
  return { gatewayId, keyIds, addedKeyIds, gatewayName };
}

export function createGatewayWithKeys(input: Record<string, unknown>) {
  const baseUrl = parseBaseUrl(input.baseUrl);
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 60) : "";
  const keys = parseGatewayKeyList(input);
  return transaction((connection) => ensureGatewayAndKeysTx(connection, { baseUrl, name, keys }));
}

export function addKeysToGateway(gatewayId: string, input: Record<string, unknown>) {
  const keys = parseGatewayKeyList(input);
  const bindExistingModels = input.bindExistingModels !== false;
  return transaction((connection) => {
    ensureGatewaysBackfilled(connection);
    const gw = connection.prepare("SELECT id, name, base_url AS baseUrl FROM gateways WHERE id = ?")
      .get(gatewayId) as { id: string; name: string; baseUrl: string } | undefined;
    if (!gw) throw new ModelInputError("网关不存在");

    const { addedKeyIds, keyIds } = ensureGatewayAndKeysTx(connection, {
      baseUrl: gw.baseUrl,
      keys,
    });

    let boundConnections = 0;
    if (bindExistingModels && addedKeyIds.length > 0) {
      const existingModels = connection.prepare(`
        SELECT model_id AS modelRowId, MIN(priority) AS priority,
          MIN(cost_per_image_micro_cny) AS costMicro
        FROM model_connections
        WHERE gateway_id = ?
        GROUP BY model_id
      `).all(gatewayId) as Array<{ modelRowId: string; priority: number; costMicro: number | null }>;

      const keyRows = connection.prepare(
        "SELECT id, encrypted_key AS encryptedKey, max_concurrency AS maxConcurrency FROM gateway_keys WHERE gateway_id = ?",
      ).all(gatewayId) as Array<{ id: string; encryptedKey: string; maxConcurrency: number | null }>;
      const keyMap = new Map(keyRows.map((r) => [r.id, r]));

      const checkDup = connection.prepare(
        "SELECT 1 FROM model_connections WHERE model_id = ? AND gateway_key_id = ? LIMIT 1",
      );
      const insertConn = connection.prepare(`
        INSERT INTO model_connections
          (id, model_id, base_url, encrypted_key, enabled, priority, max_concurrency, created_at, gateway_id, gateway_key_id, cost_per_image_micro_cny)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
      `);
      const now = Date.now();
      for (const m of existingModels) {
        for (const keyId of addedKeyIds) {
          if (checkDup.get(m.modelRowId, keyId)) continue;
          const k = keyMap.get(keyId);
          if (!k) continue;
          insertConn.run(
            randomUUID(), m.modelRowId, gw.baseUrl, k.encryptedKey,
            m.priority ?? 0, k.maxConcurrency, now, gatewayId, keyId, m.costMicro,
          );
          boundConnections += 1;
        }
      }
    }
    return { gatewayId, keyIds, addedKeyIds, boundConnections };
  });
}

export function updateGatewayMeta(gatewayId: string, input: Record<string, unknown>) {
  transaction((connection) => {
    ensureGatewaysBackfilled(connection);
    const gw = connection.prepare("SELECT id, name, base_url AS baseUrl FROM gateways WHERE id = ?")
      .get(gatewayId) as { id: string; name: string; baseUrl: string } | undefined;
    if (!gw) throw new ModelInputError("网关不存在");
    const nextName = input.name !== undefined ? text(input.name, "网关名称", 60) : gw.name;
    const nextUrl = input.baseUrl !== undefined ? parseBaseUrl(input.baseUrl) : gw.baseUrl;
    if (nextUrl !== gw.baseUrl) {
      const clash = connection.prepare("SELECT 1 FROM gateways WHERE base_url = ? AND id != ?").get(nextUrl, gatewayId);
      if (clash) throw new ModelInputError("该网关地址已存在");
    }
    connection.prepare("UPDATE gateways SET name = ?, base_url = ? WHERE id = ?").run(nextName, nextUrl, gatewayId);
    if (nextUrl !== gw.baseUrl) {
      connection.prepare("UPDATE model_connections SET base_url = ? WHERE gateway_id = ?").run(nextUrl, gatewayId);
      connection.prepare(`
        UPDATE models SET base_url = ?
        WHERE id IN (SELECT DISTINCT model_id FROM model_connections WHERE gateway_id = ?)
      `).run(nextUrl, gatewayId);
    }
  });
}

export function updateGatewayKey(keyId: string, input: Record<string, unknown>) {
  transaction((connection) => {
    ensureGatewaysBackfilled(connection);
    const keyRow = connection.prepare(
      "SELECT id, gateway_id AS gatewayId, label, encrypted_key AS encryptedKey, enabled, max_concurrency AS maxConcurrency FROM gateway_keys WHERE id = ?",
    ).get(keyId) as {
      id: string; gatewayId: string; label: string; encryptedKey: string; enabled: number; maxConcurrency: number | null;
    } | undefined;
    if (!keyRow) throw new ModelInputError("API Key 不存在");

    const nextLabel = typeof input.label === "string" ? input.label.trim().slice(0, 40) : keyRow.label;
    const rawApiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    const nextEncrypted = rawApiKey ? encryptSecret(parseApiKey(rawApiKey)) : keyRow.encryptedKey;
    const nextEnabled = typeof input.enabled === "boolean" ? Number(input.enabled) : keyRow.enabled;
    const nextMaxConcurrency = input.maxConcurrency === undefined
      ? keyRow.maxConcurrency
      : parseMaxConcurrency(input.maxConcurrency);

    connection.prepare(
      "UPDATE gateway_keys SET label = ?, encrypted_key = ?, enabled = ?, max_concurrency = ? WHERE id = ?",
    ).run(nextLabel, nextEncrypted, nextEnabled, nextMaxConcurrency, keyId);

    connection.prepare(`
      UPDATE model_connections
      SET encrypted_key = ?, enabled = ?, max_concurrency = ?
      WHERE gateway_key_id = ?
    `).run(nextEncrypted, nextEnabled, nextMaxConcurrency, keyId);
  });
}

export function deleteGatewayKey(keyId: string) {
  transaction((connection) => {
    ensureGatewaysBackfilled(connection);
    const keyRow = connection.prepare("SELECT id, gateway_id AS gatewayId FROM gateway_keys WHERE id = ?")
      .get(keyId) as { id: string; gatewayId: string } | undefined;
    if (!keyRow) throw new ModelInputError("API Key 不存在");
    const affectedModels = connection.prepare(
      "SELECT DISTINCT model_id AS modelId FROM model_connections WHERE gateway_key_id = ?",
    ).all(keyId) as Array<{ modelId: string }>;
    connection.prepare("DELETE FROM model_connections WHERE gateway_key_id = ?").run(keyId);
    connection.prepare("DELETE FROM gateway_keys WHERE id = ?").run(keyId);
    for (const { modelId } of affectedModels) {
      const left = connection.prepare("SELECT COUNT(*) AS count FROM model_connections WHERE model_id = ?")
        .get(modelId) as { count: number };
      if (left.count === 0) connection.prepare("DELETE FROM models WHERE id = ?").run(modelId);
    }
    const keysLeft = connection.prepare("SELECT COUNT(*) AS count FROM gateway_keys WHERE gateway_id = ?")
      .get(keyRow.gatewayId) as { count: number };
    if (keysLeft.count === 0) connection.prepare("DELETE FROM gateways WHERE id = ?").run(keyRow.gatewayId);
  });
}

export function deleteGateway(gatewayId: string) {
  transaction((connection) => {
    ensureGatewaysBackfilled(connection);
    const gw = connection.prepare("SELECT id FROM gateways WHERE id = ?").get(gatewayId);
    if (!gw) throw new ModelInputError("网关不存在");
    const affectedModels = connection.prepare(
      "SELECT DISTINCT model_id AS modelId FROM model_connections WHERE gateway_id = ?",
    ).all(gatewayId) as Array<{ modelId: string }>;
    connection.prepare("DELETE FROM model_connections WHERE gateway_id = ?").run(gatewayId);
    connection.prepare("DELETE FROM gateways WHERE id = ?").run(gatewayId);
    for (const { modelId } of affectedModels) {
      const left = connection.prepare("SELECT COUNT(*) AS count FROM model_connections WHERE model_id = ?")
        .get(modelId) as { count: number };
      if (left.count === 0) connection.prepare("DELETE FROM models WHERE id = ?").run(modelId);
    }
  });
}

export function gatewayKeyCredentials(gatewayKeyId: string): {
  gatewayId: string; gatewayKeyId: string; baseUrl: string; apiKey: string; maxConcurrency: number | null;
} {
  const connection = db();
  ensureGatewaysBackfilled(connection);
  const row = connection.prepare(`
    SELECT k.id AS gatewayKeyId, k.gateway_id AS gatewayId, g.base_url AS baseUrl,
      k.encrypted_key AS encryptedKey, k.max_concurrency AS maxConcurrency
    FROM gateway_keys k
    JOIN gateways g ON g.id = k.gateway_id
    WHERE k.id = ?
  `).get(gatewayKeyId) as {
    gatewayKeyId: string; gatewayId: string; baseUrl: string; encryptedKey: string; maxConcurrency: number | null;
  } | undefined;
  if (!row) throw new ModelInputError("指定的 API Key 不存在或已移除");
  return {
    gatewayId: row.gatewayId,
    gatewayKeyId: row.gatewayKeyId,
    baseUrl: row.baseUrl,
    apiKey: decryptSecret(row.encryptedKey),
    maxConcurrency: row.maxConcurrency,
  };
}

export function gatewayDefaultCredentials(gatewayId: string): {
  gatewayId: string; gatewayKeyId: string; baseUrl: string; apiKey: string;
} {
  const connection = db();
  ensureGatewaysBackfilled(connection);
  const row = connection.prepare(`
    SELECT k.id AS gatewayKeyId, k.gateway_id AS gatewayId, g.base_url AS baseUrl, k.encrypted_key AS encryptedKey
    FROM gateway_keys k
    JOIN gateways g ON g.id = k.gateway_id
    WHERE k.gateway_id = ?
    ORDER BY k.enabled DESC, k.created_at, k.id
    LIMIT 1
  `).get(gatewayId) as {
    gatewayKeyId: string; gatewayId: string; baseUrl: string; encryptedKey: string;
  } | undefined;
  if (!row) throw new ModelInputError("该网关下没有可用的 API Key");
  return {
    gatewayId: row.gatewayId,
    gatewayKeyId: row.gatewayKeyId,
    baseUrl: row.baseUrl,
    apiKey: decryptSecret(row.encryptedKey),
  };
}

export function resolveGatewayCredentials(input: Record<string, unknown>): { baseUrl: string; apiKey: string } {
  if (typeof input.gatewayKeyId === "string" && input.gatewayKeyId) {
    const { baseUrl, apiKey } = gatewayKeyCredentials(input.gatewayKeyId);
    return { baseUrl, apiKey };
  }
  if (typeof input.gatewayId === "string" && input.gatewayId) {
    const { baseUrl, apiKey } = gatewayDefaultCredentials(input.gatewayId);
    return { baseUrl, apiKey };
  }
  if (typeof input.connectionId === "string" && input.connectionId) {
    const row = db().prepare("SELECT base_url AS baseUrl, encrypted_key AS encryptedKey FROM model_connections WHERE id = ?")
      .get(input.connectionId) as { baseUrl: string; encryptedKey: string } | undefined;
    if (!row) throw new ModelInputError("此网关连接已移除，请重新接入");
    return { baseUrl: row.baseUrl, apiKey: decryptSecret(row.encryptedKey) };
  }
  const baseUrl = parseBaseUrl(input.baseUrl);
  const keys = parseGatewayKeyList(input);
  return { baseUrl, apiKey: keys[0].apiKey };
}

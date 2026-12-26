import type { DatabaseSync } from "node:sqlite";

export function initializeInferenceSchema(connection: DatabaseSync) {
  connection.exec("DROP INDEX IF EXISTS users_admin;");
  const userColumns = new Set((connection.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((row) => row.name));
  if (!userColumns.has("hidden")) {
    connection.exec("ALTER TABLE users ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;");
  }

  const modelColumns = new Set((connection.prepare("PRAGMA table_info(models)").all() as { name: string }[]).map((row) => row.name));
  for (const [name, type] of [
    ["billing_owner", "TEXT NOT NULL DEFAULT 'provider'"],
    ["delivery_mode", "TEXT NOT NULL DEFAULT 'direct'"],
    ["price_per_image_micro_cny", "INTEGER"],
    ["price_input_per_m_micro_cny", "INTEGER"],
    ["price_output_per_m_micro_cny", "INTEGER"],
    ["official_price_micro_cny", "INTEGER"],
    ["official_price_unit", "TEXT"],
    ["official_price_source", "TEXT"],
    ["official_price_updated_at", "INTEGER"],
  ]) {
    if (!modelColumns.has(name)) connection.exec(`ALTER TABLE models ADD COLUMN ${name} ${type}`);
  }

  const columns = new Set((connection.prepare("PRAGMA table_info(usage)").all() as { name: string }[]).map((row) => row.name));
  for (const [name, type] of [
    ["trace_id", "TEXT"], ["parent_id", "INTEGER"], ["attempt_no", "INTEGER NOT NULL DEFAULT 0"],
    ["attempt_key", "TEXT"], ["endpoint", "TEXT"], ["error_message", "TEXT"],
    ["reported_at", "INTEGER"], ["lease_until", "INTEGER"], ["context_json", "TEXT"],
    ["feature", "TEXT"], ["cost_micro_cny", "INTEGER"],
    ["billing_owner", "TEXT NOT NULL DEFAULT 'provider'"],
    ["service_category", "TEXT"],
    ["delivery_mode", "TEXT"],
    ["unit_price_snapshot", "TEXT"],
    ["connection_id", "TEXT"],
  ]) {
    if (!columns.has(name)) connection.exec(`ALTER TABLE usage ADD COLUMN ${name} ${type}`);
  }
  connection.exec(`
    CREATE TABLE IF NOT EXISTS gateways (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS gateways_base_url ON gateways(base_url);
    CREATE TABLE IF NOT EXISTS gateway_keys (
      id TEXT PRIMARY KEY,
      gateway_id TEXT NOT NULL REFERENCES gateways(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT '',
      encrypted_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      max_concurrency INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS gateway_keys_gateway ON gateway_keys(gateway_id, created_at);
    CREATE TABLE IF NOT EXISTS model_connections (
      id TEXT PRIMARY KEY,
      model_id TEXT NOT NULL REFERENCES models(id) ON DELETE CASCADE,
      base_url TEXT NOT NULL,
      encrypted_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      priority INTEGER NOT NULL DEFAULT 0,
      max_concurrency INTEGER,
      cooldown_until INTEGER,
      last_checked_at INTEGER,
      last_latency_ms INTEGER,
      last_error TEXT,
      created_at INTEGER NOT NULL,
      gateway_id TEXT,
      gateway_key_id TEXT,
      cost_per_image_micro_cny INTEGER
    );
    CREATE INDEX IF NOT EXISTS model_connections_model ON model_connections(model_id, priority, created_at);
    CREATE TABLE IF NOT EXISTS user_models (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image')),
      model_id TEXT NOT NULL,
      base_url TEXT NOT NULL,
      encrypted_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (user_id, kind, model_id)
    );
    CREATE INDEX IF NOT EXISTS user_models_user ON user_models(user_id, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS usage_attempt_key ON usage(user_id, attempt_key) WHERE attempt_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS usage_started_owner ON usage(started_at DESC, billing_owner);
    CREATE TABLE IF NOT EXISTS generation_tasks (
      user_id TEXT NOT NULL REFERENCES users(id), task_id TEXT NOT NULL, batch_id TEXT NOT NULL,
      batch_index INTEGER, title TEXT NOT NULL, source_name TEXT, workspace TEXT NOT NULL,
      status TEXT NOT NULL, error_message TEXT, updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, task_id)
    );
    CREATE INDEX IF NOT EXISTS generation_tasks_batch ON generation_tasks(user_id, batch_id);
  `);
  const connColumns = new Set((connection.prepare("PRAGMA table_info(model_connections)").all() as { name: string }[]).map((row) => row.name));
  for (const [name, type] of [
    ["gateway_id", "TEXT"],
    ["gateway_key_id", "TEXT"],
    ["cost_per_image_micro_cny", "INTEGER"],
  ]) {
    if (!connColumns.has(name)) connection.exec(`ALTER TABLE model_connections ADD COLUMN ${name} ${type}`);
  }
  connection.exec(`
    CREATE INDEX IF NOT EXISTS model_connections_gateway ON model_connections(gateway_id);
    CREATE INDEX IF NOT EXISTS model_connections_key ON model_connections(gateway_key_id);
  `);
  // Existing single-connection models become the first connection of each model.
  const legacyRows = connection.prepare(`
    SELECT m.id, m.base_url AS baseUrl, m.encrypted_key AS encryptedKey, m.created_at AS createdAt
    FROM models m
    WHERE NOT EXISTS (SELECT 1 FROM model_connections c WHERE c.model_id = m.id)
  `).all() as { id: string; baseUrl: string; encryptedKey: string; createdAt: number }[];
  const insertLegacy = connection.prepare(`
    INSERT INTO model_connections (id, model_id, base_url, encrypted_key, enabled, priority, created_at)
    VALUES (?, ?, ?, ?, 1, 0, ?)
  `);
  for (const row of legacyRows) insertLegacy.run(row.id, row.id, row.baseUrl, row.encryptedKey, row.createdAt);
}

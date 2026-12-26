import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { initializeInferenceSchema } from "./inference-schema";
import { DatabaseSync } from "node:sqlite";

let database: DatabaseSync | undefined;

export function db(): DatabaseSync {
  if (database) return database;

  const filename = resolve(/* turbopackIgnore: true */ process.env.KADA_DB_PATH || ".kada/kada.sqlite");
  mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const connection = new DatabaseSync(filename);
  try {
    connection.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        created_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS users_active_username
        ON users(username) WHERE deleted_at IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS users_admin
        ON users(role) WHERE role = 'admin';

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

      CREATE TABLE IF NOT EXISTS login_attempts (
        username TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS models (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'agent')),
        model_id TEXT NOT NULL,
        base_url TEXT NOT NULL,
        encrypted_key TEXT NOT NULL,
        enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
        created_at INTEGER NOT NULL,
        UNIQUE (kind, model_id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS models_enabled_agent
        ON models(kind) WHERE kind = 'agent' AND enabled = 1;

      CREATE TABLE IF NOT EXISTS model_image_sizes (
        model_id TEXT PRIMARY KEY REFERENCES models(id) ON DELETE CASCADE,
        sizes TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS usage (
        id INTEGER PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        username TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'agent')),
        model_id TEXT NOT NULL,
        model_name TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        duration_ms INTEGER,
        status TEXT NOT NULL CHECK (status IN ('pending', 'success', 'failed')),
        upstream_status INTEGER,
        upstream_request_id TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        total_tokens INTEGER,
        image_count INTEGER
      );
      CREATE INDEX IF NOT EXISTS usage_user_id ON usage(user_id, id DESC);

      CREATE TABLE IF NOT EXISTS layout_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        filename TEXT NOT NULL,
        mime TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        uploaded_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS layout_templates_created ON layout_templates(created_at DESC);

      -- Built-in walls have a row only once someone edits them; base_json is then NULL
      -- and the defaults come from code. edited_json holds only the fields a person set.
      CREATE TABLE IF NOT EXISTS shiguang_walls (
        id TEXT PRIMARY KEY,
        base_json TEXT,
        edited_json TEXT NOT NULL DEFAULT '{}',
        updated_by TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS shiguang_scene_first_picks (
        scene TEXT PRIMARY KEY,
        wall_id TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS service_configs (
        service_key TEXT PRIMARY KEY CHECK (service_key IN ('jev', 'multimodal')),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        base_url TEXT NOT NULL,
        encrypted_key TEXT NOT NULL,
        model_id TEXT NOT NULL,
        fallback_models_json TEXT NOT NULL DEFAULT '[]',
        extra_json TEXT NOT NULL DEFAULT '{}',
        billing_owner TEXT NOT NULL DEFAULT 'provider' CHECK (billing_owner IN ('provider', 'customer')),
        price_input_per_m_micro_cny INTEGER,
        price_output_per_m_micro_cny INTEGER,
        price_per_call_micro_cny INTEGER,
        updated_at INTEGER NOT NULL
      );
    `);
    initializeInferenceSchema(connection);
    database = connection;
    return database;
  } catch (error) {
    connection.close();
    throw error;
  }
}

export function transaction<T>(operation: (connection: DatabaseSync) => T): T {
  const connection = db();
  connection.exec("BEGIN IMMEDIATE");
  try {
    const result = operation(connection);
    connection.exec("COMMIT");
    return result;
  } catch (error) {
    connection.exec("ROLLBACK");
    throw error;
  }
}

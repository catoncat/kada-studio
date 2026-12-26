import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const KADA_ENV_PATH = "/etc/kada/env";
const SHIGUANG_ENV_PATH = "/etc/shiguang/env";
const KADA_DB_PATH = "/var/lib/kada/kada.sqlite";
const SHIGUANG_DB_PATH = "/var/lib/shiguang/shiguang.sqlite";
const KADA_WALLS_DIR = "/var/lib/kada/shiguang-walls";
const SHIGUANG_WALLS_DIR = "/var/lib/shiguang/shiguang-walls";

function parseEnvFile(filePath) {
  const result = {};
  if (!existsSync(filePath)) return result;
  const content = readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const line = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value.replace(/\\(["\\ntr])/g, (_, ch) => {
          if (ch === "n") return "\n";
          if (ch === "t") return "\t";
          if (ch === "r") return "\r";
          return ch;
        });
      }
    }
    result[key] = value;
  }
  return result;
}

function parseHexKey(hex, label) {
  if (!/^[a-f\d]{64}$/i.test(hex || "")) {
    throw new Error(`${label} missing or invalid 64-char hex encryption key`);
  }
  return Buffer.from(hex, "hex");
}

function encryptSecret(plaintext, keyBuf) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBuf, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

function decryptSecret(encoded, keyBuf) {
  const parts = encoded.split(".");
  if (parts.length !== 3) throw new Error("Invalid encrypted secret format");
  const [iv, tag, encrypted] = parts.map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", keyBuf, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

function normalizeGatewayOrigin(rawBaseUrl) {
  const clean = (rawBaseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) return "";
  return clean.replace(/\/v1(?:\/systemone)?$/i, "");
}

function tableExists(conn, name) {
  return Boolean(conn.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function ensureTargetSchema(conn) {
  conn.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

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

  const modelColumns = new Set(conn.prepare("PRAGMA table_info(models)").all().map((row) => row.name));
  for (const [name, type] of [
    ["billing_owner", "TEXT NOT NULL DEFAULT 'provider'"],
    ["delivery_mode", "TEXT NOT NULL DEFAULT 'direct'"],
    ["price_per_image_micro_cny", "INTEGER"],
    ["price_input_per_m_micro_cny", "INTEGER"],
    ["price_output_per_m_micro_cny", "INTEGER"],
  ]) {
    if (!modelColumns.has(name)) conn.exec(`ALTER TABLE models ADD COLUMN ${name} ${type}`);
  }
}

function copyMissingFiles(srcDir, dstDir) {
  if (!existsSync(srcDir)) return 0;
  mkdirSync(dstDir, { recursive: true, mode: 0o750 });
  let copied = 0;
  for (const name of readdirSync(srcDir)) {
    const srcPath = join(srcDir, name);
    const dstPath = join(dstDir, name);
    const st = statSync(srcPath);
    if (st.isDirectory()) {
      copied += copyMissingFiles(srcPath, dstPath);
    } else if (!existsSync(dstPath)) {
      copyFileSync(srcPath, dstPath);
      copied += 1;
    }
  }
  return copied;
}

function main() {
  const kadaEnv = parseEnvFile(KADA_ENV_PATH);
  const shiguangEnv = parseEnvFile(SHIGUANG_ENV_PATH);
  const kadaKey = parseHexKey(kadaEnv.KADA_MODEL_ENCRYPTION_KEY, "KADA");
  const shiguangKey = parseHexKey(shiguangEnv.KADA_MODEL_ENCRYPTION_KEY, "Shiguang");

  mkdirSync(dirname(SHIGUANG_DB_PATH), { recursive: true, mode: 0o700 });
  const source = new DatabaseSync(KADA_DB_PATH, { readOnly: true });
  const target = new DatabaseSync(SHIGUANG_DB_PATH);

  let wallsMigrated = 0;
  let picksMigrated = 0;
  let wallFilesCopied = 0;
  let modelsSeeded = 0;
  let servicesSeeded = 0;

  try {
    ensureTargetSchema(target);

    if (tableExists(source, "shiguang_walls")) {
      const rows = source.prepare("SELECT id, base_json, edited_json, updated_by, updated_at FROM shiguang_walls").all();
      const insertWall = target.prepare(
        "INSERT OR IGNORE INTO shiguang_walls (id, base_json, edited_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)",
      );
      for (const row of rows) {
        wallsMigrated += insertWall.run(row.id, row.base_json, row.edited_json, row.updated_by, row.updated_at).changes;
      }
    }

    if (tableExists(source, "shiguang_scene_first_picks")) {
      const rows = source.prepare("SELECT scene, wall_id, updated_by, updated_at FROM shiguang_scene_first_picks").all();
      const insertPick = target.prepare(
        "INSERT OR IGNORE INTO shiguang_scene_first_picks (scene, wall_id, updated_by, updated_at) VALUES (?, ?, ?, ?)",
      );
      for (const row of rows) {
        picksMigrated += insertPick.run(row.scene, row.wall_id, row.updated_by, row.updated_at).changes;
      }
    }

    wallFilesCopied = copyMissingFiles(KADA_WALLS_DIR, SHIGUANG_WALLS_DIR);

    const existingModelsCount = target.prepare("SELECT COUNT(*) AS count FROM models").get().count;
    if (existingModelsCount === 0 && tableExists(source, "models")) {
      const imageModels = source
        .prepare("SELECT id, name, kind, model_id, base_url, encrypted_key, enabled, created_at FROM models WHERE kind = 'image' AND enabled = 1")
        .all();
      const insertModel = target.prepare(`
        INSERT OR IGNORE INTO models (id, name, kind, model_id, base_url, encrypted_key, enabled, created_at, billing_owner, delivery_mode)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'provider', 'direct')
      `);
      const hasSizes = tableExists(source, "model_image_sizes");
      const getSizes = hasSizes ? source.prepare("SELECT sizes FROM model_image_sizes WHERE model_id = ?") : null;
      const insertSizes = target.prepare("INSERT OR IGNORE INTO model_image_sizes (model_id, sizes) VALUES (?, ?)");

      for (const row of imageModels) {
        const plainKey = decryptSecret(row.encrypted_key, kadaKey);
        const reEncrypted = encryptSecret(plainKey, shiguangKey);
        const res = insertModel.run(row.id, row.name, row.kind, row.model_id, row.base_url, reEncrypted, row.enabled, row.created_at);
        if (res.changes > 0) {
          modelsSeeded += 1;
          if (getSizes) {
            const sizeRow = getSizes.get(row.id);
            if (sizeRow?.sizes) insertSizes.run(row.id, sizeRow.sizes);
          }
        }
      }
    }

    const originUrl = normalizeGatewayOrigin(kadaEnv.KADA_JEV_BASE_URL || "");
    const rawJevKey = (kadaEnv.KADA_JEV_API_KEY || "").trim();
    if (originUrl && rawJevKey) {
      const now = Date.now();
      const hasService = target.prepare("SELECT 1 FROM service_configs WHERE service_key = ?");
      const insertService = target.prepare(`
        INSERT OR IGNORE INTO service_configs (
          service_key, enabled, base_url, encrypted_key, model_id, fallback_models_json,
          extra_json, billing_owner, price_input_per_m_micro_cny, price_output_per_m_micro_cny,
          price_per_call_micro_cny, updated_at
        ) VALUES (?, 1, ?, ?, ?, ?, ?, 'provider', ?, ?, NULL, ?)
      `);

      if (!hasService.get("jev")) {
        const encrypted = encryptSecret(rawJevKey, shiguangKey);
        servicesSeeded += insertService.run(
          "jev",
          originUrl,
          encrypted,
          "typesafe/jev-latest",
          "[]",
          "{}",
          280_000,
          null,
          now,
        ).changes;
      }

      if (!hasService.get("multimodal")) {
        const encrypted = encryptSecret(rawJevKey, shiguangKey);
        servicesSeeded += insertService.run(
          "multimodal",
          originUrl,
          encrypted,
          "auto/deepseek-v4.1-flash",
          JSON.stringify(["google/models/gemini-flash-lite-latest"]),
          JSON.stringify({ reasoningEffort: "none" }),
          1_000_500,
          4_002_000,
          now,
        ).changes;
      }
    }
  } finally {
    source.close();
    target.close();
  }

  console.log(JSON.stringify({ wallsMigrated, picksMigrated, wallFilesCopied, modelsSeeded, servicesSeeded }));
}

main();

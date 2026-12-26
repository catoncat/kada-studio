#!/usr/bin/env node
/**
 * Seed a fresh standalone Shiguang server directly from an existing Shiguang
 * reference host (no KADA database required on the target server).
 *
 * Copies:
 *   - Enabled image models + output sizes + unit prices (re-encrypted with target key)
 *   - JEV & multimodal service_configs (re-encrypted with target key)
 *   - Custom shiguang_walls & shiguang_scene_first_picks metadata
 *   - Optional Shipbox env vars (--with-shipbox)
 *
 * Usage:
 *   node scripts/seed-shiguang-remote.mjs --to customer-main
 *   CUST_KEY="sk-..." node scripts/seed-shiguang-remote.mjs --to customer-main --image-api-key-env CUST_KEY --with-shipbox
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const HOSTS_FILE = resolve(import.meta.dirname, "../ops/shiguang-hosts.conf");

function loadHostsMap() {
  const map = new Map();
  if (!existsSync(HOSTS_FILE)) return map;
  for (const raw of readFileSync(HOSTS_FILE, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [name, sshHost] = line.split(/\s+/);
    if (name && sshHost) map.set(name, sshHost);
  }
  return map;
}

function parseArgs(argv) {
  const args = {
    from: "customer-main",
    to: "",
    imageApiKeyEnv: "",
    deliveryMode: "",
    withShipbox: false,
    overwrite: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--from") args.from = String(argv[++i] || "");
    else if (a === "--to") args.to = String(argv[++i] || "");
    else if (a === "--image-api-key-env") args.imageApiKeyEnv = String(argv[++i] || "");
    else if (a === "--delivery-mode") args.deliveryMode = String(argv[++i] || "");
    else if (a === "--with-shipbox") args.withShipbox = true;
    else if (a === "--overwrite") args.overwrite = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!args.to) throw new Error("Missing required --to <target_name_or_ssh_host>");
  if (args.deliveryMode && !["direct", "proxy"].includes(args.deliveryMode)) {
    throw new Error(`Invalid --delivery-mode: ${args.deliveryMode}`);
  }
  return args;
}

const EXPORT_REMOTE_JS = `
const { createDecipheriv } = require("node:crypto");
const { existsSync, readFileSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");

function parseEnv(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, "utf8").split(/\\r?\\n/)) {
    const line = raw.trim().replace(/^export\\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[line.slice(0, eq).trim()] = val;
  }
  return out;
}

function decrypt(encoded, keyBuf) {
  const [iv, tag, enc] = encoded.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = createDecipheriv("aes-256-gcm", keyBuf, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

const env = parseEnv("/etc/shiguang/env");
const keyHex = env.KADA_MODEL_ENCRYPTION_KEY || "";
if (!/^[a-f\\d]{64}$/i.test(keyHex)) throw new Error("Source missing valid KADA_MODEL_ENCRYPTION_KEY");
const keyBuf = Buffer.from(keyHex, "hex");

const db = new DatabaseSync("/var/lib/shiguang/shiguang.sqlite", { readOnly: true });
try {
  const sizesMap = new Map(
    db.prepare("SELECT model_id, sizes FROM model_image_sizes").all().map((r) => [r.model_id, r.sizes]),
  );
  const models = db.prepare(
    "SELECT id, name, kind, model_id, base_url, encrypted_key, enabled, created_at, billing_owner, delivery_mode, price_per_image_micro_cny, price_input_per_m_micro_cny, price_output_per_m_micro_cny FROM models WHERE kind = 'image' AND enabled = 1"
  ).all().map((m) => ({
    ...m,
    api_key: decrypt(m.encrypted_key, keyBuf),
    encrypted_key: undefined,
    sizes: sizesMap.get(m.id) || null,
  }));

  const services = db.prepare(
    "SELECT service_key, enabled, base_url, encrypted_key, model_id, fallback_models_json, extra_json, billing_owner, price_input_per_m_micro_cny, price_output_per_m_micro_cny, price_per_call_micro_cny, updated_at FROM service_configs"
  ).all().map((s) => ({
    ...s,
    api_key: decrypt(s.encrypted_key, keyBuf),
    encrypted_key: undefined,
  }));

  const walls = db.prepare("SELECT id, base_json, edited_json, updated_by, updated_at FROM shiguang_walls").all();
  const picks = db.prepare("SELECT scene, wall_id, updated_by, updated_at FROM shiguang_scene_first_picks").all();

  const shipbox = {};
  for (const k of ["SHIPBOX_INBOX_URL", "SHIPBOX_APP_ID", "SHIPBOX_INGEST_KEY", "SHIPBOX_REPORTER_SECRET"]) {
    if (env[k]) shipbox[k] = env[k];
  }

  process.stdout.write(JSON.stringify({ models, services, walls, picks, shipbox }));
} finally {
  db.close();
}
`;

const IMPORT_REMOTE_JS = `
const { createCipheriv, randomBytes } = require("node:crypto");
const { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync } = require("node:fs");
const { dirname } = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function parseEnv(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, "utf8").split(/\\r?\\n/)) {
    const line = raw.trim().replace(/^export\\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[line.slice(0, eq).trim()] = val;
  }
  return out;
}

function encrypt(plain, keyBuf) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyBuf, iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((p) => p.toString("base64url")).join(".");
}

const payload = JSON.parse(readFileSync(0, "utf8"));
const envPath = "/etc/shiguang/env";
const env = parseEnv(envPath);
const keyHex = env.KADA_MODEL_ENCRYPTION_KEY || "";
if (!/^[a-f\\d]{64}$/i.test(keyHex)) throw new Error("Target missing valid KADA_MODEL_ENCRYPTION_KEY in /etc/shiguang/env");
const keyBuf = Buffer.from(keyHex, "hex");

let shipboxAdded = 0;
if (payload.withShipbox && payload.shipbox) {
  const lines = [];
  for (const [k, v] of Object.entries(payload.shipbox)) {
    if (!env[k] && v) {
      lines.push(k + "=" + v);
      shipboxAdded += 1;
    }
  }
  if (lines.length > 0) {
    appendFileSync(envPath, "\\n" + lines.join("\\n") + "\\n", "utf8");
    chmodSync(envPath, 0o600);
  }
}

const dbPath = "/var/lib/shiguang/shiguang.sqlite";
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(dbPath);
try {
  db.exec(\`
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
      billing_owner TEXT NOT NULL DEFAULT 'provider',
      delivery_mode TEXT NOT NULL DEFAULT 'direct',
      price_per_image_micro_cny INTEGER,
      price_input_per_m_micro_cny INTEGER,
      price_output_per_m_micro_cny INTEGER,
      UNIQUE (kind, model_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS models_enabled_agent ON models(kind) WHERE kind = 'agent' AND enabled = 1;
    CREATE TABLE IF NOT EXISTS model_image_sizes (
      model_id TEXT PRIMARY KEY REFERENCES models(id) ON DELETE CASCADE,
      sizes TEXT NOT NULL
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
  \`);

  const mode = payload.overwrite ? "INSERT OR REPLACE" : "INSERT OR IGNORE";
  const insModel = db.prepare(\`
    \${mode} INTO models (
      id, name, kind, model_id, base_url, encrypted_key, enabled, created_at,
      billing_owner, delivery_mode, price_per_image_micro_cny,
      price_input_per_m_micro_cny, price_output_per_m_micro_cny
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  \`);
  const insSize = db.prepare(\`\${mode} INTO model_image_sizes (model_id, sizes) VALUES (?, ?)\`);
  const insSvc = db.prepare(\`
    \${mode} INTO service_configs (
      service_key, enabled, base_url, encrypted_key, model_id,
      fallback_models_json, extra_json, billing_owner,
      price_input_per_m_micro_cny, price_output_per_m_micro_cny,
      price_per_call_micro_cny, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  \`);
  const insWall = db.prepare(\`\${mode} INTO shiguang_walls (id, base_json, edited_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)\`);
  const insPick = db.prepare(\`\${mode} INTO shiguang_scene_first_picks (scene, wall_id, updated_by, updated_at) VALUES (?, ?, ?, ?)\`);

  let modelsSeeded = 0;
  let servicesSeeded = 0;
  let wallsSeeded = 0;
  let picksSeeded = 0;

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const m of payload.models) {
      const apiKey = payload.imageApiKeyOverride || m.api_key;
      const deliveryMode = payload.deliveryMode || m.delivery_mode || "direct";
      const res = insModel.run(
        m.id, m.name, m.kind, m.model_id, m.base_url, encrypt(apiKey, keyBuf),
        m.enabled, m.created_at, m.billing_owner || "provider", deliveryMode,
        m.price_per_image_micro_cny ?? null, m.price_input_per_m_micro_cny ?? null, m.price_output_per_m_micro_cny ?? null,
      );
      if (res.changes > 0) {
        modelsSeeded += 1;
        if (m.sizes) insSize.run(m.id, m.sizes);
      }
    }
    for (const s of payload.services) {
      servicesSeeded += Number(insSvc.run(
        s.service_key, s.enabled, s.base_url, encrypt(s.api_key, keyBuf), s.model_id,
        s.fallback_models_json, s.extra_json, s.billing_owner || "provider",
        s.price_input_per_m_micro_cny ?? null, s.price_output_per_m_micro_cny ?? null,
        s.price_per_call_micro_cny ?? null, s.updated_at || Date.now(),
      ).changes);
    }
    for (const w of payload.walls) {
      wallsSeeded += Number(insWall.run(w.id, w.base_json, w.edited_json, w.updated_by, w.updated_at).changes);
    }
    for (const p of payload.picks) {
      picksSeeded += Number(insPick.run(p.scene, p.wall_id, p.updated_by, p.updated_at).changes);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  console.log(JSON.stringify({ modelsSeeded, servicesSeeded, wallsSeeded, picksSeeded, shipboxAdded }));
} finally {
  db.close();
}
`;

function main() {
  const args = parseArgs(process.argv.slice(2));
  const hosts = loadHostsMap();
  const fromHost = hosts.get(args.from) || args.from;
  const toHost = hosts.get(args.to) || args.to;

  let imageApiKeyOverride = "";
  if (args.imageApiKeyEnv) {
    imageApiKeyOverride = (process.env[args.imageApiKeyEnv] || "").trim();
    if (!imageApiKeyOverride) {
      throw new Error(`Environment variable ${args.imageApiKeyEnv} is empty`);
    }
  }

  const exp = spawnSync("ssh", [fromHost, "/usr/local/node24/bin/node", "-"], {
    input: EXPORT_REMOTE_JS,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (exp.status !== 0) {
    process.stderr.write(exp.stderr || "");
    throw new Error(`Failed exporting from ${fromHost}`);
  }
  const bundle = JSON.parse(exp.stdout);
  const payload = {
    ...bundle,
    imageApiKeyOverride: imageApiKeyOverride || undefined,
    deliveryMode: args.deliveryMode || undefined,
    withShipbox: args.withShipbox,
    overwrite: args.overwrite,
  };

  const importB64 = Buffer.from(IMPORT_REMOTE_JS, "utf8").toString("base64");
  const imp = spawnSync(
    "ssh",
    [toHost, `/usr/local/node24/bin/node -e 'eval(Buffer.from("${importB64}","base64").toString("utf8"))'`],
    {
      input: JSON.stringify(payload),
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    },
  );
  if (imp.status !== 0) {
    process.stderr.write(imp.stderr || "");
    throw new Error(`Failed importing to ${toHost}`);
  }

  const result = JSON.parse(imp.stdout);

  // Ensure DB ownership belongs to shiguang:shiguang; reload service if /etc/shiguang/env changed.
  const postCmd = result.shipboxAdded > 0
    ? "chown -R shiguang:shiguang /var/lib/shiguang && systemctl restart shiguang || true"
    : "chown -R shiguang:shiguang /var/lib/shiguang";
  const chown = spawnSync("ssh", [toHost, postCmd], {
    encoding: "utf8",
  });
  if (chown.status !== 0) {
    process.stderr.write(chown.stderr || "");
    throw new Error(`Failed finalizing target host ${toHost}`);
  }

  process.stdout.write(imp.stdout);
}

try {
  main();
} catch (err) {
  console.error("[seed-shiguang-remote] ERROR:", err.message);
  process.exit(1);
}

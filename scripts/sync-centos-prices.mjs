#!/usr/bin/env node
/**
 * Sync image-model CNY unit prices from ai.centos.hk ("生图/视频分组") into
 * Shiguang standalone and/or KADA SQLite databases on the remote host.
 *
 * Usage:
 *   node scripts/sync-centos-prices.mjs                      # dry-run preview (both DBs)
 *   node scripts/sync-centos-prices.mjs --apply --backfill   # update prices & backfill unpriced rows
 *   node scripts/sync-centos-prices.mjs --target shiguang --apply --backfill
 *   node scripts/sync-centos-prices.mjs --markup 1.0         # multiplier (default: 1 = original price)
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const HOSTS_FILE = resolve(import.meta.dirname, "../ops/shiguang-hosts.conf");
const KADA_HOST = process.env.KADA_HOST || "tc-lanli-2c4g";
const SHIGUANG_HOST = process.env.SHIGUANG_HOST || "customer-main";
const ORIGIN = (process.env.CENTOS_PRICING_ORIGIN || "https://ai.centos.hk").replace(/\/+$/, "");
const MICRO_PER_YUAN = 1_000_000;

function resolveNamedHost(nameOrHost) {
  if (!existsSync(HOSTS_FILE)) return nameOrHost;
  for (const raw of readFileSync(HOSTS_FILE, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [name, sshHost] = line.split(/\s+/);
    if (name === nameOrHost && sshHost) return sshHost;
  }
  return nameOrHost;
}

const DB_PATHS = {
  shiguang: "/var/lib/shiguang/shiguang.sqlite",
  kada: "/var/lib/kada/kada.sqlite",
};

function parseArgs(argv) {
  const args = {
    apply: false,
    backfill: false,
    markup: 1,
    group: "生图/视频分组",
    target: "both",
    host: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--apply") args.apply = true;
    else if (a === "--backfill") args.backfill = true;
    else if (a === "--markup") args.markup = Number(argv[++i]);
    else if (a === "--group") args.group = String(argv[++i] || "");
    else if (a === "--target") args.target = String(argv[++i] || "");
    else if (a === "--host") args.host = String(argv[++i] || "");
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!Number.isFinite(args.markup) || args.markup <= 0 || args.markup > 100) {
    throw new Error(`Invalid --markup: ${args.markup}`);
  }
  if (!["both", "shiguang", "kada"].includes(args.target)) {
    throw new Error(`Invalid --target: ${args.target}`);
  }
  return args;
}

function parseBillingExprUnitYuan(model, groupRatio) {
  const expr = String(model.billing_expr || "");
  const imgMatch = expr.match(/tier\([^,]+,\s*fixed\(\s*([0-9.]+)\s*\)\)\s*\*\s*image_count/);
  if (imgMatch) {
    const unit = Number(imgMatch[1]) * groupRatio;
    if (Number.isFinite(unit) && unit >= 0) {
      return { unitYuan: unit, unitType: "per_image", source: "billing_expr" };
    }
  }
  const baseMatch = expr.match(/tier\([^,]+,\s*fixed\(\s*([0-9.]+)\s*\)\)/);
  if (baseMatch) {
    const unit = Number(baseMatch[1]) * groupRatio;
    if (Number.isFinite(unit) && unit >= 0) {
      return { unitYuan: unit, unitType: "per_request", source: "billing_expr" };
    }
  }
  if (model.quota_type === 1 && Number(model.model_price) > 0) {
    const unit = Number(model.model_price) * groupRatio;
    if (Number.isFinite(unit) && unit >= 0) {
      return { unitYuan: unit, unitType: "per_call", source: "model_price" };
    }
  }
  return null;
}

async function fetchCentosPrices(group, markup) {
  const [statusRes, pricingRes] = await Promise.all([
    fetch(`${ORIGIN}/api/status`, { signal: AbortSignal.timeout(15_000) }),
    fetch(`${ORIGIN}/api/pricing`, { signal: AbortSignal.timeout(15_000) }),
  ]);
  if (!statusRes.ok) throw new Error(`/api/status HTTP ${statusRes.status}`);
  if (!pricingRes.ok) throw new Error(`/api/pricing HTTP ${pricingRes.status}`);

  const status = await statusRes.json();
  const pricing = await pricingRes.json();
  const displayType = status?.data?.quota_display_type;
  const priceScale = Number(status?.data?.price ?? 1);
  if (displayType !== "CNY" || !Number.isFinite(priceScale) || priceScale <= 0) {
    throw new Error(`Unexpected currency config: display=${displayType}, price=${priceScale}`);
  }
  const groupRatio = Number(pricing?.group_ratio?.[group]);
  if (!Number.isFinite(groupRatio) || groupRatio <= 0) {
    throw new Error(`Group "${group}" not found in group_ratio`);
  }

  const entries = {};
  for (const model of pricing.data || []) {
    if (!(model.enable_groups || []).includes(group)) continue;
    const parsed = parseBillingExprUnitYuan(model, groupRatio);
    if (!parsed) continue;
    const finalYuan = parsed.unitYuan * priceScale * markup;
    entries[model.model_name] = {
      modelId: model.model_name,
      unitYuan: finalYuan,
      microCny: Math.round(finalYuan * MICRO_PER_YUAN),
      unitType: parsed.unitType,
      source: parsed.source,
    };
  }
  return {
    pricingVersion: pricing.pricing_version || "",
    currency: displayType,
    group,
    groupRatio,
    markup,
    entries,
  };
}

function buildRemoteScript(payload) {
  return `
const { DatabaseSync } = require("node:sqlite");
const payload = ${JSON.stringify(payload)};
const MICRO_PER_YUAN = 1_000_000;
const results = [];

for (const target of payload.targets) {
  const db = new DatabaseSync(target.dbPath, { readOnly: !payload.apply });
  try {
    const models = db.prepare(
      "SELECT id, model_id AS modelId, name, enabled, price_per_image_micro_cny AS currentMicro FROM models WHERE kind = 'image' ORDER BY model_id"
    ).all();

    const updates = [];
    const unmatched = [];
    for (const m of models) {
      const p = payload.entries[m.modelId];
      if (!p) {
        unmatched.push(m.modelId);
        continue;
      }
      if (m.currentMicro !== p.microCny) {
        updates.push({
          id: m.id,
          modelId: m.modelId,
          name: m.name,
          enabled: m.enabled,
          beforeMicro: m.currentMicro,
          afterMicro: p.microCny,
          unitType: p.unitType,
        });
      }
    }

    let updatedModels = 0;
    let backfilledRows = 0;
    let backfilledMicroCny = 0;

    if (payload.apply && (updates.length > 0 || payload.backfill)) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const updateModel = db.prepare("UPDATE models SET price_per_image_micro_cny = ? WHERE id = ?");
        for (const u of updates) {
          updatedModels += Number(updateModel.run(u.afterMicro, u.id).changes);
        }

        if (payload.backfill) {
          const allModels = db.prepare(
            "SELECT model_id AS modelId, price_per_image_micro_cny AS pricePerImageMicroCny FROM models WHERE kind = 'image'"
          ).all();
          const priceMap = new Map(allModels.map((m) => [m.modelId, m.pricePerImageMicroCny]));
          const unpriced = db.prepare(
            "SELECT id, model_id AS modelId, image_count AS imageCount FROM usage WHERE kind = 'image' AND status = 'success' AND cost_micro_cny IS NULL AND (trace_id IS NULL OR attempt_no > 0)"
          ).all();
          const updateUsage = db.prepare(
            "UPDATE usage SET cost_micro_cny = ?, unit_price_snapshot = ? WHERE id = ? AND cost_micro_cny IS NULL"
          );
          for (const row of unpriced) {
            const unitMicro = priceMap.get(row.modelId);
            if (typeof unitMicro !== "number" || !Number.isFinite(unitMicro) || unitMicro < 0) continue;
            const images = typeof row.imageCount === "number" && row.imageCount > 0 ? row.imageCount : 0;
            if (images <= 0) continue;
            const costMicro = Math.round(images * unitMicro);
            const snapshot = JSON.stringify({
              mode: "per_image",
              pricePerImageMicroCny: unitMicro,
              source: "backfill",
              pricingVersion: payload.pricingVersion,
            });
            const changed = Number(updateUsage.run(costMicro, snapshot, row.id).changes);
            backfilledRows += changed;
            if (changed > 0) backfilledMicroCny += costMicro;
          }
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    }

    const remainingUnpriced = db.prepare(
      "SELECT COUNT(*) AS cnt FROM usage WHERE kind = 'image' AND status = 'success' AND cost_micro_cny IS NULL AND (trace_id IS NULL OR attempt_no > 0)"
    ).get().cnt;

    results.push({
      name: target.name,
      dbPath: target.dbPath,
      modelCount: models.length,
      updates,
      unmatched,
      updatedModels,
      backfilledRows,
      backfilledYuan: Number((backfilledMicroCny / MICRO_PER_YUAN).toFixed(6)),
      remainingUnpriced,
    });
  } finally {
    db.close();
  }
}

console.log(JSON.stringify(results, null, 2));
`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fetched = await fetchCentosPrices(args.group, args.markup);
  const targetNames = args.target === "both" ? ["shiguang", "kada"] : [args.target];
  const byHost = new Map();
  for (const name of targetNames) {
    const rawHost = args.host || (name === "shiguang" ? SHIGUANG_HOST : KADA_HOST);
    const sshHost = resolveNamedHost(rawHost);
    if (!byHost.has(sshHost)) byHost.set(sshHost, []);
    byHost.get(sshHost).push({ name, dbPath: DB_PATHS[name] });
  }

  console.error(
    `[sync-centos-prices] group="${fetched.group}" ratio=${fetched.groupRatio} currency=${fetched.currency} markup=${fetched.markup} version=${fetched.pricingVersion} upstreamModels=${Object.keys(fetched.entries).length} mode=${args.apply ? "APPLY" : "DRY-RUN"} backfill=${args.backfill}`,
  );

  const combined = [];
  for (const [sshHost, hostTargets] of byHost.entries()) {
    const payload = {
      apply: args.apply,
      backfill: args.backfill,
      pricingVersion: fetched.pricingVersion,
      targets: hostTargets,
      entries: fetched.entries,
    };
    const remote = spawnSync("ssh", [sshHost, "/usr/local/node24/bin/node", "-"], {
      input: buildRemoteScript(payload),
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
    if (remote.status !== 0) {
      process.stderr.write(remote.stderr || "");
      process.exit(remote.status || 1);
    }
    const parsed = JSON.parse(remote.stdout);
    for (const row of parsed) combined.push({ host: sshHost, ...row });
  }
  console.log(JSON.stringify(combined, null, 2));
}

main().catch((err) => {
  console.error("[sync-centos-prices] ERROR:", err.message);
  process.exit(1);
});

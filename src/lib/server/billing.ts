import {
  BILLING_OWNER_LABELS,
  SERVICE_CATEGORY_LABELS,
  USAGE_DELIVERY_MODE_LABELS,
  type BillingBucketSummary,
  type BillingFilterParams,
  type BillingModelSummary,
  type BillingOwner,
  type BillingSummary,
  type ServiceCategory,
  type UsageDeliveryMode,
} from "@/types/billing";
import { PRICES } from "./ai-usage";
import { db, transaction } from "./database";
import { computeModelUsageCost } from "./models";

const MICRO_PER_YUAN = 1_000_000;

const CATEGORY_EXPR = `COALESCE(
  service_category,
  CASE
    WHEN feature IN ('shiguang-read', 'shiguang-check', 'shiguang-wall-scenes') THEN 'jev'
    WHEN feature IS NOT NULL THEN 'multimodal'
    WHEN kind = 'image' THEN 'image'
    ELSE 'agent'
  END
)`;

const OWNER_EXPR = `COALESCE(billing_owner, 'provider')`;

const STATUS_LABELS: Readonly<Record<string, string>> = {
  pending: "待确认",
  success: "成功",
  failed: "失败",
};

const CSV_TIME_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour12: false,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function buildWhere(filters: BillingFilterParams): { where: string; params: (string | number)[] } {
  const clauses = [
    "(trace_id IS NULL OR attempt_no > 0)",
    "started_at >= ?",
    "started_at < ?",
  ];
  const params: (string | number)[] = [filters.from, filters.until];
  if (filters.userId) {
    clauses.push("user_id = ?");
    params.push(filters.userId);
  }
  if (filters.billingOwner === "provider" || filters.billingOwner === "customer") {
    clauses.push(`${OWNER_EXPR} = ?`);
    params.push(filters.billingOwner);
  }
  if (
    filters.serviceCategory === "image"
    || filters.serviceCategory === "jev"
    || filters.serviceCategory === "multimodal"
    || filters.serviceCategory === "agent"
  ) {
    clauses.push(`${CATEGORY_EXPR} = ?`);
    params.push(filters.serviceCategory);
  }
  return { where: `WHERE ${clauses.join(" AND ")}`, params };
}

interface RawBucketRow {
  key: string;
  label: string;
  calls: number;
  succeeded: number;
  failed: number;
  images: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costMicroCny: number;
  unpricedCount: number;
}

export function readBillingSummary(filters: BillingFilterParams): BillingSummary {
  const { where, params } = buildWhere(filters);
  const connection = db();

  const rawTotals = connection.prepare(`
    SELECT
      COALESCE(SUM(cost_micro_cny), 0) AS totalCostMicroCny,
      COALESCE(SUM(CASE WHEN ${OWNER_EXPR} = 'provider' THEN cost_micro_cny ELSE 0 END), 0) AS providerCostMicroCny,
      COALESCE(SUM(CASE WHEN ${OWNER_EXPR} = 'customer' THEN cost_micro_cny ELSE 0 END), 0) AS customerCostMicroCny,
      COUNT(CASE WHEN status = 'success' AND cost_micro_cny IS NULL THEN 1 END) AS unpricedCount,
      COALESCE(SUM(image_count), 0) AS imageCount,
      COUNT(CASE WHEN ${CATEGORY_EXPR} = 'image' THEN 1 END) AS imageCalls,
      COUNT(CASE WHEN ${CATEGORY_EXPR} = 'image' AND status = 'failed' THEN 1 END) AS imageFailed,
      COUNT(CASE WHEN ${CATEGORY_EXPR} != 'image' THEN 1 END) AS aiCalls,
      COUNT(CASE WHEN ${CATEGORY_EXPR} != 'image' AND status = 'failed' THEN 1 END) AS aiFailed,
      COALESCE(SUM(total_tokens), 0) AS totalTokens
    FROM usage ${where}
  `).get(...params) as unknown as BillingSummary["totals"];
  const totals: BillingSummary["totals"] = { ...rawTotals };

  const bucketSelect = `
    COUNT(*) AS calls,
    COUNT(CASE WHEN status = 'success' THEN 1 END) AS succeeded,
    COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
    COALESCE(SUM(image_count), 0) AS images,
    COALESCE(SUM(input_tokens), 0) AS inputTokens,
    COALESCE(SUM(output_tokens), 0) AS outputTokens,
    COALESCE(SUM(total_tokens), 0) AS totalTokens,
    COALESCE(SUM(cost_micro_cny), 0) AS costMicroCny,
    COUNT(CASE WHEN status = 'success' AND cost_micro_cny IS NULL THEN 1 END) AS unpricedCount
  `;

  const byCategoryRows = connection.prepare(`
    SELECT ${CATEGORY_EXPR} AS key, ${CATEGORY_EXPR} AS label, ${bucketSelect}
    FROM usage ${where}
    GROUP BY ${CATEGORY_EXPR}
    ORDER BY costMicroCny DESC, calls DESC
  `).all(...params) as unknown as RawBucketRow[];

  const byCategory: BillingBucketSummary[] = byCategoryRows.map((row) => ({
    ...row,
    label: SERVICE_CATEGORY_LABELS[row.key as ServiceCategory] ?? row.key,
  }));

  const byAccount: BillingBucketSummary[] = (connection.prepare(`
    SELECT user_id AS key, MAX(username) AS label, ${bucketSelect}
    FROM usage ${where}
    GROUP BY user_id
    ORDER BY costMicroCny DESC, calls DESC
  `).all(...params) as unknown as RawBucketRow[]).map((row) => ({ ...row }));

  const byModel: BillingModelSummary[] = (connection.prepare(`
    SELECT
      model_id AS modelId,
      MAX(model_name) AS modelName,
      ${CATEGORY_EXPR} AS serviceCategory,
      ${OWNER_EXPR} AS billingOwner,
      ${bucketSelect}
    FROM usage ${where}
    GROUP BY model_id, ${CATEGORY_EXPR}, ${OWNER_EXPR}
    ORDER BY costMicroCny DESC, calls DESC
  `).all(...params) as unknown as BillingModelSummary[]).map((row) => ({ ...row }));

  return { totals, byCategory, byAccount, byModel };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const safe = /^[=+\-@\t\r]/.test(value.trimStart()) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function formatCnyTime(epochMs: number): string {
  const parts = CSV_TIME_FORMAT.formatToParts(new Date(epochMs));
  const map = new Map(parts.map((part) => [part.type, part.value]));
  return `${map.get("year")}-${map.get("month")}-${map.get("day")} ${map.get("hour")}:${map.get("minute")}:${map.get("second")}`;
}

interface ExportUsageRow {
  startedAt: number;
  username: string;
  serviceCategory: ServiceCategory;
  billingOwner: BillingOwner;
  deliveryMode: UsageDeliveryMode | null;
  feature: string | null;
  modelName: string;
  modelId: string;
  status: string;
  imageCount: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  costMicroCny: number | null;
  upstreamRequestId: string | null;
  traceId: string | null;
}

export function exportBillingCsv(filters: BillingFilterParams): string {
  const { where, params } = buildWhere(filters);
  const rows = db().prepare(`
    SELECT
      started_at AS startedAt,
      username,
      ${CATEGORY_EXPR} AS serviceCategory,
      ${OWNER_EXPR} AS billingOwner,
      delivery_mode AS deliveryMode,
      feature,
      model_name AS modelName,
      model_id AS modelId,
      status,
      image_count AS imageCount,
      input_tokens AS inputTokens,
      output_tokens AS outputTokens,
      total_tokens AS totalTokens,
      cost_micro_cny AS costMicroCny,
      upstream_request_id AS upstreamRequestId,
      trace_id AS traceId
    FROM usage ${where}
    ORDER BY started_at DESC, id DESC
  `).all(...params) as unknown as ExportUsageRow[];

  const header = [
    "时间(UTC+8)",
    "账号",
    "类别",
    "计费归属",
    "调用方式",
    "模型名称",
    "模型ID",
    "状态",
    "出图张数",
    "输入Token",
    "输出Token",
    "总Token",
    "费用(元)",
    "上游请求ID",
    "排障编号",
  ];
  const lines = [header.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    const modeKey = row.deliveryMode ?? (row.feature ? "server" : null);
    const modeLabel = modeKey ? USAGE_DELIVERY_MODE_LABELS[modeKey] ?? modeKey : "";
    const costYuan = row.costMicroCny === null ? "" : (row.costMicroCny / MICRO_PER_YUAN).toFixed(6);
    lines.push(
      [
        formatCnyTime(row.startedAt),
        row.username,
        SERVICE_CATEGORY_LABELS[row.serviceCategory] ?? row.serviceCategory,
        BILLING_OWNER_LABELS[row.billingOwner] ?? row.billingOwner,
        modeLabel,
        row.modelName,
        row.modelId,
        STATUS_LABELS[row.status] ?? row.status,
        row.imageCount,
        row.inputTokens,
        row.outputTokens,
        row.totalTokens,
        costYuan,
        row.upstreamRequestId,
        row.traceId,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

function hasFiniteNonNeg(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function backfillUnpricedUsage(): { updated: number } {
  return transaction((connection) => {
    const modelRows = connection.prepare(`
      SELECT kind, model_id AS modelId,
        price_per_image_micro_cny AS pricePerImageMicroCny,
        price_input_per_m_micro_cny AS priceInputPerMMicroCny,
        price_output_per_m_micro_cny AS priceOutputPerMMicroCny
      FROM models
    `).all() as unknown as {
      kind: string;
      modelId: string;
      pricePerImageMicroCny: number | null;
      priceInputPerMMicroCny: number | null;
      priceOutputPerMMicroCny: number | null;
    }[];
    const modelMap = new Map(modelRows.map((m) => [`${m.kind}:${m.modelId}`, m]));

    const serviceRows = connection.prepare(`
      SELECT service_key AS serviceKey,
        price_input_per_m_micro_cny AS priceInputPerMMicroCny,
        price_output_per_m_micro_cny AS priceOutputPerMMicroCny,
        price_per_call_micro_cny AS pricePerCallMicroCny
      FROM service_configs
    `).all() as unknown as {
      serviceKey: string;
      priceInputPerMMicroCny: number | null;
      priceOutputPerMMicroCny: number | null;
      pricePerCallMicroCny: number | null;
    }[];
    const serviceMap = new Map(serviceRows.map((s) => [s.serviceKey, s]));

    const rows = connection.prepare(`
      SELECT id, kind, model_id AS modelId, feature,
        ${CATEGORY_EXPR} AS serviceCategory,
        image_count AS imageCount,
        input_tokens AS inputTokens,
        output_tokens AS outputTokens,
        total_tokens AS totalTokens
      FROM usage
      WHERE status = 'success' AND cost_micro_cny IS NULL AND (trace_id IS NULL OR attempt_no > 0)
    `).all() as unknown as {
      id: number;
      kind: string;
      modelId: string;
      feature: string | null;
      serviceCategory: ServiceCategory;
      imageCount: number | null;
      inputTokens: number | null;
      outputTokens: number | null;
      totalTokens: number | null;
    }[];

    const update = connection.prepare(`
      UPDATE usage SET cost_micro_cny = ?, unit_price_snapshot = ?
      WHERE id = ? AND cost_micro_cny IS NULL
    `);

    let updated = 0;
    for (const row of rows) {
      let costMicroCny: number | null = null;
      let snapshot: string | null = null;

      const tokens = hasFiniteNonNeg(row.inputTokens) && hasFiniteNonNeg(row.outputTokens)
        ? {
            input: row.inputTokens,
            output: Math.max(row.outputTokens, (hasFiniteNonNeg(row.totalTokens) ? row.totalTokens : 0) - row.inputTokens),
          }
        : null;

      if (row.serviceCategory === "jev" || row.serviceCategory === "multimodal") {
        const svc = serviceMap.get(row.serviceCategory);
        if (svc && hasFiniteNonNeg(svc.pricePerCallMicroCny)) {
          costMicroCny = Math.round(svc.pricePerCallMicroCny);
          snapshot = JSON.stringify({
            mode: "per_call",
            source: "backfill",
            serviceKey: row.serviceCategory,
            pricePerCallMicroCny: svc.pricePerCallMicroCny,
          });
        } else if (svc && tokens && (hasFiniteNonNeg(svc.priceInputPerMMicroCny) || hasFiniteNonNeg(svc.priceOutputPerMMicroCny))) {
          const pIn = hasFiniteNonNeg(svc.priceInputPerMMicroCny) ? svc.priceInputPerMMicroCny : 0;
          const pOut = hasFiniteNonNeg(svc.priceOutputPerMMicroCny) ? svc.priceOutputPerMMicroCny : 0;
          costMicroCny = Math.round((tokens.input * pIn + tokens.output * pOut) / MICRO_PER_YUAN);
          snapshot = JSON.stringify({
            mode: "per_token",
            source: "backfill",
            serviceKey: row.serviceCategory,
            priceInputPerMMicroCny: svc.priceInputPerMMicroCny ?? null,
            priceOutputPerMMicroCny: svc.priceOutputPerMMicroCny ?? null,
          });
        }
      } else {
        const model = modelMap.get(`${row.kind}:${row.modelId}`);
        if (model) {
          const computed = computeModelUsageCost(model, {
            images: row.imageCount,
            inputTokens: tokens?.input ?? row.inputTokens,
            outputTokens: tokens?.output ?? row.outputTokens,
          });
          if (computed.costMicroCny !== null && computed.snapshot) {
            costMicroCny = computed.costMicroCny;
            snapshot = JSON.stringify({ ...JSON.parse(computed.snapshot), source: "backfill" });
          }
        }
      }

      if (costMicroCny === null && tokens) {
        const fallback = PRICES[row.modelId];
        if (fallback) {
          costMicroCny = Math.round(tokens.input * fallback.input + tokens.output * fallback.output);
          snapshot = JSON.stringify({
            mode: "default_table",
            source: "backfill",
            inputYuanPerM: fallback.input,
            outputYuanPerM: fallback.output,
          });
        }
      }

      if (costMicroCny !== null) {
        updated += Number(update.run(costMicroCny, snapshot, row.id).changes);
      }
    }

    return { updated };
  });
}

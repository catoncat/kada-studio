import type { PriceUnit } from "@/lib/server/models";

const UNIT_SUFFIX: Record<PriceUnit, string> = {
  per_image: "/张",
  per_request: "/请求",
  per_call: "/次",
};

export function formatPriceMicroCny(microCny?: number | null, unit: PriceUnit | null = "per_image"): string {
  if (typeof microCny !== "number" || !Number.isFinite(microCny) || microCny < 0) return "";
  const value = microCny / 1_000_000;
  const digits = value === 0 || value >= 0.1 ? 2 : value >= 0.01 ? 3 : 4;
  return `¥${value.toFixed(digits)}${UNIT_SUFFIX[unit ?? "per_image"]}`;
}

export function formatOfficialPrice(microCny?: number | null, unit: PriceUnit | null = "per_image"): string {
  return formatPriceMicroCny(microCny, unit);
}

export function priceYuanInput(microCny?: number | null): string {
  if (typeof microCny !== "number" || !Number.isFinite(microCny) || microCny < 0) return "";
  return String(Number((microCny / 1_000_000).toFixed(6)));
}

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { BillingOwner, DeliveryMode } from "@/types/billing";

export const MAX_PRICE_YUAN = 100_000;
export const MICRO_PER_YUAN = 1_000_000;
export const MAX_PRICE_MICRO_CNY = MAX_PRICE_YUAN * MICRO_PER_YUAN;

export class ModelInputError extends Error {}

export function encryptionKey(): Buffer {
  const value = process.env.KADA_MODEL_ENCRYPTION_KEY || "";
  if (!/^[a-f\d]{64}$/i.test(value)) {
    throw new ModelInputError("服务端需要配置 KADA_MODEL_ENCRYPTION_KEY 才能使用模型接入");
  }
  return Buffer.from(value, "hex");
}

export function encryptSecret(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

export function decryptSecret(value: string): string {
  const [iv, tag, encrypted] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function text(value: unknown, label: string, max: number) {
  const result = typeof value === "string" ? value.trim() : "";
  if (!result || result.length > max) throw new ModelInputError(`请填写有效的${label}`);
  return result;
}

export function parseBaseUrl(value: unknown): string {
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

export function parseBillingOwner(value: unknown): BillingOwner {
  if (value === undefined || value === null || value === "") return "provider";
  if (value === "provider" || value === "customer") return value;
  throw new ModelInputError("请选择有效的计费归属");
}

export function resolveEffectiveDeliveryMode(
  _billingOwner: BillingOwner,
  requested?: DeliveryMode | string | null,
): DeliveryMode {
  return requested === "proxy" ? "proxy" : "direct";
}

export function parseDeliveryMode(value: unknown, billingOwner: BillingOwner = "provider"): DeliveryMode {
  if (value === undefined || value === null || value === "") {
    return resolveEffectiveDeliveryMode(billingOwner, "direct");
  }
  if (value === "proxy" || value === "direct") {
    return resolveEffectiveDeliveryMode(billingOwner, value);
  }
  throw new ModelInputError("请选择有效的调用方式");
}

export function parseYuanToMicroCny(value: unknown, label: string): number | null {
  if (value === undefined || value === null) return null;
  let num: number;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
      throw new ModelInputError(`请填写有效的${label}（0–${MAX_PRICE_YUAN} 元）`);
    }
    num = Number(trimmed);
  } else if (typeof value === "number") {
    num = value;
  } else {
    throw new ModelInputError(`请填写有效的${label}（0–${MAX_PRICE_YUAN} 元）`);
  }
  if (!Number.isFinite(num) || num < 0 || num > MAX_PRICE_YUAN) {
    throw new ModelInputError(`请填写有效的${label}（0–${MAX_PRICE_YUAN} 元）`);
  }
  return Math.round(num * MICRO_PER_YUAN);
}

export function parseMicroCny(value: unknown, label: string): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value > MAX_PRICE_MICRO_CNY) {
    throw new ModelInputError(`请填写有效的${label}`);
  }
  return value;
}

export function parseOptionalPriceField(
  source: Record<string, unknown>,
  yuanKey: string,
  microKey: string,
  label: string,
): { provided: boolean; value: number | null } {
  if (Object.prototype.hasOwnProperty.call(source, yuanKey) && source[yuanKey] !== undefined) {
    return { provided: true, value: parseYuanToMicroCny(source[yuanKey], label) };
  }
  if (Object.prototype.hasOwnProperty.call(source, microKey) && source[microKey] !== undefined) {
    return { provided: true, value: parseMicroCny(source[microKey], label) };
  }
  return { provided: false, value: null };
}

export function hasFiniteNonNeg(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function parseApiKey(value: unknown): string {
  const key = text(value, "API Key", 2048);
  if (!/^[\x21-\x7e]+$/.test(key)) throw new ModelInputError("API Key 不能包含空白或非 ASCII 字符");
  return key;
}

export function parseMaxConcurrency(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const num = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(num) || num < 1 || num > 100) throw new ModelInputError("并发上限请填写 1–100 的整数，留空使用全局默认");
  return num;
}

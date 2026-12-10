import { createHash, createHmac } from "node:crypto";
import type { Account } from "@/lib/server/accounts";
import { getAppBuildId } from "@/lib/server/release-notes";
import type { ShipboxClientConfig } from "@/types/shipbox";

const ASSERTION_PREFIX = "sba1";
const SERVER_AUTH_PREFIX = "sbs1";
const DEFAULT_ASSERTION_TTL_SECONDS = 24 * 60 * 60;

export interface ShipboxServerEnv {
  readonly inboxUrl: string;
  readonly appId: string;
  readonly ingestKey: string;
  readonly reporterSecret: string;
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function getShipboxServerEnv(): ShipboxServerEnv | null {
  const inboxUrl = process.env.SHIPBOX_INBOX_URL?.trim().replace(/\/+$/, "") ?? "";
  const ingestKey = process.env.SHIPBOX_INGEST_KEY?.trim() ?? "";
  const reporterSecret = process.env.SHIPBOX_REPORTER_SECRET?.trim() ?? "";
  const appId = (process.env.SHIPBOX_APP_ID?.trim() || "kada").toLowerCase();

  if (!inboxUrl || !ingestKey || !reporterSecret || !appId) {
    return null;
  }
  return { inboxUrl, appId, ingestKey, reporterSecret };
}

/**
 * Signs a Tier-2 Shipbox reporter identity assertion (`sba1.<payload>.<sig>`).
 * Uses immutable `account.id` as `sub` so soft-deleted username reuse never merges history.
 */
export function signReporterAssertion(
  secret: string,
  input: {
    readonly appId: string;
    readonly sub: string;
    readonly name?: string;
    readonly viewScope?: "all";
    readonly ttlSeconds?: number;
  },
  nowMs = Date.now(),
): { token: string; exp: number } {
  const ttl = Math.max(60, Math.min(7 * 86400, Math.trunc(input.ttlSeconds ?? DEFAULT_ASSERTION_TTL_SECONDS)));
  const exp = Math.floor(nowMs / 1000) + ttl;
  const payload = {
    appId: input.appId.toLowerCase(),
    sub: input.sub.trim().slice(0, 128),
    ...(input.name?.trim() ? { name: input.name.trim().slice(0, 80) } : {}),
    ...(input.viewScope === "all" ? { viewScope: "all" } : {}),
    exp,
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const signingInput = `${ASSERTION_PREFIX}.${payloadB64}`;
  const sig = toBase64Url(createHmac("sha256", secret).update(signingInput, "utf8").digest());
  return {
    token: `${signingInput}.${sig}`,
    exp,
  };
}

/**
 * Signs a body-bound server error header (`sbs1.<unixSec>.<sig>`) matching
 * `@shipbox/core`'s `verifyServerErrorAuth`.
 */
export function signServerErrorAuth(
  secret: string,
  appId: string,
  rawBody: Uint8Array | string,
  nowMs = Date.now(),
): string {
  const unixSec = Math.floor(nowMs / 1000);
  const bodyHash = createHash("sha256").update(rawBody).digest("hex");
  const signingInput = `${SERVER_AUTH_PREFIX}.${appId.toLowerCase()}.${unixSec}.${bodyHash}`;
  const sig = toBase64Url(createHmac("sha256", secret).update(signingInput, "utf8").digest());
  return `${SERVER_AUTH_PREFIX}.${unixSec}.${sig}`;
}

export function getShipboxClientConfig(account: Account): ShipboxClientConfig | null {
  const env = getShipboxServerEnv();
  if (!env) return null;

  const { token, exp } = signReporterAssertion(env.reporterSecret, {
    appId: env.appId,
    sub: account.id,
    name: account.username,
    viewScope: account.role === "admin" ? "all" : undefined,
  });

  return {
    inboxUrl: env.inboxUrl,
    appId: env.appId,
    ingestKey: env.ingestKey,
    reporterAssertion: token,
    assertionExp: exp,
    release: getAppBuildId(),
  };
}

import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

export interface AccessGateResult {
  required: boolean;
  verified: boolean;
}

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Extract client-supplied team access code from JSON body or `x-kada-access-code` header.
 */
export function extractProvidedAccessCode(
  req: NextRequest,
  bodyAccessCode?: unknown
): string {
  const fromBody = typeof bodyAccessCode === "string" ? bodyAccessCode : "";
  const fromHeader = req.headers.get("x-kada-access-code") || "";
  return (fromBody || fromHeader).trim();
}

/**
 * Constant-time verification against `process.env.KADA_ACCESS_CODE` via SHA-256 + timingSafeEqual.
 * When `KADA_ACCESS_CODE` is unset or blank after trimming, access gate is disabled.
 */
export function verifyServerAccessCode(providedCode: string): AccessGateResult {
  const expected = (process.env.KADA_ACCESS_CODE || "").trim();
  if (!expected) {
    return { required: false, verified: true };
  }

  const cleanProvided = providedCode.trim();
  if (!cleanProvided) {
    return { required: true, verified: false };
  }

  const verified = timingSafeEqual(
    sha256Digest(cleanProvided),
    sha256Digest(expected)
  );
  return { required: true, verified };
}

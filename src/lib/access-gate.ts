import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { ALLOWED_PER_REQUEST_IMAGE_MODEL_IDS } from "@/types/kada";

export interface AccessGateResult {
  required: boolean;
  verified: boolean;
}

export interface ServerBuiltinModelPolicy {
  enforceAllowlist: boolean;
  allowedBuiltinModelIds: string[];
  allowedBuiltinSet: Set<string>;
  serverDefaultImageModel: string;
  serverDefaultTextModel: string;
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

/**
 * Compute server-side built-in model policy for non-BYOK requests.
 */
export function getServerBuiltinModelPolicy(options: {
  hasCallerKey: boolean;
  accessGateRequired: boolean;
}): ServerBuiltinModelPolicy {
  const { hasCallerKey, accessGateRequired } = options;
  const serverDefaultImageModel = (process.env.OPENAI_IMAGE_MODEL || "").trim();
  const serverDefaultTextModel = (process.env.OPENAI_AGENT_MODEL || "").trim();

  const fromEnv = (process.env.KADA_ALLOWED_BUILTIN_MODELS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const allowedBuiltinModelIds =
    fromEnv.length > 0
      ? fromEnv
      : serverDefaultImageModel &&
          !ALLOWED_PER_REQUEST_IMAGE_MODEL_IDS.has(serverDefaultImageModel)
        ? [
            serverDefaultImageModel,
            ...Array.from(ALLOWED_PER_REQUEST_IMAGE_MODEL_IDS),
          ]
        : Array.from(ALLOWED_PER_REQUEST_IMAGE_MODEL_IDS);

  const allowedBuiltinSet = new Set(allowedBuiltinModelIds);
  const enforceAllowlist =
    !hasCallerKey && (accessGateRequired || fromEnv.length > 0);

  const effectiveDefaultImageModel =
    enforceAllowlist &&
    serverDefaultImageModel &&
    !allowedBuiltinSet.has(serverDefaultImageModel)
      ? allowedBuiltinModelIds[0] || ""
      : serverDefaultImageModel;

  return {
    enforceAllowlist,
    allowedBuiltinModelIds,
    allowedBuiltinSet,
    serverDefaultImageModel: effectiveDefaultImageModel,
    serverDefaultTextModel,
  };
}

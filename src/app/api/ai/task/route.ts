import { NextRequest } from "next/server";
import { authorizeInference, inferenceJson } from "@/lib/server/inference-http";
import { runPromptSafetyOptimizeTask } from "@/lib/server/ai-tasks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64_000;

/**
 * Unified authenticated endpoint for server-side lightweight AI tasks
 * (backed by the same Magpie/Jev gateway & key).
 * New business tasks should be allowlisted here instead of spawning ad-hoc routes.
 */
export async function POST(req: NextRequest) {
  const account = await authorizeInference(req);
  if (!account) {
    return inferenceJson({ error: "请先登录" }, 401);
  }

  let body: Record<string, unknown> | null = null;
  try {
    const contentLength = Number(req.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return inferenceJson({ available: false }, 200);
    }
    const rawText = await req.text();
    if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
      return inferenceJson({ available: false }, 200);
    }
    const parsed: unknown = JSON.parse(rawText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    return inferenceJson({ available: false }, 200);
  }

  const task = typeof body?.task === "string" ? body.task : "";
  if (task === "prompt-safety-optimize") {
    const prompt = typeof body?.prompt === "string" ? body.prompt : "";
    if (!prompt.trim()) {
      return inferenceJson({ available: false, task, rewritten: "", changed: false, reasons: [] }, 200);
    }
    const targetFamily =
      body?.targetFamily === "gemini" || body?.targetFamily === "openai"
        ? body.targetFamily
        : "other";
    const strength = body?.strength === "strict" ? "strict" : "standard";
    const mode = typeof body?.mode === "string" ? body.mode : undefined;
    const safetyBlockReason =
      typeof body?.safetyBlockReason === "string" ? body.safetyBlockReason : undefined;
    const result = await runPromptSafetyOptimizeTask({
      prompt,
      targetFamily,
      mode,
      strength,
      safetyBlockReason,
    });
    return inferenceJson(result, 200);
  }

  return inferenceJson({ available: false, error: "unsupported_task" }, 400);
}

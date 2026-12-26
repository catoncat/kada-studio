import { combineAbortSignals } from "@/lib/abort-signal";
import { sessionFetch } from "@/lib/authenticated-fetch";
import { isGeminiImageModel } from "@/lib/direct-requests";

export type PromptSafetyTargetFamily = "gemini" | "openai" | "other";

const MINOR_RISK_RE =
  /(?:\d+\s*岁|儿童|小孩|孩子|小朋友|小女孩|小男孩|女童|男童|宝宝|婴儿|幼儿|萌宝|幼童|未成年|小学生|toddler|infant|baby|\bchild(?:ren)?\b|\bkids?\b|\blittle\s+(?:girl|boy)\b|\byoung\s+(?:girl|boy)\b|\bminor\b)/i;

const BODY_COSMETIC_RISK_RE =
  /(?:裸露|露肩|露背|露腿|露肚|低胸|泳装|泳衣|比基尼|内衣|洗澡|沐浴|换衣|赤脚|光脚|皮肤毛孔|磨皮|瘦脸|缩脸|整容|垫高鼻梁|嘴唇开合|嘴型|胸部|腰部|大腿|臀部|身体部位|身材|barefoot|swimsuit|bikini|bath(?:ing|time)?|underwear|skin\s+pores?|naked|nude|revealing)/i;

const STRICT_EXPOSURE_RE =
  /(?:裸露|低胸|泳装|泳衣|比基尼|内衣|洗澡|沐浴|换衣|barefoot|swimsuit|bikini|bath(?:ing|time)?|underwear|naked|nude)/i;

const MAX_CLIENT_CACHE = 200;
const clientRewriteCache = new Map<string, Promise<{ prompt: string; changed: boolean }>>();

export function detectTargetFamily(modelId?: string): PromptSafetyTargetFamily {
  const id = (modelId || "").trim();
  if (!id || id.toLowerCase() === "auto") return "gemini";
  if (isGeminiImageModel(id)) return "gemini";
  if (/(?:^|\/)gpt-image-|dall-e/i.test(id)) return "openai";
  return "other";
}

/**
 * Lightweight pre-flight check to keep normal studio prompts at zero latency.
 * Gemini/auto triggers on either minor/age tags or body/cosmetic/exposure terms;
 * explicit OpenAI triggers on exposure/bath/minor+body combinations.
 */
export function promptNeedsSafetyOptimization(prompt: string, modelId?: string): boolean {
  const clean = prompt.trim();
  if (!clean) return false;
  const family = detectTargetFamily(modelId);
  const hasMinor = MINOR_RISK_RE.test(clean);
  const hasBodyOrCosmetic = BODY_COSMETIC_RISK_RE.test(clean);
  if (family === "gemini") {
    return hasMinor || hasBodyOrCosmetic;
  }
  return STRICT_EXPOSURE_RE.test(clean) || (hasMinor && hasBodyOrCosmetic);
}

function setBoundedCache(key: string, value: Promise<{ prompt: string; changed: boolean }>): void {
  if (clientRewriteCache.has(key)) clientRewriteCache.delete(key);
  while (clientRewriteCache.size >= MAX_CLIENT_CACHE) {
    const oldest = clientRewriteCache.keys().next().value;
    if (oldest === undefined) break;
    clientRewriteCache.delete(oldest);
  }
  clientRewriteCache.set(key, value);
}

/**
 * Calls the shared server-side AI task service to soften safety-triggering wording
 * while preserving original retouching intent. Cached per session for batch jobs and
 * strictly fail-open so upstream hiccups never block image generation.
 */
export async function optimizePromptForSafety(params: {
  prompt: string;
  modelId?: string;
  mode?: string;
  strength?: "standard" | "strict";
  safetyBlockReason?: string;
  signal?: AbortSignal;
}): Promise<{ prompt: string; changed: boolean }> {
  const original = params.prompt.trim();
  if (!original) return { prompt: params.prompt, changed: false };

  const targetFamily = detectTargetFamily(params.modelId);
  const strength = params.strength === "strict" ? "strict" : "standard";
  const cacheKey = `${targetFamily}|${strength}|${params.mode ?? ""}|${original}`;
  const cached = clientRewriteCache.get(cacheKey);
  if (cached) return cached;

  const task = (async (): Promise<{ prompt: string; changed: boolean }> => {
    const rewriteAbort = combineAbortSignals(
      [params.signal],
      strength === "strict" ? 6_500 : 5_500,
    );
    try {
      const res = await sessionFetch("/api/ai/task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: rewriteAbort.signal,
        cache: "no-store",
        body: JSON.stringify({
          task: "prompt-safety-optimize",
          prompt: original,
          targetFamily,
          mode: params.mode,
          strength,
          safetyBlockReason: params.safetyBlockReason,
        }),
      });
      if (!res.ok) return { prompt: params.prompt, changed: false };
      const data = (await res.json().catch(() => null)) as {
        available?: boolean;
        rewritten?: string;
        changed?: boolean;
      } | null;
      if (data?.available && typeof data.rewritten === "string" && data.rewritten.trim()) {
        const next = data.rewritten.trim();
        return { prompt: next, changed: Boolean(data.changed) && next !== original };
      }
      return { prompt: params.prompt, changed: false };
    } catch {
      return { prompt: params.prompt, changed: false };
    } finally {
      rewriteAbort.cleanup();
    }
  })();

  setBoundedCache(cacheKey, task);
  const result = await task;
  if (!result.changed && clientRewriteCache.get(cacheKey) === task) {
    clientRewriteCache.delete(cacheKey);
  }
  return result;
}

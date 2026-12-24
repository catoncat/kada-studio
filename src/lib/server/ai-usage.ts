import { safeCount, safeText } from "@/lib/inference-types";
import { getAccount } from "./accounts";
import { db } from "./database";

/** 服务器代用户调用的 AI 功能，「请求用量」按它汇总花费。 */
export const AI_FEATURES = {
  "shiguang-read": "认照片",
  "shiguang-pick": "看图选墙",
  "shiguang-judge": "比较小样",
  "shiguang-check": "检查人物",
  "shiguang-wall-scenes": "墙模板归类",
  "prompt-safety-optimize": "提示词改写",
} as const;
export type AiFeature = keyof typeof AI_FEATURES;

/** 网关价目表，已按 1 美元 6.67 元折算：每百万 Token 多少元。改价只影响之后的调用，已记的花费不变。 */
const PRICES: Readonly<Record<string, { readonly name: string; readonly input: number; readonly output: number }>> = {
  "google/models/gemini-3.6-flash": { name: "Gemini 3.6 Flash", input: 10.005, output: 50.025 },
  "google/models/gemini-flash-lite-latest": { name: "Gemini Flash-Lite", input: 2.001, output: 16.675 },
  "auto/deepseek-v4.1-flash": { name: "DeepSeek V4.1 Flash", input: 1.0005, output: 4.002 },
  "typesafe/jev-latest": { name: "Jev", input: 0.28, output: 0 },
};

/** 两种接口的 Token 字段名不同；思考用掉的 Token 有时只算在总数里，按输出计价。 */
export function readTokens(raw: unknown): { readonly input: number; readonly output: number } | null {
  const usage = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const input = safeCount(usage.prompt_tokens) ?? safeCount(usage.input_tokens);
  const output = safeCount(usage.completion_tokens) ?? safeCount(usage.output_tokens);
  if (input === undefined || output === undefined) return null;
  return { input, output: Math.max(output, (safeCount(usage.total_tokens) ?? 0) - input) };
}

/** 单位是百万分之一元；没有单价的模型返回 null，不拿别的价格顶替。 */
export function costMicroCny(modelId: string, tokens: ReturnType<typeof readTokens>): number | null {
  const price = PRICES[modelId];
  return price && tokens ? Math.round(tokens.input * price.input + tokens.output * price.output) : null;
}

/** 每次真正发出的调用记一行，备用模型另记。记账失败不影响出片。 */
export async function recordAiUsage(call: {
  readonly feature: AiFeature;
  readonly modelId: string;
  readonly startedAt: number;
  readonly upstreamStatus?: number;
  readonly usage?: unknown;
  /** 网关可能把调用转给别的模型却不说明；凭这个编号能在网关账本里查到实际模型和花费。 */
  readonly responseId?: unknown;
  /** 没有拿到可用结果的原因；不填就是成功。 */
  readonly error?: string;
}): Promise<void> {
  try {
    const account = await getAccount();
    if (!account) return;
    const tokens = readTokens(call.usage);
    db().prepare(`INSERT INTO usage
      (user_id, username, kind, model_id, model_name, started_at, duration_ms, status, upstream_status, upstream_request_id,
        input_tokens, output_tokens, total_tokens, error_message, feature, cost_micro_cny)
      VALUES (?, ?, 'agent', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(account.id, account.username, call.modelId, PRICES[call.modelId]?.name ?? call.modelId, call.startedAt,
        Date.now() - call.startedAt, call.error ? "failed" : "success", call.upstreamStatus ?? null,
        safeText(call.responseId, 200) || null,
        tokens?.input ?? null, tokens?.output ?? null, tokens ? tokens.input + tokens.output : null,
        safeText(call.error) || null, call.feature, costMicroCny(call.modelId, tokens));
  } catch (error) {
    console.warn(`[ai-usage] not recorded: ${error instanceof Error ? error.message : "unknown"}`);
  }
}

import { runAiJsonTask } from "@/lib/server/ai-service";

export type PromptSafetyTargetFamily = "gemini" | "openai" | "other";
export type PromptSafetyStrength = "standard" | "strict";

export interface PromptSafetyOptimizeInput {
  readonly prompt: string;
  readonly targetFamily?: PromptSafetyTargetFamily;
  readonly mode?: string;
  readonly strength?: PromptSafetyStrength;
  readonly safetyBlockReason?: string;
}

export interface PromptSafetyOptimizeResult {
  readonly available: boolean;
  readonly task: "prompt-safety-optimize";
  readonly rewritten: string;
  readonly changed: boolean;
  readonly reasons: readonly string[];
  readonly model?: string;
  readonly cached?: boolean;
  readonly latencyMs?: number;
}

const MAX_PROMPT_CHARS = 3_000;

function buildSafetyRewriteSystemPrompt(input: {
  targetFamily: PromptSafetyTargetFamily;
  mode?: string;
  strength: PromptSafetyStrength;
  safetyBlockReason?: string;
}): string {
  const targetLabel =
    input.targetFamily === "gemini"
      ? "Google Gemini / Nano Banana"
      : input.targetFamily === "openai"
        ? "OpenAI GPT Image"
        : "商业图像编辑模型";

  const lines = [
    `你是影楼商业摄影提示词合规润色器，目标模型为 ${targetLabel}。`,
    "任务：在不改变用户原始修图意图、保持原语言（中文保持中文）的前提下，将容易触发图像安全审核误判的表述替换为中性、专业的摄影光学与影调术语。",
    "规则：",
    "1. 100% 保留原始修图意图（光线方向、色温氛围、背景场景、特效元素、构图与保留原片人物的要求），严禁新增原提示词里没有的物件、服装或特效。",
    "2. 将涉及未成年人/年龄/性别童称的词（如“6岁”“小女孩”“小男孩”“女童”“男童”“宝宝”“婴儿”“小孩”“儿童”等）去标签化为中性影楼主体表述（如“画面中的人物主体”“原片主角”）。",
    "3. 将易触发审核的皮肤/身体/穿着/美颜编辑词（如“皮肤毛孔”“裸露”“露肩”“泳装”“洗澡”“磨皮”“瘦脸”“整容”“嘴唇开合”“身材”等）改写为中性摄影与光学保真术语（如“自然肤质肌理”“原有服装造型”“保留原片光学锐度与自然质感”“原位保留面部神态”）。",
    "4. 将密集否定词（如连续的“严禁/禁止/不得……”）合并转化为简洁的正向保留表述（如“原位保留人物面部轮廓、神态、发型与服饰不变”）。",
    "5. 直接输出润色后的完整提示词，不要附加解释或前后引号。",
  ];

  if (input.mode) {
    lines.push(`当前工序模式：${input.mode}。`);
  }

  if (input.strength === "strict") {
    lines.push(
      "【强去敏重试档】上一轮请求已触发安全拦截" +
        (input.safetyBlockReason ? `（${input.safetyBlockReason}）` : "") +
        "。请进一步弱化任何与人物身体、年龄、皮肤细节或局部修改相关的敏感词，把编辑焦点明确落在光线、影调、色彩与背景氛围上，人物主体仅保留简洁中性描述（“保持原片主体与服装原位不变”）。",
    );
  }

  lines.push(
    '严格只返回一个 JSON 对象：{"rewritten":"润色后的完整提示词","changed":true,"reasons":["简短中文说明"]}',
  );
  return lines.join("\n");
}

function parseSafetyRewriteResult(
  raw: unknown,
  originalPrompt: string,
): { rewritten: string; changed: boolean; reasons: string[] } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rewritten = typeof obj.rewritten === "string" ? obj.rewritten.trim() : "";
  if (!rewritten) return null;
  const maxAllowedLen = Math.max(420, Math.round(originalPrompt.length * 1.6));
  if (rewritten.length > maxAllowedLen) return null;
  const changed = Boolean(obj.changed) && rewritten !== originalPrompt;
  const reasons = Array.isArray(obj.reasons)
    ? obj.reasons
        .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        .map((item) => item.trim().slice(0, 80))
        .slice(0, 5)
    : [];
  return { rewritten, changed, reasons };
}

export async function runPromptSafetyOptimizeTask(
  input: PromptSafetyOptimizeInput,
): Promise<PromptSafetyOptimizeResult> {
  const original = input.prompt.trim().slice(0, MAX_PROMPT_CHARS);
  if (!original) {
    return {
      available: false,
      task: "prompt-safety-optimize",
      rewritten: "",
      changed: false,
      reasons: [],
    };
  }

  const targetFamily: PromptSafetyTargetFamily =
    input.targetFamily === "gemini" || input.targetFamily === "openai"
      ? input.targetFamily
      : "other";
  const strength: PromptSafetyStrength =
    input.strength === "strict" ? "strict" : "standard";
  const mode = typeof input.mode === "string" ? input.mode.trim().slice(0, 60) : undefined;
  const safetyBlockReason =
    typeof input.safetyBlockReason === "string"
      ? input.safetyBlockReason.trim().slice(0, 120)
      : undefined;

  const res = await runAiJsonTask({
    taskName: "prompt-safety-optimize",
    systemPrompt: buildSafetyRewriteSystemPrompt({
      targetFamily,
      mode,
      strength,
      safetyBlockReason,
    }),
    userPrompt: original,
    timeoutMs: strength === "strict" ? 5_500 : 4_500,
    maxTokens: Math.min(1_200, Math.max(360, original.length * 2)),
    temperature: 0.1,
    parse: (raw) => parseSafetyRewriteResult(raw, original),
  });

  if (!res.ok) {
    return {
      available: false,
      task: "prompt-safety-optimize",
      rewritten: original,
      changed: false,
      reasons: [],
      latencyMs: res.latencyMs,
    };
  }

  return {
    available: true,
    task: "prompt-safety-optimize",
    rewritten: res.data.rewritten,
    changed: res.data.changed,
    reasons: res.data.reasons,
    model: res.model,
    cached: res.cached,
    latencyMs: res.latencyMs,
  };
}

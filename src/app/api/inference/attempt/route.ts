import { NextRequest } from "next/server";
import { authorizeInference, inferenceInput, inferenceJson as json, inferenceError } from "@/lib/server/inference-http";
import { beginInferenceAttempt, InferenceSlotsFull } from "@/lib/server/inference-records";
import { gatewayFallbackBaseUrls } from "@/lib/server/gateway-mirrors";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  try {
    const account = await authorizeInference(req);
    if (!account) return json({ error: "请先登录" }, 401);
    const input = await inferenceInput(req);
    const attempt = beginInferenceAttempt(account, input.parentId, input.attemptKey, input.endpoint);
    const { model } = attempt;
    return json({ id: attempt.id, attempt: attempt.attempt, traceId: attempt.traceId, model: {
      modelId: model.modelId, baseUrl: model.baseUrl, fallbackBaseUrls: gatewayFallbackBaseUrls(model.baseUrl),
      apiKey: model.apiKey, outputSizes: model.outputSizes,
    } });
  } catch (error) {
    if (error instanceof InferenceSlotsFull) return json({ error: "等待其他任务完成", retryAfterMs: 1500 }, 429);
    return inferenceError(error, "/api/inference/attempt");
  }
}

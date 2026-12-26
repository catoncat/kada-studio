import { NextRequest } from "next/server";
import { db } from "@/lib/server/database";
import { findModel, resolveImageModel } from "@/lib/server/models";
import { RequestInputError } from "@/lib/server/http";
import { createRequestId } from "@/lib/server/shipbox-errors";
import { cleanContext } from "@/lib/inference-types";
import { authorizeInference, inferenceJson as json, inferenceInput, inferenceError } from "@/lib/server/inference-http";
import { getModelBillingMeta, saveInferenceReports } from "@/lib/server/inference-records";
import { gatewayFallbackBaseUrls } from "@/lib/server/gateway-mirrors";

export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  try {
    const account = await authorizeInference(req);
    if (!account) return json({ error: "请先登录" }, 401);
    const input = await inferenceInput(req);
    if (input.kind !== "image" && input.kind !== "agent") throw new RequestInputError("模型类型无效");
    const requestedModelId = typeof input.modelId === "string" ? input.modelId : "";
    const resolution = typeof input.resolution === "string" ? input.resolution : undefined;
    const ratio = typeof input.ratio === "string" ? input.ratio : undefined;
    const mode = typeof input.mode === "string"
      ? input.mode
      : (input.context && typeof input.context === "object" && typeof (input.context as Record<string, unknown>).mode === "string"
        ? String((input.context as Record<string, unknown>).mode)
        : undefined);
    const model = input.kind === "image"
      ? resolveImageModel(requestedModelId, { resolution, ratio, mode })
      : findModel("agent", requestedModelId);
    if (!model) return input.kind === "agent" ? json({ model: null }) : json({ error: "该模型不可用，请重新选择" }, 400);
    const billingMeta = getModelBillingMeta(model.kind, model.modelId);
    if (model.kind === "image" && billingMeta.deliveryMode === "proxy") {
      return json({ proxyRequired: true, modelId: model.modelId });
    }
    const traceId = createRequestId();
    const { lastInsertRowid } = db().prepare(`INSERT INTO usage
      (user_id, username, kind, model_id, model_name, started_at, status, trace_id, context_json, billing_owner, service_category, delivery_mode)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, 'direct')`)
      .run(
        account.id,
        account.username,
        model.kind,
        model.modelId,
        model.name,
        Date.now(),
        traceId,
        JSON.stringify(cleanContext(input.context)),
        billingMeta.billingOwner,
        model.kind === "image" ? "image" : "agent",
      );
    return json({ id: Number(lastInsertRowid), accountId: account.id, traceId, model: {
      modelId: model.modelId, baseUrl: model.baseUrl, fallbackBaseUrls: gatewayFallbackBaseUrls(model.baseUrl),
      apiKey: model.apiKey, outputSizes: model.outputSizes,
    } });
  } catch (error) { return inferenceError(error, "/api/inference"); }
}
// Accept completion reports from browser tabs opened before the deployment, too.
export async function PATCH(req: NextRequest) {
  try {
    const account = await authorizeInference(req);
    if (!account) return json({ error: "请先登录" }, 401);
    const input = await inferenceInput(req);
    saveInferenceReports(account, [{ ...input, kind: "attempt" }], true);
    return json({ success: true });
  } catch (error) { return inferenceError(error, "/api/inference"); }
}

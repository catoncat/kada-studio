import { NextRequest } from "next/server";
import { db } from "@/lib/server/database";
import { findModel, listEnabledModels, resolveImageModel } from "@/lib/server/models";
import { resolvePersonalModel } from "@/lib/server/personal-models";
import { recordImageModelFailure } from "@/lib/server/model-health";
import { RequestInputError } from "@/lib/server/http";
import { createRequestId } from "@/lib/server/shipbox-errors";
import { cleanContext } from "@/lib/inference-types";
import { isAutoImageModelId } from "@/lib/model-routing";
import { isModelPoolUnavailableError } from "@/lib/upstream-errors";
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
    const excludeModelIds = isAutoImageModelId(requestedModelId) && Array.isArray(input.excludeModelIds)
      ? input.excludeModelIds
          .filter((id): id is string => typeof id === "string")
          .map((id) => id.trim())
          .filter((id) => id.length > 0 && id.length <= 200)
          .slice(0, 8)
      : [];
    if (input.kind === "image" && input.failedModel && typeof input.failedModel === "object") {
      const failed = input.failedModel as { modelId?: unknown; upstreamStatus?: unknown; error?: unknown };
      const failedId = typeof failed.modelId === "string" ? failed.modelId.trim() : "";
      const failedStatus = typeof failed.upstreamStatus === "number" && Number.isFinite(failed.upstreamStatus)
        ? Math.round(failed.upstreamStatus)
        : undefined;
      const failedError = typeof failed.error === "string" ? failed.error.slice(0, 400) : "";
      if (failedId && isModelPoolUnavailableError(failedStatus ?? 0, failedError)) {
        const known = listEnabledModels().some(
          (m) => m.kind === "image" && m.modelId.toLowerCase() === failedId.toLowerCase(),
        );
        if (known) recordImageModelFailure(failedId, failedStatus, failedError);
      }
    }
    if (input.kind === "image" && requestedModelId.startsWith("personal:")) {
      const personal = resolvePersonalModel(account.id, requestedModelId);
      if (!personal) return json({ error: "该模型不可用，请重新选择" }, 400);
      return json({
        personal: true,
        id: 0,
        accountId: account.id,
        traceId: createRequestId(),
        model: {
          modelId: personal.modelId, baseUrl: personal.baseUrl,
          fallbackBaseUrls: gatewayFallbackBaseUrls(personal.baseUrl),
          apiKey: personal.apiKey, outputSizes: personal.outputSizes,
        },
      });
    }
    const model = input.kind === "image"
      ? resolveImageModel(requestedModelId, { resolution, ratio, mode, excludeModelIds })
      : findModel("agent", requestedModelId);
    if (!model) {
      return input.kind === "agent"
        ? json({ model: null })
        : excludeModelIds.length > 0
          ? json({ error: "暂无可用的备用生图模型", code: "NO_FALLBACK_MODEL" }, 400)
          : json({ error: "该模型不可用，请重新选择" }, 400);
    }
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

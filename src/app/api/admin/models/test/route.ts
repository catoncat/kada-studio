import { getAccount } from "@/lib/server/accounts";
import { fetchGatewayCatalog, GatewayCatalogError } from "@/lib/server/gateway-catalog";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import { ModelInputError, recordConnectionHealth, recordGatewayHealth, resolveGateway } from "@/lib/server/models";

export async function POST(request: Request) {
  const account = await getAccount();
  if (!account) return apiError("请先登录", 401);
  if (account.role !== "admin") return apiError("需要管理员权限", 403);
  const started = Date.now();
  let connectionId = "";
  let gatewayKeyId = "";
  let gatewayId = "";
  try {
    const input = await jsonObject(request);
    connectionId = typeof input.connectionId === "string" ? input.connectionId : "";
    gatewayKeyId = typeof input.gatewayKeyId === "string" ? input.gatewayKeyId : "";
    gatewayId = typeof input.gatewayId === "string" ? input.gatewayId : "";
    const targetModelId = typeof input.modelId === "string" ? input.modelId.trim() : "";
    const { baseUrl, apiKey } = resolveGateway(input);
    const models = await fetchGatewayCatalog(baseUrl, apiKey, request.signal);
    const latencyMs = Date.now() - started;
    if (targetModelId && !models.some((m) => m.id === targetModelId)) {
      const error = `连接正常，但模型目录中未找到 ${targetModelId}`;
      if (connectionId) recordConnectionHealth(connectionId, { ok: false, latencyMs, error });
      return Response.json({ ok: false, latencyMs, error }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (connectionId) recordConnectionHealth(connectionId, { ok: true, latencyMs });
    else if (gatewayKeyId || gatewayId) recordGatewayHealth({ gatewayKeyId, gatewayId }, { ok: true, latencyMs });
    return Response.json({
      ok: true, latencyMs, modelCount: models.length,
      message: targetModelId ? `连接与模型均可用（${latencyMs}ms）` : `网关连接正常，共 ${models.length} 个模型（${latencyMs}ms）`,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const latencyMs = Date.now() - started;
    const message = error instanceof RequestInputError || error instanceof ModelInputError || error instanceof GatewayCatalogError
      ? error.message
      : "连接测试失败，请检查地址、密钥与网络";
    if (connectionId) recordConnectionHealth(connectionId, { ok: false, latencyMs, error: message });
    else if (gatewayKeyId || gatewayId) recordGatewayHealth({ gatewayKeyId, gatewayId }, { ok: false, latencyMs, error: message });
    if (error instanceof RequestInputError || error instanceof ModelInputError) return apiError(message, 400);
    if (error instanceof GatewayCatalogError) {
      return Response.json({ ok: false, latencyMs, error: message }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const requestId = createRequestId();
    console.error("[admin/models/test] failed", requestId);
    reportServerError({ route: "/api/admin/models/test", method: "POST", status: 500, error, requestId, actorRole: account.role });
    return apiError("连接测试失败，请重试", 500, requestId);
  }
}

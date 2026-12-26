import { renewSession } from "@/lib/server/accounts";
import { fetchGatewayCatalog, GatewayCatalogError } from "@/lib/server/gateway-catalog";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import { ModelInputError, parseApiKey, parseBaseUrl } from "@/lib/server/models";
import { personalCredentials } from "@/lib/server/personal-models";
import { assertSafePublicGatewayUrl } from "@/lib/server/ssrf-guard";

export async function POST(request: Request) {
  const account = await renewSession();
  if (!account) return apiError("请先登录", 401);
  const started = Date.now();
  try {
    const input = await jsonObject(request);
    const savedId = typeof input.id === "string" ? input.id : "";
    const saved = savedId ? personalCredentials(account.id, savedId) : undefined;
    const baseUrl = typeof input.baseUrl === "string" && input.baseUrl.trim()
      ? parseBaseUrl(input.baseUrl)
      : saved?.baseUrl;
    const apiKey = typeof input.apiKey === "string" && input.apiKey.trim()
      ? parseApiKey(input.apiKey)
      : saved?.apiKey;
    if (!baseUrl || !apiKey) throw new ModelInputError("请填写 Base URL 和 API Key");
    await assertSafePublicGatewayUrl(baseUrl);
    const modelId = typeof input.modelId === "string" ? input.modelId.trim() : "";
    const models = await fetchGatewayCatalog(baseUrl, apiKey, request.signal);
    const latencyMs = Date.now() - started;
    if (modelId && !models.some((m) => m.id === modelId)) {
      return Response.json({ ok: false, latencyMs, error: `连接正常，但模型目录中未找到 ${modelId}` }, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    return Response.json({ ok: true, latencyMs, message: modelId ? `连接与模型均可用（${latencyMs}ms）` : `连接正常（${latencyMs}ms）` }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof RequestInputError || error instanceof ModelInputError) return apiError(error.message, 400);
    if (error instanceof GatewayCatalogError) {
      return Response.json({ ok: false, latencyMs: Date.now() - started, error: error.message }, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const requestId = createRequestId();
    console.error("[personal-models/test] failed", requestId);
    reportServerError({ route: "/api/personal-models/test", method: "POST", status: 500, error, requestId });
    return apiError("连接测试失败，请重试", 500, requestId);
  }
}

import { getAccount } from "@/lib/server/accounts";
import { fetchGatewayCatalog, GatewayCatalogError } from "@/lib/server/gateway-catalog";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { ModelInputError, resolveGateway } from "@/lib/server/models";

export async function POST(request: Request) {
  const account = await getAccount();
  if (!account) return apiError("请先登录", 401);
  if (account.role !== "admin") return apiError("需要管理员权限", 403);

  try {
    const { baseUrl, apiKey } = resolveGateway(await jsonObject(request));
    const models = await fetchGatewayCatalog(baseUrl, apiKey, request.signal);
    return Response.json({ models }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RequestInputError || error instanceof ModelInputError) return apiError(error.message, 400);
    if (error instanceof GatewayCatalogError) return apiError(error.message, 502);
    console.error("[admin/models] discovery failed");
    return apiError("无法查询模型目录，请稍后重试", 500);
  }
}

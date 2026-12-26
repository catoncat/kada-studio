import { getAccount } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { ModelInputError } from "@/lib/server/models";
import { isServiceKey, testServiceConfig } from "@/lib/server/service-configs";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

function adminError(message: string, status: number, requestId?: string) {
  const response = apiError(message, status, requestId);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function POST(request: Request) {
  const account = await getAccount();
  if (!account) return adminError("请先登录", 401);
  if (account.role !== "admin") return adminError("需要管理员权限", 403);
  try {
    const input = await jsonObject(request);
    if (!isServiceKey(input.serviceKey)) return adminError("请选择有效的服务类型", 400);
    const result = await testServiceConfig(input.serviceKey, input);
    return Response.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof RequestInputError || error instanceof ModelInputError) {
      return adminError(error.message, 400);
    }
    const requestId = createRequestId();
    console.error("[admin/services/test] failed", requestId);
    reportServerError({ route: "/api/admin/services/test", method: "POST", status: 500, error, requestId, actorRole: account.role });
    return adminError("连接测试失败，请重试", 500, requestId);
  }
}

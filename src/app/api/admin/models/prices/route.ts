import { getAccount } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import { ModelInputError, updateModelPrices } from "@/lib/server/models";

export async function PATCH(request: Request) {
  const account = await getAccount();
  if (!account) return apiError("请先登录", 401);
  if (account.role !== "admin") return apiError("需要管理员权限", 403);
  try {
    updateModelPrices(await jsonObject(request));
    return Response.json({ success: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RequestInputError || error instanceof ModelInputError) {
      return apiError(error.message, 400);
    }
    const requestId = createRequestId();
    console.error("[admin/models/prices] update failed", requestId);
    reportServerError({ route: "/api/admin/models/prices", method: "PATCH", status: 500, error, requestId, actorRole: account.role });
    return apiError("价格保存失败，请重试", 500, requestId);
  }
}

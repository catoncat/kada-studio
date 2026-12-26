import {
  AccountInputError,
  AccountRateLimitError,
  changeOwnPassword,
  getAccount,
} from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";

export async function PATCH(request: Request) {
  const account = await getAccount();
  if (!account) return apiError("请先登录", 401);
  try {
    const input = await jsonObject(request);
    await changeOwnPassword(account.id, input.currentPassword, input.newPassword);
    return Response.json(
      { success: true },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    if (error instanceof AccountRateLimitError) return apiError(error.message, 429);
    if (error instanceof RequestInputError || error instanceof AccountInputError) {
      return apiError(error.message, 400);
    }
    const requestId = createRequestId();
    console.error("[session/password] update failed", requestId);
    reportServerError({
      route: "/api/session/password",
      method: "PATCH",
      status: 500,
      error,
      requestId,
      actorRole: account.role,
    });
    return apiError("密码修改失败，请重试", 500, requestId);
  }
}

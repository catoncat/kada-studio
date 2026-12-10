import { logIn, logOut } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";

export async function POST(request: Request) {
  try {
    const { username, password } = await jsonObject(request);
    const result = await logIn(username, password);
    if (result === "limited") return apiError("尝试次数过多，请稍后再试", 429);
    if (result !== "ok") return apiError("账号或密码不正确，或账号已停用", 401);
    return Response.json({ success: true });
  } catch (error) {
    if (error instanceof RequestInputError) return apiError(error.message, 400);
    const requestId = createRequestId();
    console.error("[session] login failed", requestId);
    reportServerError({ route: "/api/session", method: "POST", status: 503, error, requestId });
    return apiError("登录服务暂时不可用", 503, requestId);
  }
}

export async function DELETE(request: Request) {
  try {
    await jsonObject(request);
    await logOut();
    return Response.json({ success: true });
  } catch (error) {
    if (error instanceof RequestInputError) return apiError(error.message, 400);
    const requestId = createRequestId();
    console.error("[session] logout failed", requestId);
    reportServerError({ route: "/api/session", method: "DELETE", status: 503, error, requestId });
    return apiError("退出失败，请重试", 503, requestId);
  }
}

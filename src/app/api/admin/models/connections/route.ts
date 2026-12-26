import { getAccount } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import {
  addModelConnection, deleteModelConnection, ModelInputError, updateModelConnection,
} from "@/lib/server/models";

async function authorize() {
  const account = await getAccount();
  if (!account) return { error: apiError("请先登录", 401) };
  if (account.role !== "admin") return { error: apiError("需要管理员权限", 403) };
  return { account };
}

async function handle(request: Request, method: "create" | "update" | "delete") {
  const auth = await authorize();
  if (auth.error) return auth.error;
  try {
    const input = await jsonObject(request);
    if (method === "create") {
      if (typeof input.modelRowId !== "string" || !input.modelRowId) return apiError("缺少模型 ID", 400);
      addModelConnection(input.modelRowId, input);
    } else if (method === "update") {
      if (typeof input.id !== "string" || !input.id) return apiError("缺少连接 ID", 400);
      updateModelConnection(input.id, input);
    } else {
      if (typeof input.id !== "string" || !input.id) return apiError("缺少连接 ID", 400);
      deleteModelConnection(input.id);
    }
    return Response.json({ success: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RequestInputError || error instanceof ModelInputError) return apiError(error.message, 400);
    const requestId = createRequestId();
    console.error("[admin/models/connections] failed", requestId);
    reportServerError({ route: "/api/admin/models/connections", method: request.method, status: 500, error, requestId, actorRole: auth.account!.role });
    return apiError("网关连接操作失败，请重试", 500, requestId);
  }
}

export async function POST(request: Request) { return handle(request, "create"); }
export async function PATCH(request: Request) { return handle(request, "update"); }
export async function DELETE(request: Request) { return handle(request, "delete"); }

import { getAccount } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import { addGatewayModels, deleteModel, ModelInputError, saveModel, setModelEnabled } from "@/lib/server/models";

async function mutate(request: Request, method: "create" | "update" | "delete") {
  const account = await getAccount();
  if (!account) return apiError("请先登录", 401);
  if (account.role !== "admin") return apiError("需要管理员权限", 403);
  try {
    const input = await jsonObject(request);
    if (method === "create") {
      const result = addGatewayModels(input);
      return Response.json({ success: true, ...result }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
    } else {
      if (typeof input.id !== "string") return apiError("缺少模型 ID", 400);
      if (method === "delete") deleteModel(input.id);
      else if (input.name === undefined) setModelEnabled(input.id, input.enabled);
      else saveModel(input, input.id);
    }
    return Response.json({ success: true }, { status: 200 });
  } catch (error) {
    if (error instanceof RequestInputError || error instanceof ModelInputError) {
      return apiError(error.message, 400);
    }
    const requestId = createRequestId();
    console.error("[admin/models] mutation failed", requestId);
    reportServerError({ route: "/api/admin/models", method: request.method, status: 500, error, requestId, actorRole: account.role });
    return apiError("模型配置变更失败，请重试", 500, requestId);
  }
}

export async function POST(request: Request) {
  return mutate(request, "create");
}

export async function PATCH(request: Request) {
  return mutate(request, "update");
}

export async function DELETE(request: Request) {
  return mutate(request, "delete");
}

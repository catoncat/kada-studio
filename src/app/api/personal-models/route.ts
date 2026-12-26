import { renewSession } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import { ModelInputError } from "@/lib/server/models";
import {
  createPersonalModel, deletePersonalModel, listPersonalModels, updatePersonalModel,
} from "@/lib/server/personal-models";

async function handle(request: Request, method: "list" | "create" | "update" | "delete") {
  const account = await renewSession();
  if (!account) return apiError("请先登录", 401);
  try {
    if (method === "list") {
      return Response.json({ models: listPersonalModels(account.id) }, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const input = await jsonObject(request);
    if (method === "create") {
      const model = createPersonalModel(account.id, input);
      return Response.json({ model }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
    }
    if (typeof input.id !== "string" || !input.id) return apiError("缺少模型 ID", 400);
    if (method === "delete") deletePersonalModel(account.id, input.id);
    else updatePersonalModel(account.id, input.id, input);
    return Response.json({ success: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RequestInputError || error instanceof ModelInputError) return apiError(error.message, 400);
    const requestId = createRequestId();
    console.error("[personal-models] failed", requestId);
    reportServerError({ route: "/api/personal-models", method: request.method, status: 500, error, requestId });
    return apiError("个人模型操作失败，请重试", 500, requestId);
  }
}

export async function GET(request: Request) { return handle(request, "list"); }
export async function POST(request: Request) { return handle(request, "create"); }
export async function PATCH(request: Request) { return handle(request, "update"); }
export async function DELETE(request: Request) { return handle(request, "delete"); }

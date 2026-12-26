import { getAccount } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import {
  addKeysToGateway, createGatewayWithKeys, deleteGateway, deleteGatewayKey,
  listGateways, updateGatewayKey, updateGatewayMeta,
} from "@/lib/server/gateways";
import { ModelInputError } from "@/lib/server/models";

async function authorize() {
  const account = await getAccount();
  if (!account) return { error: apiError("请先登录", 401) };
  if (account.role !== "admin") return { error: apiError("需要管理员权限", 403) };
  return { account };
}

export async function GET() {
  const auth = await authorize();
  if (auth.error) return auth.error;
  return Response.json({ gateways: listGateways() }, { headers: { "Cache-Control": "private, no-store" } });
}

async function mutate(request: Request, method: "POST" | "PATCH" | "DELETE") {
  const auth = await authorize();
  if (auth.error) return auth.error;
  try {
    const input = await jsonObject(request);
    if (method === "POST") {
      const result = createGatewayWithKeys(input);
      return Response.json({ success: true, ...result }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
    }
    if (method === "PATCH") {
      if (input.action === "add-keys") {
        if (typeof input.gatewayId !== "string" || !input.gatewayId) return apiError("缺少网关 ID", 400);
        const result = addKeysToGateway(input.gatewayId, input);
        return Response.json({ success: true, ...result }, { headers: { "Cache-Control": "private, no-store" } });
      }
      if (typeof input.keyId === "string" && input.keyId) {
        updateGatewayKey(input.keyId, input);
      } else if (typeof input.gatewayId === "string" && input.gatewayId) {
        updateGatewayMeta(input.gatewayId, input);
      } else {
        return apiError("缺少网关或密钥 ID", 400);
      }
      return Response.json({ success: true }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (typeof input.keyId === "string" && input.keyId) {
      deleteGatewayKey(input.keyId);
    } else if (typeof input.gatewayId === "string" && input.gatewayId) {
      deleteGateway(input.gatewayId);
    } else {
      return apiError("缺少网关或密钥 ID", 400);
    }
    return Response.json({ success: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RequestInputError || error instanceof ModelInputError) return apiError(error.message, 400);
    const requestId = createRequestId();
    console.error("[admin/gateways] failed", requestId);
    reportServerError({ route: "/api/admin/gateways", method, status: 500, error, requestId, actorRole: auth.account!.role });
    return apiError("网关操作失败，请重试", 500, requestId);
  }
}

export async function POST(request: Request) { return mutate(request, "POST"); }
export async function PATCH(request: Request) { return mutate(request, "PATCH"); }
export async function DELETE(request: Request) { return mutate(request, "DELETE"); }

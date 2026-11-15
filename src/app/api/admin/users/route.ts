import {
  AccountInputError, createAccount, deleteAccount, getAccount, updateAccount,
} from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";

async function mutate(request: Request, method: "create" | "update" | "delete") {
  const account = await getAccount();
  if (!account) return apiError("请先登录", 401);
  if (account.role !== "admin") return apiError("需要管理员权限", 403);
  try {
    const input = await jsonObject(request);
    if (method === "create") {
      await createAccount(input.username, input.password);
    } else {
      if (typeof input.id !== "string") return apiError("缺少用户 ID", 400);
      if (method === "update") await updateAccount(input.id, input);
      else deleteAccount(input.id);
    }
    return Response.json({ success: true }, { status: method === "create" ? 201 : 200 });
  } catch (error) {
    if (error instanceof RequestInputError || error instanceof AccountInputError) {
      return apiError(error.message, 400);
    }
    console.error("[admin/users] mutation failed");
    return apiError("账号变更失败，请重试", 500);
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

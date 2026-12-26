import { getAccount } from "@/lib/server/accounts";
import { backfillUnpricedUsage } from "@/lib/server/billing";
import { apiError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

function adminError(message: string, status: number, requestId?: string) {
  const response = apiError(message, status, requestId);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function POST() {
  const account = await getAccount();
  if (!account) return adminError("请先登录", 401);
  if (account.role !== "admin") return adminError("需要管理员权限", 403);
  try {
    const result = backfillUnpricedUsage();
    return Response.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const requestId = createRequestId();
    console.error("[admin/billing/backfill] failed", requestId);
    reportServerError({ route: "/api/admin/billing/backfill", method: "POST", status: 500, error, requestId, actorRole: account.role });
    return adminError("补算历史账单失败，请重试", 500, requestId);
  }
}

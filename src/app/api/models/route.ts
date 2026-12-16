import { renewSession } from "@/lib/server/accounts";
import { apiError } from "@/lib/server/http";
import { listEnabledModels } from "@/lib/server/models";

export async function GET() {
  if (!await renewSession()) return apiError("请先登录", 401);
  return Response.json({ models: listEnabledModels() }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

import { renewSession } from "@/lib/server/accounts";
import { apiError } from "@/lib/server/http";
import { listEnabledModels } from "@/lib/server/models";
import { listPersonalModelOptions } from "@/lib/server/personal-models";

export async function GET() {
  const account = await renewSession();
  if (!account) return apiError("请先登录", 401);
  return Response.json({ models: [...listEnabledModels(), ...listPersonalModelOptions(account.id)] }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

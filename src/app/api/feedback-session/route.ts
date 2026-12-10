import { NextResponse } from "next/server";
import { getAccount } from "@/lib/server/accounts";
import { apiError } from "@/lib/server/http";
import { getShipboxClientConfig } from "@/lib/server/shipbox";

export const dynamic = "force-dynamic";

export async function GET() {
  const account = await getAccount();
  if (!account) return apiError("请先登录", 401);

  const config = getShipboxClientConfig(account);
  return NextResponse.json(
    { ok: true, config },
    { headers: { "Cache-Control": "no-store" } },
  );
}

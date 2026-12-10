import { NextResponse } from "next/server";
import { getAccount } from "@/lib/server/accounts";
import { jsonObject, RequestInputError } from "@/lib/server/http";
import { reportServerErrorAsync } from "@/lib/server/shipbox-errors";

export const dynamic = "force-dynamic";

/**
 * Fallback telemetry receiver for `global-error.tsx` when the root layout
 * (and therefore `window.ShipboxFeedback`) has unmounted.
 */
export async function POST(request: Request) {
  const account = await getAccount();
  if (!account) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await jsonObject(request);
  } catch (err) {
    if (err instanceof RequestInputError) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const route = typeof body.route === "string" && body.route.trim() ? body.route.trim() : "/";
  const errorName =
    typeof body.errorName === "string" && body.errorName.trim()
      ? body.errorName.trim()
      : "GlobalRenderError";
  const message =
    typeof body.message === "string" && body.message.trim()
      ? body.message.trim()
      : "Root layout render crash";
  const stack = typeof body.stack === "string" ? body.stack : undefined;

  await reportServerErrorAsync({
    route,
    method: "CLIENT",
    kind: "render_crash",
    errorName,
    messagePrefix: "[global-error]",
    error: { name: errorName, message, stack },
    actorRole: account.role,
  });

  return NextResponse.json({ ok: true }, { status: 202 });
}

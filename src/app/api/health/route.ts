import { NextResponse } from "next/server";
import { db } from "@/lib/server/database";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    db().prepare("SELECT 1").get();
    return NextResponse.json({ ok: true, service: "kada-studio" });
  } catch {
    return NextResponse.json({ ok: false, service: "kada-studio" }, { status: 503 });
  }
}

import { NextResponse } from "next/server";
import { getAppBuildId, getLatestReleaseNoteId } from "@/lib/server/release-notes";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      buildId: getAppBuildId(),
      latestNoteId: getLatestReleaseNoteId(),
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

import { NextResponse } from "next/server";
import { isShiguangEdition, isShiguangReleaseNote } from "@/lib/edition";
import { getAppBuildId, getLatestReleaseNoteId, getPublicReleaseNotes } from "@/lib/server/release-notes";

export const dynamic = "force-dynamic";

export async function GET() {
  const latestNoteId = isShiguangEdition()
    ? (getPublicReleaseNotes().find(isShiguangReleaseNote)?.id ?? null)
    : getLatestReleaseNoteId();
  return NextResponse.json(
    {
      buildId: getAppBuildId(),
      latestNoteId,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

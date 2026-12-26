import { buildWebManifestResponse } from "@/lib/pwa-manifest";

export const dynamic = "force-dynamic";

export function GET() {
  return buildWebManifestResponse();
}

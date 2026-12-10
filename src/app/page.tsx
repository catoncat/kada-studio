import { KadaStudioApp } from "@/components/shell/KadaStudioApp";
import { requireAccount } from "@/lib/server/accounts";
import { getAppBuildId, getPublicReleaseNotes } from "@/lib/server/release-notes";
import { getShipboxClientConfig } from "@/lib/server/shipbox";

export default async function HomePage() {
  const account = await requireAccount();
  const shipboxConfig = getShipboxClientConfig(account);
  const releaseNotes = getPublicReleaseNotes();
  const initialBuildId = getAppBuildId();

  return (
    <KadaStudioApp
      key={account.id}
      account={account}
      shipboxConfig={shipboxConfig}
      releaseNotes={releaseNotes}
      initialBuildId={initialBuildId}
    />
  );
}

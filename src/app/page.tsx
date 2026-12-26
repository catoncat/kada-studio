import { KadaStudioApp } from "@/components/shell/KadaStudioApp";
import { ShiguangStandaloneApp } from "@/components/shell/ShiguangStandaloneApp";
import { isShiguangEdition } from "@/lib/edition";
import { requireAccount } from "@/lib/server/accounts";
import { getAppBuildId, getPublicReleaseNotes } from "@/lib/server/release-notes";
import { getShipboxClientConfig } from "@/lib/server/shipbox";

export default async function HomePage() {
  const account = await requireAccount();
  const shipboxConfig = getShipboxClientConfig(account);
  const allReleaseNotes = getPublicReleaseNotes();
  const initialBuildId = getAppBuildId();

  if (isShiguangEdition()) {
    const shiguangNotes = allReleaseNotes.filter(
      (note) => note.nav === "shiguang" || note.title.includes("时光对望"),
    );
    return (
      <ShiguangStandaloneApp
        key={account.id}
        account={account}
        shipboxConfig={shipboxConfig}
        releaseNotes={shiguangNotes}
        initialBuildId={initialBuildId}
      />
    );
  }

  return (
    <KadaStudioApp
      key={account.id}
      account={account}
      shipboxConfig={shipboxConfig}
      releaseNotes={allReleaseNotes}
      initialBuildId={initialBuildId}
    />
  );
}

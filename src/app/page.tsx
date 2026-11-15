import { KadaStudioApp } from "@/components/shell/KadaStudioApp";
import { requireAccount } from "@/lib/server/accounts";

export default async function HomePage() {
  const account = await requireAccount();
  return <KadaStudioApp key={account.id} account={account} />;
}

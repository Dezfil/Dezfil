import { ConnectionsLedger } from "@/components/connections/ConnectionsLedger";
import { ruleSentence } from "@/lib/auth/instance-rules";
import { requirePageScope } from "@/lib/auth/scope-page";

// Who may add a connection is read as the page is served, so the page never
// offers what the rule holds back while it finds out.
export default async function ConnectionsPage() {
  const { accountId } = await requirePageScope();
  return <ConnectionsLedger refusal={ruleSentence(accountId, "connections.create")} />;
}

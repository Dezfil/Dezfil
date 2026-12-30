import { AdminsOnly } from "@/components/users/AdminsOnly";
import { UsersScreen } from "@/components/users/UsersScreen";
import { requirePageScope } from "@/lib/auth/scope-page";
import { getAccount } from "@/lib/metadata/accounts";

// Any signed-in person can open the address. Who is an admin is decided
// here, so a member's page carries nothing of the list; the API refuses it
// to them on its own.
export default async function UsersPage() {
  const scope = await requirePageScope();
  return getAccount(scope.accountId)?.isAdmin === true ? <UsersScreen /> : <AdminsOnly />;
}

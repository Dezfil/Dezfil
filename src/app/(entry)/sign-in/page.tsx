import { EntryScreen } from "@/components/auth/EntryScreen";
import { NoTypedText } from "@/components/auth/no-typed-text";
import { StraightIn } from "@/components/auth/StraightIn";
import { externalSignIn } from "@/lib/auth/external-sign-in/config";

// The mode is the server's, read at start: drawn from the first paint, so no
// password field shows on an instance that takes none.
export const dynamic = "force-dynamic";
/** With `go=home` in the address, the sign-in service sent the person here to
 * open the instance: the page goes straight on. */
export default async function Page({ searchParams }: { searchParams: Promise<{ go?: string | string[] }> }) {
  const external = externalSignIn().enabled;
  return <>
    <NoTypedText />
    {external && (await searchParams).go === "home" ? <StraightIn /> : <EntryScreen mode={external ? "external" : "sign-in"} />}
  </>;
}

import type { Database } from "better-sqlite3";
import { metadataDb } from "@/lib/metadata/db";
import { getAccount } from "@/lib/metadata/accounts";
import { linkByHash, type LinkRecord } from "@/lib/metadata/auth-credentials";
import { isLinkSecret, secretHash } from "./link-issuance.mjs";

/**
 * The link of this secret if it works at this moment, or null. The one rule
 * for that: redeeming asks it before the password is worked on and again as
 * it writes, and the page a link opens asks it before it shows a form. It
 * only reads: the tidying of expired links stays with redeeming.
 */
export function workingLink(secret: string, db: Database, at: number): LinkRecord | null {
  const link = linkByHash(secretHash(secret), db);
  // Read for a dead link too, so that a closed account takes no other work, and no other time, than a used link.
  const account = link && getAccount(link.account_id, db);
  if (!link || !account || link.revoked_at !== null || link.consumed_at !== null || link.expires_at <= at) return null;
  return account.status === "deactivated" ? null : link;
}

/** What the page a link opens may know of it: whether somebody could redeem
 * it now, and only then whose account it opens, by the address they sign in
 * with. Whoever holds a working link can take that account over, so the
 * address tells them nothing they could not have. It reserves nothing. A text
 * that was never a secret is answered without opening the store; a store that
 * cannot be read throws, since nothing is known then. */
export function askedLink(secret: string, db?: Database, now?: number): { usable: true; email: string | null } | { usable: false } {
  if (!isLinkSecret(secret)) return { usable: false };
  const store = db ?? metadataDb();
  return store.transaction(() => {
    const link = workingLink(secret, store, now ?? Date.now());
    return link ? { usable: true as const, email: getAccount(link.account_id, store)?.email ?? null } : { usable: false as const };
  })();
}

export const signInLinkWorks = (secret: string, db?: Database, now?: number): boolean => askedLink(secret, db, now).usable;

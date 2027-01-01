import { createHash } from "node:crypto";
import type { Database } from "better-sqlite3";
import { headers } from "next/headers";
import { metadataDb } from "@/lib/metadata/db";
import { inspectSession } from "./credentials";
import { sessionSecret } from "./http";

/**
 * A name for the browser session a page is served to, for the page itself:
 * what somebody typed and did not save stays in the tab for as long as that
 * session lasts, and not for the next one, also of the same account.
 *
 * It opens nothing. It is made of the session's id and not of its secret, and
 * leads back to neither. Null where no session stands behind the request, as
 * for one that comes with a token: the page then keeps nothing in the tab.
 */
export function sessionName(request: Request, db: Database = metadataDb()): string | null {
  const context = inspectSession(sessionSecret(request), db);
  return context && createHash("sha256").update(`page:${context.credential.id}`).digest("hex").slice(0, 24);
}

export async function pageSession(): Promise<string | null> {
  return sessionName(new Request("http://page.invalid", { headers: new Headers(await headers()) }));
}

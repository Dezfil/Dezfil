import type { Database } from "better-sqlite3";
import type { AccountScope } from "@/lib/auth/scope";
import { accountSqlNames } from "@/lib/metadata/accounts";

const WORDS = /[\p{L}\p{N}_]+/gu;

/**
 * The names under which layers read, or would read, a dataset of the person
 * who draws. A drawing's table can be deleted while its layer stays and says
 * so. A new drawing under the same name would bring that layer back to life,
 * with shapes that were never in it.
 *
 * A map reads its owner's datasets by their plain names, and there every word
 * of a query counts: a name too many costs a number at the end of the new
 * one. Everybody else's it reads by their SQL name in front.
 */
export function namesRead(scope: AccountScope, db: Database): Set<string> {
  const queries = (whose: "=" | "IS NOT") => (db.prepare(`SELECT l.sql FROM layers l JOIN maps m ON m.id = l.map_id WHERE m.owner_id ${whose} ?`)
    .all(scope.accountId) as { sql: string }[]).map(({ sql }) => sql.toLowerCase());
  const names = new Set(queries("=").flatMap((sql) => sql.match(WORDS) ?? []));
  const me = accountSqlNames([scope.accountId], db).get(scope.accountId)?.toLowerCase();
  if (me) for (const sql of queries("IS NOT")) for (const [, name] of sql.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])"?${me}"?\\s*\\.\\s*"?([\\p{L}\\p{N}_]+)`, "gu"))) names.add(name);
  return names;
}

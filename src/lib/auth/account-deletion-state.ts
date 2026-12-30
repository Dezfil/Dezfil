import type { Database } from "better-sqlite3";
import { metadataDb } from "@/lib/metadata/db";
import type { DeletionJournal } from "./account-deletion-journal";

/** Who has which deletion in hand in this process, shared by every route's
 * copy of these modules: the calls that are starting one, by account, since
 * they hold it before it has an identifier, and the continuations that run. */
const key = Symbol.for("dezfil.account-deletions-in-hand");
interface InHand { starting: Set<{ account: string }>; running: Map<string, Promise<unknown>> }
const host = process as typeof process & { [key]?: InHand };
export const deletionsInHand: InHand = host[key] ??= { starting: new Set<{ account: string }>(), running: new Map<string, Promise<unknown>>() };
export const inHandKey = (id: string, db: Database): string => `${db.name}\0${id}`;

/**
 * How a deletion stands, the one answer for every read of it and for whoever
 * asks for it again: pending while a start or a continuation has it in hand,
 * its waiting for admitted reads included, and else in need of a retry. What
 * the journal last said does not decide, since a volume that takes no writes
 * keeps it at "pending" after everybody has let go.
 */
export function deletionState(journal: Pick<DeletionJournal, "id" | "accountId">, db: Database = metadataDb()): DeletionJournal["state"] {
  const account = inHandKey(journal.accountId, db);
  return deletionsInHand.running.has(inHandKey(journal.id, db)) || [...deletionsInHand.starting].some(start => start.account === account)
    ? "pending" : "needs-retry";
}

/** Holds an account's deletion for the call that starts it. The call takes it
 * before the acceptance is written, and lets go once a continuation has the
 * deletion or the start has failed. Two calls at once each hold their own. */
export function holdDeletionStart(accountId: string, db: Database): () => void {
  const start = { account: inHandKey(accountId, db) };
  deletionsInHand.starting.add(start);
  return () => { deletionsInHand.starting.delete(start); };
}

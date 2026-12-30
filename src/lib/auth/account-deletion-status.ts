import { metadataDb } from "@/lib/metadata/db";
import { requireAdmin } from "./admin";
import type { AuthContext } from "./credentials";
import { deletionJournals, readDeletionJournal, type UnreadableDeletionJournal } from "./account-deletion-journal";
import type { DeletionStatus } from "./account-deletion";
import { admittedReads } from "./account-deletion-admission";
import { deletionState } from "./account-deletion-state";

export interface ReadablePendingDeletion {
  id: string; state: "pending" | "needs-retry";
  /** The person never signed in, so an invitation is what goes. */
  invited: boolean;
  account: { id: string; name: string; email: string; isAdmin: boolean };
}
export type PendingDeletion = ReadablePendingDeletion | UnreadableDeletionJournal;

/** Cleanup reservations remain visible to admins even after profile erasure.
 * No SQL name, inventory, stage, file path or underlying failure is exposed. */
export function listAccountDeletions(context: AuthContext): PendingDeletion[] {
  requireAdmin(context, metadataDb(), Date.now());
  return deletionJournals().map(journal => journal.state === "unreadable" ? journal : ({ id: journal.id, state: deletionState(journal), invited: journal.invited,
    account: { id: journal.accountId, ...journal.identity } }));
}
export function accountDeletionStatus(context: AuthContext, id: string): DeletionStatus {
  requireAdmin(context, metadataDb(), Date.now());
  const journal = readDeletionJournal(id), state = deletionState(journal);
  // A pending deletion may be waiting on reads admitted before it.
  return { id: journal.id, state, ...(state === "pending" ? { admittedReads: admittedReads(journal.accountId) } : {}) };
}

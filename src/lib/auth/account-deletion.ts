import { withStorageRecovery } from "@/lib/system/storage-reserve";
import { randomUUID } from "node:crypto";
import type { Database } from "better-sqlite3";
import { metadataDb } from "@/lib/metadata/db";
import { captureAccountContent, eraseAccountContent } from "@/lib/metadata/account-erasure-content";
import { eraseAccountCredentials } from "@/lib/metadata/account-erasure";
import { dissolveAcceptedAccountProjects } from "@/lib/metadata/account-erasure-projects";
import { compactMetadataStore } from "@/lib/metadata/account-compaction.mjs";
import { ownedFileRecords, registerAccountFile } from "@/lib/ingest/file-ownership";
import { eraseAccountFiles } from "@/lib/ingest/account-files";
import { eraseAccountWork } from "@/lib/assistant/account-erasure-work";
import { capturePreparedCopies, eraseAccountCopies } from "@/lib/export/account-erasure-copies";
import { eraseAccountQueryState } from "@/lib/query/account-erasure-query";
import { eraseAccountDerivatives } from "./account-erasure-derivatives";
import { eraseProviderCaches } from "./account-erasure-provider-caches";
import { drainAccountWork } from "./account-deletion-admission";
import { discardPreparedJournal, journalForAccount, readDeletionJournal, recordedDeletionId, removeDeletionJournal, writeDeletionJournal, type DeletionJournal } from "./account-deletion-journal";
import { requireAdmin } from "./admin";
import type { AuthContext } from "./credentials";
import { deletionEligibility } from "./account-deletion-eligibility";
import { deletionsInHand, deletionState, holdDeletionStart, inHandKey } from "./account-deletion-state";

export interface DeletionStatus {
  id: string; state: "pending" | "needs-retry" | "completed";
  /** On a pending deletion's status: the reads admitted before it that it still waits on. */
  admittedReads?: number;
}
const key = Symbol.for("dezfil.account-deletion-copies");
const host = process as typeof process & { [key]?: { prepared: Map<string, Promise<void>> } };
const holder = host[key] ??= { prepared: new Map<string, Promise<void>>() };
const status = (journal: DeletionJournal, db: Database): DeletionStatus => ({ id: journal.id, state: deletionState(journal, db) });
export function pendingAccountDeletion(accountId: string, db: Database = metadataDb()): DeletionStatus | null {
  const journal = journalForAccount(accountId, db); return journal ? status(journal, db) : null;
}
function captureCopies(id: string, db: Database): Promise<void> {
  const key = inHandKey(id, db), existing = holder.prepared.get(key);
  if (existing) return existing;
  const settled = capturePreparedCopies(); void settled.catch(() => {}); holder.prepared.set(key, settled); return settled;
}
/** The confirmation service supplies its check here, inside the same
 * serialized transaction that records acceptance. Accepting carries nothing
 * on: `startAccountDeletion` does both. */
export function acceptAccountDeletion(context: AuthContext, accountId: string, confirm: () => void,
  db: Database = metadataDb()): DeletionStatus {
  let prepared: string | undefined, accepted = false;
  try {
    const journal = db.transaction(() => {
      const { actor, pending, account } = deletionEligibility(context, accountId, db);
      if (pending) return pending;
      if (!account) throw new Error("Deletion eligibility requires an account.");
      confirm();
      db.prepare("UPDATE accounts SET status='deleting' WHERE id=?").run(accountId);
      const journal: DeletionJournal = { version: 1, id: recordedDeletionId(accountId) ?? randomUUID(), accountId, actorId: actor.id,
        invited: account.lastSignInAt === null,
        identity: { name: account.name, email: account.email, isAdmin: !!account.isAdmin },
        content: captureAccountContent(accountId, db), files: ownedFileRecords().filter(f => f.accountId === accountId), next: 0, state: "pending" };
      prepared = journal.id; writeDeletionJournal(journal); return journal;
    }).immediate();
    accepted = true;
    if (!journal.invited) captureCopies(journal.id, db);
    return status(journal, db);
  } catch (error) {
    // One that cannot be cleared away is no deletion to anybody, and the
    // refusal is what the caller has to hear.
    if (prepared && !accepted) try { discardPreparedJournal(prepared); } catch {}
    throw error;
  }
}
async function continueDeletion(journal: DeletionJournal, db: Database): Promise<DeletionStatus> {
  const { accountId, content } = journal;
  try {
    journal.state = "pending"; await withStorageRecovery(() => writeDeletionJournal(journal));
    // Stage numbers describe the next obligation. Replaying a stage after a
    // crash is safe, including dissolution whose transaction removes its source.
    const stages: (() => void | Promise<void>)[] = [
      async () => { await eraseAccountWork(accountId, content, db); await drainAccountWork(accountId, db); },
      () => withStorageRecovery(() => eraseAccountCredentials(accountId, db)),
      () => withStorageRecovery(() => { eraseAccountContent(accountId, db); }),
      () => withStorageRecovery(() => { dissolveAcceptedAccountProjects(accountId, journal.actorId, db); }),
      async () => { if (!journal.invited) { await eraseAccountCopies(accountId, db); await captureCopies(journal.id, db); } },
      async () => {
        for (const file of journal.files) await withStorageRecovery(() => registerAccountFile(accountId, file.file, file.directory));
        await eraseAccountFiles(accountId, content.datasets, db);
      },
      () => journal.invited ? undefined : eraseAccountDerivatives(accountId, content, db),
      () => journal.invited ? undefined : eraseAccountQueryState(accountId, db),
      () => journal.invited ? undefined : eraseProviderCaches(accountId, db),
      () => withStorageRecovery(() => { db.transaction(() => {
        if (journal.invited) db.prepare("DELETE FROM accounts WHERE id=? AND status='deleting'").run(accountId);
        else db.prepare(`UPDATE accounts SET status='deleted',name=NULL,email=NULL,password_hash=NULL,is_admin=NULL,
          created_at=NULL,updated_at=NULL,last_sign_in_at=NULL,picture_version=NULL,external_identity=NULL WHERE id=? AND status='deleting'`).run(accountId);
      }).immediate(); }),
      // Compaction needs working space proportional to the store. Keep the
      // reserve for small recovery writes while it waits for space.
      () => { compactMetadataStore(db); },
    ];
    while (journal.next < stages.length) {
      // Admitted work may need storage recovery to settle. Waiting for it
      // under that same latch blocks both its settlement and pending replies.
      await stages[journal.next]();
      journal.next++;
      await withStorageRecovery(() => writeDeletionJournal(journal));
    }
    removeDeletionJournal(journal.id);
    return { id: journal.id, state: "completed" };
  } catch {
    journal.state = "needs-retry";
    // If the volume itself is unwritable, the last durable journal still
    // blocks completion, and nobody having it in hand says that it needs a retry.
    try { await withStorageRecovery(() => writeDeletionJournal(journal)); } catch {}
    return { id: journal.id, state: "needs-retry" };
  } finally { holder.prepared.delete(inHandKey(journal.id, db)); }
}
export function finishAccountDeletion(context: AuthContext, id: string, db: Database = metadataDb()): Promise<DeletionStatus> {
  requireAdmin(context, db, Date.now());
  const { running } = deletionsInHand;
  const journal = readDeletionJournal(id, db), key = inHandKey(id, db), existing = running.get(key);
  if (existing) return existing as Promise<DeletionStatus>;
  const result = continueDeletion(journal, db).finally(() => running.delete(key));
  running.set(key, result); return result;
}
/** Accepts a deletion and hands it over to its continuation. The caller has it
 * in hand from before the acceptance is written until then, or until either
 * fails, so nobody is told meanwhile that it is stuck. */
export async function startAccountDeletion(context: AuthContext, accountId: string, accept: () => DeletionStatus,
  db: Database = metadataDb()): Promise<{ id: string; work: Promise<DeletionStatus> }> {
  const release = holdDeletionStart(accountId, db);
  try {
    const { id } = await withStorageRecovery(accept);
    return { id, work: finishAccountDeletion(context, id, db) };
  } finally { release(); }
}

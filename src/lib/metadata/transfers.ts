import { notifyPicture } from "@/lib/pictures/hooks";
import { documentFacts } from "./document-facts";
import { recordDocumentChanges, requireDocumentRevision } from "./revisions";
import type { Database } from "better-sqlite3";
import { ApiError } from "@/lib/api/errors";
import { canReach, requirePermitted } from "@/lib/auth/reach";
import type { AccountScope } from "@/lib/auth/scope";
import { accountPeople, type PersonLabel } from "./accounts";
import { metadataDb } from "./db";
import { throughTransferGate } from "./ownership-transfer";
import { forgetRemovedSteps } from "./removed-steps";

/**
 * Transfer: the one change of ownership any surface permits, for a project,
 * a map or a workflow, always the owner's own act.
 *
 * Each transfer runs in one write transaction: the owner's authority, the
 * recipient's eligibility, the ownership update through the gate, a
 * project's role adjustments and the gate's closure commit together, or
 * nothing does. The recipient is named by their SQL name and must be an
 * active account. A project goes to one of its members, who leaves the member
 * list while the previous owner stays on as an editor. A map or workflow goes
 * to someone who already reaches it through the project it is filed in, so an
 * unfiled one is filed first; it keeps its SQL home, and everything that
 * hangs off it stays where it is. Datasets and connections have no transfer.
 */

export interface TransferResult {
  id: string;
  editRevision?: string;
  /** The new owner. */
  owner: PersonLabel;
}

/** `admitted` checks again, inside the transfer's transaction, what was
 * admitted of the content at `expectedRevision` before it. */
export interface TransferOptions {
  expectedRevision?: unknown;
  admitted?: () => void;
}

/** What the request names as the new owner: a SQL name. */
function recipientName(to: unknown): string {
  if (typeof to !== "string" || to.trim() === "") {
    throw new ApiError("invalid_request", '"to" must be the SQL name of the new owner.', 400);
  }
  return to.trim();
}

function result(id: string, owner: string, db: Database): TransferResult {
  return { id, owner: accountPeople([owner], db).get(owner)! };
}

/** Hand a project to one of its active members. */
export function transferProject(scope: AccountScope, id: string, to: unknown, db: Database = metadataDb()): TransferResult {
  const name = recipientName(to);
  return db.transaction(() => {
    const project = requirePermitted(scope, "project", id, "transfer", db);
    const recipient = db.prepare(`SELECT a.id FROM project_people pp JOIN accounts a ON a.id = pp.account_id
      WHERE pp.project_id = ? AND a.sql_name = ? AND a.status = 'active'`).get(project.parentId, name) as { id: string } | undefined;
    if (!recipient) throw new ApiError("invalid_request", "Transfer a project only to one of its active members.", 400);
    throughTransferGate({ kind: "project", id: project.parentId, from: project.ownerId, to: recipient.id }, db, () => {
      db.prepare("DELETE FROM project_people WHERE project_id = ? AND account_id = ?").run(project.parentId, recipient.id);
      db.prepare("UPDATE projects SET owner_id = ? WHERE id = ?").run(recipient.id, project.parentId);
      db.prepare("INSERT INTO project_people (project_id, account_id, role, added_at) VALUES (?, ?, 'editor', ?)")
        .run(project.parentId, project.ownerId, new Date().toISOString());
    });
    return result(project.parentId, recipient.id, db);
  }).immediate();
}

const FILED = {
  map: { table: "maps", noun: "map" },
  workflow: { table: "recipes", noun: "workflow" },
} as const;

/** Hand a map or workflow to another active person who already reaches it
 * through its project: that project's owner or one of its people. */
function transferFiled(kind: keyof typeof FILED, scope: AccountScope, id: string, to: unknown, db: Database, { expectedRevision, admitted }: TransferOptions): TransferResult {
  const name = recipientName(to);
  const { table, noun } = FILED[kind];
  return db.transaction(() => {
    const resource = requirePermitted(scope, kind, id, "transfer", db);
    if (resource.projectId === null) {
      throw new ApiError("invalid_request", `File the ${noun} in a project first: only someone who can already open it can receive it.`, 400);
    }
    const recipient = db.prepare(`SELECT a.id FROM accounts a
      WHERE a.sql_name = @name AND a.status = 'active' AND a.id <> @owner
        AND (a.id = (SELECT owner_id FROM projects WHERE id = @project)
          OR EXISTS (SELECT 1 FROM project_people pp WHERE pp.project_id = @project AND pp.account_id = a.id))`)
      .get({ name, owner: resource.ownerId, project: resource.projectId }) as { id: string } | undefined;
    if (!recipient) throw new ApiError("invalid_request", `Transfer a ${noun} only to another active person who can already open it.`, 400);
    requireDocumentRevision(scope, { kind, id, action: "transfer", expectedRevision }, db);
    admitted?.();
    throughTransferGate({ kind, id: resource.parentId, from: resource.ownerId, to: recipient.id }, db, () => {
      db.prepare(`UPDATE ${table} SET owner_id = ? WHERE id = ?`).run(recipient.id, resource.parentId);
      // What the previous owner took out of a workflow is not handed over.
      if (kind === "workflow") forgetRemovedSteps(resource.parentId, db);
    });
    recordDocumentChanges(scope, [{ kind, id: resource.parentId, place: true }], db);
    return { ...result(resource.parentId, recipient.id, db),
      ...(canReach(scope, kind, resource.parentId, db)
        ? { editRevision: documentFacts({ kind, id: resource.parentId }, db).editRevision } : {}) };
  }).immediate();
}

export function transferMap(scope: AccountScope, id: string, to: unknown, db: Database = metadataDb(), options: TransferOptions = {}): TransferResult {
  const transferred = transferFiled("map", scope, id, to, db, options);
  db.prepare("UPDATE map_pictures SET work_key = NULL, work_owner = NULL, work_expires_at = NULL, work_inputs = NULL WHERE map_id = ?").run(id);
  notifyPicture(id, { force: true });
  return transferred;
}

export function transferWorkflow(scope: AccountScope, id: string, to: unknown, db: Database = metadataDb(), options: TransferOptions = {}): TransferResult {
  return transferFiled("workflow", scope, id, to, db, options);
}

import type { Database } from "better-sqlite3";
import { canReach, mayFileInto, requireFilingRemoval, requireReachable, type FilingKind } from "@/lib/auth/reach";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { accountLabels, type AccountLabel } from "@/lib/metadata/accounts";
import { metadataDb } from "@/lib/metadata/db";
import { documentsReading, type DocumentRef } from "@/lib/table-readers";

/**
 * What the question before something is taken out of a project may say.
 *
 * It is asked by who may take it out, and answers what that person may see
 * today: the thing, the project's name where they are in it, and the maps and
 * workflows using a dataset that they can open. Nothing else is even looked
 * at, so it leaves no trace: no name, no number, no mark and no longer wait.
 * That people may lose something is for the question to say every time, so a
 * short list never passes for a promise.
 */

/** A map or workflow that uses the dataset. */
export interface RemovalReader {
  kind: "map" | "workflow";
  id: string;
  name: string;
  /** A map that has a public page. */
  published?: boolean;
}

export interface RemovalPreview {
  item: {
    kind: FilingKind;
    id: string;
    name: string;
    owner: AccountLabel | null;
    /** What a change of a map's or a workflow's place is sent with. */
    editRevision?: string;
    /** Whether a map has a public page, which goes on working. */
    published?: boolean;
  };
  project: {
    id: string;
    /** Null for a project the person is not in. */
    name: string | null;
  };
  /** Of a dataset alone: what uses it, as far as the person can open it. Maps
   * first, then workflows, each by name. */
  readers: RemovalReader[];
  /** Whether every query in the maps and workflows the person can open could
   * be looked at. */
  complete: boolean;
  /** Whether the person may add it to the project again. */
  canPutBack: boolean;
}

const ITEM: Record<FilingKind, string> = {
  map: "SELECT name, owner_id, edit_revision, publish_token IS NOT NULL AS published FROM maps WHERE id = ?",
  workflow: "SELECT name, owner_id, edit_revision FROM recipes WHERE id = ?",
  dataset: "SELECT name, owner_id FROM data_tables WHERE id = ?",
};
interface ItemRow { name: string; owner_id: string | null; edit_revision?: string | null; published?: number }

/** Who may take a thing out may still not read it: its owner's account can be
 * on its way out, and with it everything of theirs. It is absent then, as on
 * every other road, before anything is said of the right to take it out. */
function requireAsking(scope: AccountScope, projectId: string, kind: FilingKind, id: string, db: Database): void {
  requireReachable(scope, kind, id, db);
  requireFilingRemoval(scope, kind, id, projectId, db);
}

/** What taking the thing out of the project would do. The right to ask is
 * looked at before the queries are, and again with what may be shown: the
 * queries can take a while. */
export async function previewRemoval(
  scope: AccountScope,
  projectId: string,
  kind: FilingKind,
  id: string,
  { signal }: { signal?: AbortSignal } = {},
  db: Database = metadataDb(),
): Promise<RemovalPreview> {
  requireAsking(scope, projectId, kind, id, db);
  const found = kind === "dataset" ? await documentsReading(scope, id, { signal }, db) : { documents: [], unread: [], finished: true };
  return db.transaction((): RemovalPreview => {
    requireAsking(scope, projectId, kind, id, db);
    const open = (documents: DocumentRef[]) => documents.filter((document) => canReach(scope, document.kind, document.id, db));
    const me = requireAccountScope(scope, db), row = db.prepare(ITEM[kind]).get(id) as ItemRow;
    const project = canReach(scope, "project", projectId, db)
      ? db.prepare("SELECT name FROM projects WHERE id = ?").get(projectId) as { name: string } : null;
    return {
      item: {
        kind, id, name: row.name,
        owner: (row.owner_id && accountLabels([row.owner_id], db).get(row.owner_id)) || null,
        ...(row.edit_revision ? { editRevision: row.edit_revision } : {}),
        ...(kind === "map" ? { published: row.published === 1 } : {}),
      },
      project: { id: projectId, name: project?.name ?? null },
      readers: open(found.documents).flatMap((document) => named(document, db))
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
      complete: found.finished && open(found.unread).length === 0,
      canPutBack: row.owner_id === me && mayFileInto(scope, projectId, db),
    };
  })();
}

function named({ kind, id }: { kind: "map" | "workflow"; id: string }, db: Database): RemovalReader[] {
  const row = db.prepare(ITEM[kind]).get(id) as ItemRow | undefined;
  if (!row) return [];
  return [{ kind, id, name: row.name, ...(kind === "map" ? { published: row.published === 1 } : {}) }];
}

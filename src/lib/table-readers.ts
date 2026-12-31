import type { Database } from "better-sqlite3";
import type { DuckDBConnection } from "@duckdb/node-api";
import { ApiError } from "@/lib/api/errors";
import { resourceAbsent } from "@/lib/auth/owned-resource";
import { canReach, REACHED_PROJECTS } from "@/lib/auth/reach";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { requireOwnDataset } from "@/lib/dataset-address";
import { accountSqlNames } from "@/lib/metadata/accounts";
import { metadataDb } from "@/lib/metadata/db";
import { findOperation } from "@/lib/operations/catalog";
import { declaredReads, type StepDefinition } from "@/lib/operations/step-reads";
import { boundedEvaluation } from "@/lib/query/bounded";
import { reachableDatasets, resolveReference, type Namespace, type ReachableDataset } from "@/lib/query/bindings";
import { readOnlySql } from "@/lib/query/guard";
import { analysisPlan, mountPlanOf, setMountPlan } from "@/lib/query/mount-plan";
import { declaredOutputs } from "@/lib/query/namespace";
import { qualifiedNameParts } from "@/lib/query/qualified-name";
import { collectReferences, serializeSql } from "@/lib/query/references";

/**
 * What reads a table: every saved map layer and workflow step whose current
 * definition binds it, asked before the table is deleted.
 *
 * The dependency reads answer the forward question per document; nothing
 * answered the reverse one, so this asks the forward question of every
 * document about one table. Every candidate is analyzed, never filtered by
 * the table's name in the text: a query can build a table's name from
 * pieces, and a reader found missing would be reported as no reader.
 *
 * A reference keeps every part it was written with, and binds in a
 * namespace that holds the target alone: the document's home for plain
 * names, the target's owner for a qualified name, and, for a workflow, the
 * outputs it declares as the target's owner would run it. Reach only decides
 * whether a name binds, never which dataset it means, so that namespace
 * gives the identity every permitted evaluation of the document would. A
 * declared output is runner-specific, and only the target's owner's run of
 * it can be the target. The engine's own catalogues are never datasets.
 *
 * Templates bind in their version, never in an account's space, so they
 * read no one's table; the builder's one-step records are not workflows.
 *
 * Strict: a definition that cannot be analyzed, or a scan that outlives its
 * budget, fails the whole read. A shorter list must never pass as complete.
 * A caller who says it takes an incomplete list gets what could be read, with
 * a mark that says so: one half-typed query, anyone's, would otherwise keep
 * every owner from seeing what a delete breaks.
 *
 * Disclosure is decided after the analysis, by a second read: the caller
 * must still own the table, and each reader's document is listed only when
 * the caller can open it now. The rest are counted, and nothing about them
 * leaves the server, in an answer or in a refusal.
 */

/** How long the whole scan may take before the answer is a refusal. */
export const READERS_BUDGET_MS = 20_000;

export type TableReader =
  | {
      kind: "layer";
      map: { id: string; name: string; published: boolean };
      layer: { id: string; name: string };
    }
  | {
      kind: "step";
      workflow: { id: string; name: string };
      step: { id: string; position: number; operation: string; label: string };
    };

export interface TableReaders {
  table: { id: string; name: string; rowCount: number };
  /** The readers in maps and workflows the caller can open: maps first,
   * then workflows, each by name, then layer or step order. */
  readers: TableReader[];
  /** How many more layers and steps read the table, in maps and workflows
   * the caller cannot open. */
  unlisted: number;
  /** Only for a caller who takes an incomplete list: whether every query
   * could be read. False means the table may have readers beyond these. */
  complete?: boolean;
  /** Beside `complete`: the maps and workflows holding a query that could not
   * be read, those the caller can open. One they cannot open is never hinted
   * at: `complete` alone says that something is missing. */
  unread?: UnreadDocument[];
}

export interface UnreadDocument { kind: "map" | "workflow"; id: string; name: string }

export interface ReadersOptions {
  /** The caller's departure stops the scan. */
  signal?: AbortSignal;
  /** Answer with what could be read, marked, where the read would otherwise
   * be refused for a query that could not be. */
  allowIncomplete?: boolean;
}

/** A definition that could not be read stands in the way of a complete
 * answer: the scan is over for a caller who needs one, and goes on without it
 * for a caller who does not. */
type OnUnread = (document: DocumentRef) => void;
export interface DocumentRef { kind: "map" | "workflow"; id: string }

interface MapRow { id: string; name: string; home: string | null }
interface LayerRow { id: string; map_id: string; name: string; sql: string; ordinal: number }
interface RecipeRow { id: string; name: string; home: string | null }
interface StepRow { id: string; recipe_id: string; ordinal: number; operation: string; parameters: string; proposed_parameters: string | null }

/** One definition to analyze: where it binds and what it says. */
interface Candidate {
  document: DocumentRef;
  /** The layer or the step it is. */
  id: string;
  namespace: Namespace;
  /** A query to parse, or the dataset references a verb declares. */
  definition: { sql: string } | { references: string[][] };
}

/** The maps `d` or the workflows `d` that the account `@me` can open. */
const OPEN_TO_ME = `(d.owner_id = @me OR d.project_id IN (${REACHED_PROJECTS}))
  AND d.owner_id IN (SELECT id FROM accounts WHERE status NOT IN ('deleting', 'deleted'))`;

/** The question's world, read at once: the target, every candidate
 * definition and the namespace each binds in. `targetId` says which table is
 * asked about, and refuses who may not ask. With an `opener`, only the maps
 * and workflows that account can open: no other one is read at all. */
function capture(targetId: () => string, onUnread: OnUnread, db: Database, opener?: AccountScope) {
  return db.transaction(() => {
    const target = reachableDatasets([targetId()], db)[0];
    if (!target) throw resourceAbsent();
    const asked = opener ? [{ me: requireAccountScope(opener, db) }] : [], open = opener ? OPEN_TO_ME : "TRUE";
    const maps = db.prepare(`SELECT d.id, d.name, d.home_account_id AS home FROM maps d WHERE ${open}`).all(...asked) as MapRow[];
    const layers = db.prepare(`SELECT l.id, l.map_id, l.name, l.sql, l.ordinal FROM layers l JOIN maps d ON d.id = l.map_id
      WHERE ${open} ORDER BY l.map_id, l.ordinal`).all(...asked) as LayerRow[];
    const recipes = db.prepare(`SELECT d.id, d.name, d.home_account_id AS home FROM recipes d WHERE d.origin = 'workflow' AND ${open}`).all(...asked) as RecipeRow[];
    const steps = db.prepare(`SELECT s.id, s.recipe_id, s.ordinal, s.operation, s.parameters, s.proposed_parameters
      FROM recipe_steps s JOIN recipes d ON d.id = s.recipe_id WHERE d.origin = 'workflow' AND ${open}
      ORDER BY s.recipe_id, s.ordinal`).all(...asked) as StepRow[];
    const sqlNames = accountSqlNames([...maps.map((m) => m.home), ...recipes.map((r) => r.home)], db);
    const home = (id: string | null, document: DocumentRef) => {
      // Homes are stamped when a document is made; one without is never
      // guessed at, since a guess could name the wrong table.
      if (id === null) { onUnread(document); return null; }
      return { id, sqlName: sqlNames.get(id) ?? null };
    };

    const candidates: Candidate[] = [];
    const mapHome = new Map(maps.map((m) => [m.id, m]));
    for (const layer of layers) {
      const map = mapHome.get(layer.map_id);
      if (!map) continue;
      const document = { kind: "map" as const, id: map.id };
      const space = home(map.home, document);
      if (space) candidates.push({
        document,
        id: layer.id,
        namespace: { home: space, datasets: [target], outputs: new Map() },
        definition: { sql: layer.sql },
      });
    }
    const recipeOf = new Map(recipes.map((r) => [r.id, r]));
    const outputsOf = new Map<string, Map<string, string | null> | null>();
    for (const step of steps) {
      const recipe = recipeOf.get(step.recipe_id)!;
      const document = { kind: "workflow" as const, id: recipe.id };
      let outputs = outputsOf.get(recipe.id);
      if (outputs === undefined) outputsOf.set(recipe.id, outputs = outputsNamed(recipe.id, target.ownerId, db));
      const space = home(recipe.home, document);
      const definition = stepDefinition(step);
      if (!definition || !outputs) onUnread(document);
      if (space && definition && outputs) candidates.push({
        document,
        id: step.id,
        namespace: { home: space, datasets: [target], outputs },
        definition,
      });
    }
    return { target, candidates };
  })();
}

/** The outputs a workflow declares, or null where its stored steps do not say. */
function outputsNamed(recipeId: string, runnerId: string | null, db: Database): Map<string, string | null> | null {
  try { return declaredOutputs(recipeId, runnerId, db); }
  catch { return null; }
}

/** A step's current definition: its declared dataset parameters, or its
 * query. Null where it cannot be read. */
function stepDefinition(row: StepRow): Candidate["definition"] | null {
  try {
    const step: StepDefinition = {
      operation: row.operation,
      parameters: JSON.parse(row.parameters) as Record<string, unknown>,
      proposedParameters: row.proposed_parameters === null ? null : JSON.parse(row.proposed_parameters) as Record<string, unknown>,
    };
    const declared = declaredReads(step);
    if (declared !== null) return { references: declared.map((value) => qualifiedNameParts(value) ?? [value]) };
    const params = step.proposedParameters ?? step.parameters;
    return { sql: typeof params.sql === "string" ? params.sql : "" };
  } catch {
    return null;
  }
}

/** Every table reference a query makes, each with the parts it was written
 * with. Strict: a statement the engine cannot parse is a failure. */
async function referencesOf(conn: DuckDBConnection, sql: string): Promise<string[][]> {
  if (sql.trim() === "") return [];
  const parsed = await serializeSql(conn, sql);
  if (parsed.error || !Array.isArray(parsed.statements)) throw new Error("unparsable");
  const admitted = await serializeSql(conn, await readOnlySql(conn, sql));
  if (admitted.error || !Array.isArray(admitted.statements)) throw new Error("unparsable");
  const collected = await collectReferences(conn, admitted.statements);
  return collected.references.map((reference) => reference.parts);
}

/** The refusal for a definition that could not be analyzed. It names the
 * document only when the caller can open it; otherwise it says nothing
 * about whose it is or what it holds. */
function unresolved(document: DocumentRef, scope: AccountScope, db: Database): ApiError {
  const named = canReach(scope, document.kind, document.id, db)
    ? `the ${document.kind} "${nameOf(document, db)}"`
    : "a map or workflow";
  return new ApiError(
    "dependencies_unresolved",
    `A query in ${named} could not be analyzed, so what reads this table cannot be listed completely.`,
    422,
  );
}

function nameOf(document: DocumentRef, db: Database): string {
  const table = document.kind === "map" ? "maps" : "recipes";
  const row = db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(document.id) as { name: string } | undefined;
  return row?.name ?? "";
}

/** Which candidates bind the target, and the documents whose query could not
 * be read. Unless the caller takes an incomplete answer, the first of those
 * ends the scan. */
async function readerIds(
  scope: AccountScope,
  target: ReachableDataset,
  candidates: Candidate[],
  { signal, allowIncomplete = false }: ReadersOptions,
): Promise<{ ids: Set<string>; unread: DocumentRef[] }> {
  return boundedEvaluation(async (conn, bounds) => {
    const ids = new Set<string>();
    const unread: DocumentRef[] = [];
    // Each query is read as written in its own document, whose names the
    // caller's mounts do not hold: read them under a plan that binds none.
    const mounted = mountPlanOf(conn);
    setMountPlan(conn, analysisPlan({ home: { id: target.ownerId, sqlName: target.ownerSqlName }, datasets: [target], outputs: new Map() }));
    try {
      for (const candidate of candidates) {
        if (signal?.aborted) throw signal.reason ?? new Error("aborted");
        let references: string[][];
        if ("references" in candidate.definition) references = candidate.definition.references;
        else {
          try {
            references = await referencesOf(conn, candidate.definition.sql);
          } catch (error) {
            // Past the budget every query fails, whatever it says.
            if (bounds.interrupted()) throw error;
            unread.push(candidate.document);
            if (!allowIncomplete) break;
            continue;
          }
        }
        for (const parts of references) {
          const resolution = resolveReference(candidate.namespace, parts);
          if (resolution.status === "bound" && resolution.dataset.id === target.id) {
            ids.add(candidate.id);
            break;
          }
        }
      }
      return { ids, unread };
    } finally {
      setMountPlan(conn, mounted);
    }
  }, {
    scope,
    signal,
    again: true,
    budgetMs: READERS_BUDGET_MS,
    timeoutError: () => new ApiError(
      "dependencies_unresolved",
      "Checking what reads this table took too long, so it cannot be listed completely.",
      422,
    ),
  });
}

/** The readers, as the caller may see them now. */
function disclose(scope: AccountScope, targetId: string, ids: Set<string>, db: Database): TableReaders {
  return db.transaction(() => {
    const reached = requireOwnDataset(scope, targetId, "readers");
    const readers: { reader: TableReader; order: [number, string, number] }[] = [];
    let unlisted = 0;
    if (ids.size > 0) {
      const list = JSON.stringify([...ids]);
      const layers = db.prepare(`SELECT l.id, l.name, l.ordinal, m.id AS map_id, m.name AS map_name,
          m.publish_token IS NOT NULL AS published
        FROM layers l JOIN maps m ON m.id = l.map_id WHERE l.id IN (SELECT value FROM json_each(?))`)
        .all(list) as { id: string; name: string; ordinal: number; map_id: string; map_name: string; published: number }[];
      for (const layer of layers) {
        if (!canReach(scope, "map", layer.map_id, db)) { unlisted++; continue; }
        readers.push({
          reader: {
            kind: "layer",
            map: { id: layer.map_id, name: layer.map_name, published: layer.published === 1 },
            layer: { id: layer.id, name: layer.name },
          },
          order: [0, layer.map_name, layer.ordinal],
        });
      }
      const steps = db.prepare(`SELECT s.id, s.ordinal, s.operation, r.id AS recipe_id, r.name AS recipe_name
        FROM recipe_steps s JOIN recipes r ON r.id = s.recipe_id WHERE s.id IN (SELECT value FROM json_each(?))`)
        .all(list) as { id: string; ordinal: number; operation: string; recipe_id: string; recipe_name: string }[];
      for (const step of steps) {
        if (!canReach(scope, "workflow", step.recipe_id, db)) { unlisted++; continue; }
        readers.push({
          reader: {
            kind: "step",
            workflow: { id: step.recipe_id, name: step.recipe_name },
            step: { id: step.id, position: step.ordinal + 1, operation: step.operation, label: findOperation(step.operation).label },
          },
          order: [1, step.recipe_name, step.ordinal],
        });
      }
    }
    readers.sort((a, b) => a.order[0] - b.order[0]
      || a.order[1].localeCompare(b.order[1])
      || documentId(a.reader).localeCompare(documentId(b.reader))
      || a.order[2] - b.order[2]);
    return {
      table: { id: reached.table.id, name: reached.table.name, rowCount: reached.table.rowCount },
      readers: readers.map(({ reader }) => reader),
      unlisted,
    };
  })();
}

function documentId(reader: TableReader): string {
  return reader.kind === "layer" ? reader.map.id : reader.workflow.id;
}

/** The documents with a query that could not be read, as the caller may see
 * them now: maps first, then workflows, each once and by name. */
function discloseUnread(scope: AccountScope, unread: DocumentRef[], db: Database): UnreadDocument[] {
  const seen = new Map(unread.map((document) => [`${document.kind} ${document.id}`, document]));
  return [...seen.values()]
    .filter((document) => canReach(scope, document.kind, document.id, db))
    .map(({ kind, id }) => ({ kind, id, name: nameOf({ kind, id }, db) }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** What reads one of the caller's own tables, addressed as a delete
 * addresses it: by name or by identifier. */
export async function readTableReaders(
  scope: AccountScope,
  address: string,
  options: ReadersOptions = {},
  db: Database = metadataDb(),
): Promise<TableReaders> {
  const unread: DocumentRef[] = [];
  const onUnread: OnUnread = (document) => {
    if (!options.allowIncomplete) throw unresolved(document, scope, db);
    unread.push(document);
  };
  const { target, candidates } = capture(() => requireOwnDataset(scope, address, "readers").table.id, onUnread, db);
  const found = await readerIds(scope, target, candidates, options);
  for (const document of found.unread) onUnread(document);
  const answer = disclose(scope, target.id, found.ids, db);
  if (!options.allowIncomplete) return answer;
  return { ...answer, complete: unread.length === 0, unread: discloseUnread(scope, unread, db) };
}

/** The maps and workflows that read a table, each once, of those the acting
 * account can open. Only they are looked at, so what others keep to themselves
 * changes neither the answer nor how long it takes. Who may ask about the
 * table is the caller's to decide, and what may still be shown when the scan
 * ends: reach can change while it runs.
 *
 * Never a refusal for a query: `unread` has the documents with one that could
 * not be read, and `finished` is false where the scan outlived its budget. */
export async function documentsReading(
  scope: AccountScope,
  tableId: string,
  { signal }: { signal?: AbortSignal } = {},
  db: Database = metadataDb(),
): Promise<{ documents: DocumentRef[]; unread: DocumentRef[]; finished: boolean }> {
  const unread: DocumentRef[] = [];
  const { target, candidates } = capture(() => tableId, (document) => unread.push(document), db, scope);
  try {
    const found = await readerIds(scope, target, candidates, { signal, allowIncomplete: true });
    const documents = new Map(candidates.filter((candidate) => found.ids.has(candidate.id))
      .map(({ document }) => [`${document.kind} ${document.id}`, document]));
    return { documents: [...documents.values()], unread: [...unread, ...found.unread], finished: true };
  } catch (error) {
    if (error instanceof ApiError && error.code === "dependencies_unresolved") return { documents: [], unread, finished: false };
    throw error;
  }
}

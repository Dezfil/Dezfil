import type { Database } from "better-sqlite3";
import type { DuckDBConnection } from "@duckdb/node-api";
import { datasetReachOf, mayFileInto, reachableDatasetIds } from "@/lib/auth/reach";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { deriveTableName } from "@/lib/ingest/naming";
import { metadataDb } from "@/lib/metadata/db";
import { accountSqlNames } from "@/lib/metadata/accounts";
import { recipeStanding } from "@/lib/metadata/owned-recipes";
import { isPublicationScope, requirePublicationScope, type PublicationScope } from "@/lib/publish/publication-scope";
import type { DatasetScope } from "./access";
import { ownerlessDatasets, reachableDatasets, unavailableDataset, type Namespace, type ReachableDataset } from "./bindings";
import { contextOf, workflowEvaluation, type TemplateHome, type TemplateMount } from "./context";
import { mountPlanOf } from "./mount-plan";
import { publicationKey, rememberedPublication, resolvePublication, type PublicationReach } from "./publication-namespace";

function sqlNameOf(account: string | null, db: Database): string | null {
  if (account === null) return null;
  return accountSqlNames([account], db).get(account) ?? null;
}

type StepRow = { parameters: string; proposed_parameters: string | null; output_table_name: string | null;
  runner_output: string | null; runner_name: string | null };

/**
 * A workflow's declared outputs as one runner reads them. Every name a step
 * owns is reserved: the name its parameters declare, the name a pending
 * proposal declares, and the name its recorded output carries, each through
 * the sanitizer the registry applies. A name binds the dataset this runner's
 * latest successful run of that step produced, while it still exists; no
 * other runner's output and no same-named home dataset ever stands in.
 * A later step's claim on a name wins, as it does for workflow ordering.
 */
export function declaredOutputs(recipeId: string, runner: string | null, db: Database = metadataDb()): Map<string, string | null> {
  const steps = db.prepare(`SELECT s.parameters, s.proposed_parameters, s.output_table_name,
      o.output_table_id AS runner_output, o.output_table_name AS runner_name
    FROM recipe_steps s
    LEFT JOIN step_runner_outputs o ON o.step_id = s.id AND o.runner_id IS ?
      AND EXISTS (SELECT 1 FROM data_tables t WHERE t.id = o.output_table_id)
    WHERE s.recipe_id = ? ORDER BY s.ordinal`).all(runner, recipeId) as StepRow[];
  const declared = (json: string | null): string | null => {
    const params = json ? JSON.parse(json) as Record<string, unknown> : null;
    return params && typeof params.name === "string" && params.name !== "" ? deriveTableName(params.name, new Set()) : null;
  };
  const outputs = new Map<string, string | null>();
  for (const step of steps) {
    const produced = step.runner_name?.toLowerCase() ?? null;
    for (const name of [declared(step.parameters), declared(step.proposed_parameters), step.output_table_name, step.runner_name]) {
      if (!name) continue;
      const key = name.toLowerCase();
      outputs.set(key, key === produced ? step.runner_output : null);
    }
  }
  return outputs;
}

/**
 * The namespace an evaluation binds names in: its context's home, the
 * authority's reach and, for a workflow, the declared outputs. A signed-in
 * caller's reach comes from the reach kernel and nowhere else. A
 * publication has its owner's reach restricted to the datasets the map's
 * own SQL names (publication-namespace.ts), resolved by its evaluation's
 * registration; until that has happened it binds nothing. A person looking at
 * a map as its readers would has their own reach restricted the same way, and
 * outside an evaluation always binds nothing: what it resolves to is kept
 * nowhere.
 */
export function namespaceFor(scope: DatasetScope, db: Database = metadataDb()): Namespace {
  const full = unrestrictedNamespace(scope, db);
  const { authority, asPublished } = contextOf(scope, db);
  if (asPublished) return { ...full, datasets: [] };
  if (!isPublicationScope(authority)) return full;
  return rememberedPublication(authority.mapId, full, db)?.namespace ?? { ...full, datasets: [] };
}

/** A publication's namespace for an evaluation on this connection, its
 * restriction resolved here before anything is mounted; null for an
 * evaluation that is not restricted to what a map names. */
export async function publicationNamespace(conn: DuckDBConnection, scope: DatasetScope,
  stopped?: () => boolean, db: Database = metadataDb()): Promise<PublicationReach | null> {
  const { authority, asPublished, resource } = contextOf(scope, db);
  if (asPublished) return resolvePublication(conn, resource!.id, unrestrictedNamespace(scope, db), db, stopped, false);
  if (!isPublicationScope(authority)) return null;
  return resolvePublication(conn, authority.mapId, unrestrictedNamespace(authority, db), db, stopped);
}

/** The same without an evaluation: what the last one resolved, while the
 * map's SQL and its owner's reach are what they were then, else null. */
export function resolvedPublicationNamespace(scope: PublicationScope, db: Database = metadataDb()): Namespace | null {
  return rememberedPublication(scope.mapId, unrestrictedNamespace(scope, db), db)?.namespace ?? null;
}

/** What a publication's mounts are resolved from (its map's layers' SQL and
 * its owner's reach in the map's home): when this moves, so may the
 * identities the link evaluates, and nothing assembled before may serve. */
export function publicationRevision(scope: PublicationScope, db: Database = metadataDb()): string {
  return publicationKey(scope.mapId, unrestrictedNamespace(scope, db), db);
}

/** A template's dataset or bundled result as a reachable dataset: no owner
 * and no SQL name, so it is mounted under its plain name in the template's
 * home and is reached by no qualified name. */
function templateDataset(mount: TemplateMount, output: boolean): ReachableDataset {
  return {
    id: mount.id, name: mount.name, sourceFilename: null, format: "geoparquet", file: mount.file,
    geometryColumn: mount.geometryColumn, geometryType: mount.geometryType, crsAssumed: mount.crsAssumed,
    headerSuspect: false, rowCount: mount.rowCount, createdAt: "", source: output ? "operation" : "upload",
    sourceParams: null, importedAt: null, ownerId: null, ownerSqlName: null,
  };
}

/** A template's namespace: its version's datasets and its bundled results
 * under their output names, and nothing of any account's, the caller's own
 * included. */
function templateNamespace(home: TemplateHome): Namespace {
  return {
    home: { id: null, sqlName: null },
    datasets: [...home.datasets.map((m) => templateDataset(m, false)), ...home.outputs.map((m) => templateDataset(m, true))],
    outputs: new Map(home.outputs.map((m) => [m.name.toLowerCase(), m.id])),
  };
}

/**
 * What someone else's workflow reads of its caller's reach: the datasets its
 * owner reaches too. A run's result is filed in the workflow's project and
 * its record is read by everyone there, so a step reads nothing for the
 * person who runs it that the workflow's owner could not show there
 * themselves. Where the project takes no filing, the caller's results stay
 * their own, and a later step still reads them.
 */
function readTogether(caller: AccountScope, datasets: ReachableDataset[], outputs: ReadonlyMap<string, string | null>,
  workflow: { ownerId: string; projectId: string | null }, db: Database): ReachableDataset[] {
  const owners = datasetReachOf(workflow.ownerId, db);
  const kept = workflow.projectId && !mayFileInto(caller, workflow.projectId, db) ? new Set(outputs.values()) : new Set();
  return datasets.filter((dataset) => owners.has(dataset.id) || kept.has(dataset.id));
}

/** The home and the authority's whole reach, before a publication's
 * restriction. */
function unrestrictedNamespace(scope: DatasetScope, db: Database): Namespace {
  const context = contextOf(scope, db);
  const authority = context.authority;
  if (context.template) {
    // The caller is rechecked as every evaluation's authority is; their
    // reach adds nothing to a template's home.
    if (isPublicationScope(authority)) requirePublicationScope(authority, db);
    else requireAccountScope(authority, db);
    return templateNamespace(context.template);
  }
  let datasets, runner: string | null, outputs: Map<string, string | null>, shared = false;
  if (isPublicationScope(authority)) {
    runner = requirePublicationScope(authority, db);
    outputs = context.workflow ? declaredOutputs(context.workflow, runner, db) : new Map();
    datasets = runner === null ? ownerlessDatasets(db) : reachableDatasets(datasetReachOf(runner, db), db);
  } else {
    runner = requireAccountScope(authority, db);
    outputs = context.workflow ? declaredOutputs(context.workflow, runner, db) : new Map();
    datasets = reachableDatasets(reachableDatasetIds(authority, db), db);
    const workflow = context.workflow ? recipeStanding(context.workflow, db) : null;
    if (workflow && workflow.ownerId !== runner) {
      shared = true;
      datasets = readTogether(authority, datasets, outputs, workflow, db);
    }
  }
  return { home: { id: context.home, sqlName: sqlNameOf(context.home, db) }, datasets, outputs, ...(shared ? { shared } : {}) };
}

/** The namespace an evaluation's connection mounted, else the scope's own. */
export function bindingNamespace(conn: DuckDBConnection, scope: DatasetScope): Namespace {
  return mountPlanOf(conn)?.namespace ?? namespaceFor(scope);
}

/** Refuse a run's inputs that its workflow no longer reads for this runner,
 * though the runner still reaches them. One deleted since is no one's to
 * read any more, and keeps the rule its commit has. */
export function requireWorkflowInputs(scope: AccountScope, recipeId: string,
  inputs: readonly { id: string; name: string; written?: string }[], db: Database = metadataDb()): void {
  const namespace = namespaceFor(workflowEvaluation(scope, recipeId, db), db);
  if (!namespace.shared) return;
  const read = new Set(namespace.datasets.map((dataset) => dataset.id)), reach = reachableDatasetIds(scope, db);
  const lost = inputs.find((input) => reach.has(input.id) && !read.has(input.id));
  if (lost) throw unavailableDataset(lost.written ?? lost.name);
}

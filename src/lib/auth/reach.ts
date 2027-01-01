import { accountMaterialAvailable } from "./account-deletion-admission";
import type { Database } from "better-sqlite3";
import { ApiError } from "@/lib/api/errors";
import { kindWord } from "@/lib/kind-word";
import { accountLabels } from "@/lib/metadata/accounts";
import { metadataDb } from "@/lib/metadata/db";
import { frozenWords, ownerWords, PLAIN_REFUSAL, viewerWords } from "@/lib/refusal-words";
import { parseTemplateDocumentId } from "@/lib/templates/ids";
import { templateMapPart, templatePresent } from "@/lib/templates/resolver";
import { resourceAbsent } from "./owned-resource";
import { requireAccountScope, type AccountScope } from "./scope";

/**
 * The reach kernel: what an account can reach, how it stands to it, and
 * which actions that standing permits.
 *
 * A person reaches a map, workflow, dataset or project when they own it, or
 * when it is filed in a project they own or belong to. Layers, widgets and
 * history follow their map; steps and runs follow their workflow. Everything
 * else stays its owner's or its initiator's, as the boundaries below say.
 *
 * Two refusals, and only two: an unreachable identity is refused exactly as a
 * missing one (the absent refusal), and a reachable one whose action the
 * standing does not permit is refused with the permission refusal, one plain
 * sentence that says who could do it. It names nobody but the resource's
 * owner, whom everyone who reaches the resource already reads on it. Admin
 * rights grant nothing here.
 *
 * A template's map and its layers belong to no account and are no rows: their
 * ids have a form of their own, and none is ever looked up in the store. Every
 * signed-in account may view them, through the template's own reads in the map
 * and layer access modules; no action on them is permitted, so every write
 * road refuses one with the permission refusal (a missing one with the absent
 * refusal). The kernel's own reach answers a template's id as absent, so no
 * road that reads a resource's rows by its identity is ever handed one.
 */

/** The authorization boundaries, as data. Every kind belongs to one. */
export const AUTHORIZATION_BOUNDARIES = {
  /** Reached by their owner or through a project the account owns or belongs to. */
  projectReachable: ["map", "layer", "widget", "history", "workflow", "step", "cascade", "dataset", "project"],
  /** Their owner's alone, whatever a project grants. */
  ownerOnly: ["connection", "dataset-mutation", "dataset-refresh"],
  /** Their initiator's alone: work that outlives the request. */
  initiatorPrivate: ["job", "receipt", "render", "prepared-download", "assistant-run"],
} as const;
export type Boundary = keyof typeof AUTHORIZATION_BOUNDARIES;

/**
 * Every module under src/lib/metadata and src/lib/auth that selects rows by
 * their owner, and the boundaries it serves. A test holds this inventory to
 * the source both ways, so no owner query sits outside a boundary.
 */
export const OWNER_QUERY_MODULES: Record<string, readonly Boundary[]> = {
  "src/lib/auth/owned-resource.ts": ["projectReachable", "ownerOnly", "initiatorPrivate"],
  // Picture work reads its map owner under an active-account check.
  "src/lib/auth/scope.ts": ["projectReachable"],
  // Deactivation revokes picture work only for maps belonging to that owner.
  "src/lib/metadata/migrations.ts": ["projectReachable"],
  "src/lib/auth/reach.ts": ["projectReachable"],
  "src/lib/auth/account-deletion-work.ts": ["projectReachable"],
  "src/lib/auth/account-deletion-preview.ts": ["projectReachable", "ownerOnly"],
  // Accepted erasure selects these resource families by ownership under the
  // stored deleting-state guard. It grants no private-content read authority.
  "src/lib/metadata/account-erasure-content.ts": ["projectReachable", "ownerOnly", "initiatorPrivate"],
  "src/lib/metadata/account-erasure-projects.ts": ["projectReachable"],
  "src/lib/metadata/cascades.ts": ["projectReachable", "initiatorPrivate"],
  "src/lib/metadata/connections.ts": ["ownerOnly"],
  "src/lib/metadata/jobs.ts": ["initiatorPrivate"],
  "src/lib/metadata/lineage.ts": ["projectReachable"],
  "src/lib/metadata/map-queries.ts": ["projectReachable"],
  "src/lib/metadata/maps.ts": ["projectReachable"],
  "src/lib/metadata/owned-cascades.ts": ["projectReachable", "initiatorPrivate"],
  "src/lib/metadata/owned-jobs.ts": ["initiatorPrivate", "projectReachable"],
  "src/lib/metadata/owned-projects.ts": ["projectReachable"],
  "src/lib/metadata/owned-recipes.ts": ["projectReachable"],
  "src/lib/metadata/owned-tables.ts": ["projectReachable", "ownerOnly"],
  "src/lib/metadata/recipe-outputs.ts": ["projectReachable"],
  "src/lib/metadata/removed-steps.ts": ["projectReachable"],
  "src/lib/metadata/recipes.ts": ["projectReachable"],
  "src/lib/metadata/table-catalogue.ts": ["projectReachable"],
  "src/lib/metadata/tables.ts": ["projectReachable", "ownerOnly"],
  "src/lib/metadata/transfers.ts": ["projectReachable"],
};
/** Modules that name owners only to define the schema, never to read rows. */
export const SCHEMA_MODULES: readonly string[] = [
  "src/lib/metadata/migrations-ownership.ts",
  "src/lib/metadata/migrations-sharing.ts",
];

/** The permission refusal where nothing more can be said: a template, filing
 * into a project, somebody else's run. Every other one words itself from the
 * action's rule, below. */
export const PERMISSION_REFUSAL = PLAIN_REFUSAL;

/** Reachable, but the action is not the caller's to take. */
export function permissionRefused(sentence = PERMISSION_REFUSAL): ApiError {
  return new ApiError("forbidden", sentence, 403);
}

/** How the acting account stands to a reachable resource, strongest first. */
export type Relation = "owner" | "project-owner" | "editor" | "viewer";
export type ProjectRole = "owner" | "editor" | "viewer" | "none";
export type ReachKind = "map" | "layer" | "history" | "workflow" | "step" | "cascade" | "dataset" | "project";
type Family = "map" | "workflow" | "dataset" | "project";

const FAMILY = {
  map: "map", layer: "map", history: "map",
  workflow: "workflow", step: "workflow", cascade: "workflow",
  dataset: "dataset", project: "project",
} as const satisfies Record<ReachKind, Family>;

/** The row that carries a kind's owner and filing, from the kind's identity. */
const PARENT: Record<ReachKind, string> = {
  map: "SELECT id AS parent FROM maps WHERE id = ?",
  layer: "SELECT map_id AS parent FROM layers WHERE id = ?",
  history: "SELECT map_id AS parent FROM map_history WHERE id = ?",
  workflow: "SELECT id AS parent FROM recipes WHERE id = ?",
  step: "SELECT recipe_id AS parent FROM recipe_steps WHERE id = ?",
  cascade: "SELECT recipe_id AS parent FROM cascade_runs WHERE id = ?",
  dataset: "SELECT id AS parent FROM data_tables WHERE id = ?",
  project: "SELECT id AS parent FROM projects WHERE id = ?",
};

/** Owner, owner status and the caller's strongest relation, per family. A map
 * or workflow is filed in at most one project; a dataset in any number. */
const STANDING: Record<Family, string> = {
  map: `SELECT r.owner_id AS owner, o.status AS owner_status, r.project_id AS project,
      CASE WHEN r.owner_id = @me THEN 'owner' WHEN p.owner_id = @me THEN 'project-owner' ELSE pp.role END AS relation
    FROM maps r JOIN accounts o ON o.id = r.owner_id
    LEFT JOIN projects p ON p.id = r.project_id AND p.owner_id IN (SELECT id FROM accounts WHERE status NOT IN ('deleting', 'deleted'))
    LEFT JOIN project_people pp ON pp.project_id = p.id AND pp.account_id = @me
    WHERE r.id = @id`,
  workflow: `SELECT r.owner_id AS owner, o.status AS owner_status, r.project_id AS project,
      CASE WHEN r.owner_id = @me THEN 'owner' WHEN p.owner_id = @me THEN 'project-owner' ELSE pp.role END AS relation
    FROM recipes r JOIN accounts o ON o.id = r.owner_id
    LEFT JOIN projects p ON p.id = r.project_id AND p.owner_id IN (SELECT id FROM accounts WHERE status NOT IN ('deleting', 'deleted'))
    LEFT JOIN project_people pp ON pp.project_id = p.id AND pp.account_id = @me
    WHERE r.id = @id`,
  dataset: `SELECT r.owner_id AS owner, o.status AS owner_status, NULL AS project,
      CASE WHEN r.owner_id = @me THEN 'owner'
        WHEN EXISTS (SELECT 1 FROM project_datasets pd JOIN projects p ON p.id = pd.project_id
          WHERE p.owner_id IN (SELECT id FROM accounts WHERE status NOT IN ('deleting', 'deleted')) AND pd.table_id = r.id AND p.owner_id = @me) THEN 'project-owner'
        WHEN EXISTS (SELECT 1 FROM project_datasets pd JOIN projects p ON p.id = pd.project_id JOIN project_people pp ON pp.project_id = pd.project_id
          WHERE p.owner_id IN (SELECT id FROM accounts WHERE status NOT IN ('deleting', 'deleted')) AND pd.table_id = r.id AND pp.account_id = @me AND pp.role = 'editor') THEN 'editor'
        WHEN EXISTS (SELECT 1 FROM project_datasets pd JOIN projects p ON p.id = pd.project_id JOIN project_people pp ON pp.project_id = pd.project_id
          WHERE p.owner_id IN (SELECT id FROM accounts WHERE status NOT IN ('deleting', 'deleted')) AND pd.table_id = r.id AND pp.account_id = @me) THEN 'viewer' END AS relation
    FROM data_tables r JOIN accounts o ON o.id = r.owner_id
    WHERE r.id = @id`,
  project: `SELECT r.owner_id AS owner, o.status AS owner_status, r.id AS project,
      CASE WHEN r.owner_id = @me THEN 'owner' ELSE pp.role END AS relation
    FROM projects r JOIN accounts o ON o.id = r.owner_id
    LEFT JOIN project_people pp ON pp.project_id = r.id AND pp.account_id = @me
    WHERE r.id = @id`,
};

/** A reachable resource, as the kernel found it. */
export interface Reached {
  kind: ReachKind;
  id: string;
  /** The map, workflow, dataset or project whose owner and filing decide. */
  parentId: string;
  ownerId: string;
  /** The project a map or workflow is filed in, the project itself for a
   * project, null otherwise. */
  projectId: string | null;
  relation: Relation;
  /** The resource's owner is deactivated: its content is read-only for everyone. */
  frozen: boolean;
}

function standing(scope: AccountScope, kind: ReachKind, id: string, db: Database): Reached | null {
  const me = requireAccountScope(scope, db);
  if (parseTemplateDocumentId(id)) return null;
  const parent = db.prepare(PARENT[kind]).get(id) as { parent: string } | undefined;
  if (!parent) return null;
  const row = db.prepare(STANDING[FAMILY[kind]]).get({ me, id: parent.parent }) as
    { owner: string; owner_status: string; project: string | null; relation: Relation | null } | undefined;
  if (!row?.relation || !accountMaterialAvailable(row.owner, db)) return null;
  return {
    kind, id, parentId: parent.parent, ownerId: row.owner, projectId: row.project,
    relation: row.relation, frozen: row.owner_status !== "active",
  };
}

/** Whether the acting account reaches this resource. */
export function canReach(scope: AccountScope, kind: ReachKind, id: string, db: Database = metadataDb()): boolean {
  return standing(scope, kind, id, db) !== null;
}

/** The reachable resource, or the absent refusal. */
export function requireReachable(scope: AccountScope, kind: ReachKind, id: string, db: Database = metadataDb()): Reached {
  const reached = standing(scope, kind, id, db);
  if (!reached) throw resourceAbsent();
  return reached;
}

/** The acting account's role on a project: none when it does not reach it. */
export function projectRole(scope: AccountScope, projectId: string, db: Database = metadataDb()): ProjectRole {
  const reached = standing(scope, "project", projectId, db);
  return reached ? (reached.relation as Exclude<Relation, "project-owner">) : "none";
}

/** The projects an account reaches, as a subquery over the `@me` parameter:
 * the ones it owns and the ones it belongs to. Listings select their rows
 * through it, so a list covers exactly what the kernel would admit one by
 * one. */
export const REACHED_PROJECTS = `SELECT p.id FROM projects p JOIN accounts a ON a.id = p.owner_id
  WHERE a.status NOT IN ('deleting', 'deleted') AND (p.owner_id = @me
    OR EXISTS (SELECT 1 FROM project_people pp WHERE pp.project_id = p.id AND pp.account_id = @me))`;

/** Every project identity the acting account reaches. */
export function reachableProjectIds(scope: AccountScope, db: Database = metadataDb()): Set<string> {
  const me = requireAccountScope(scope, db);
  return new Set((db.prepare(REACHED_PROJECTS).all({ me }) as { id: string }[]).map(row => row.id));
}

/** Every dataset identity the acting account reaches. */
export function reachableDatasetIds(scope: AccountScope, db: Database = metadataDb()): Set<string> {
  return datasetReachOf(requireAccountScope(scope, db), db);
}

/**
 * The dataset identities an account reaches, whatever its status. Only for an
 * authority that is not the account's own sign-in: a live publication renders
 * in its owner's reach after that owner is deactivated. Everything an account
 * does itself goes through `reachableDatasetIds`, which checks it is active.
 */
export function datasetReachOf(me: string, db: Database = metadataDb()): Set<string> {
  if (!accountMaterialAvailable(me, db)) return new Set();
  const rows = db.prepare(`SELECT id FROM data_tables WHERE
    owner_id IN (SELECT id FROM accounts WHERE status NOT IN ('deleting', 'deleted'))
    AND (owner_id = @me OR id IN (SELECT table_id FROM project_datasets WHERE project_id IN (${REACHED_PROJECTS})))
    `).all({ me }) as { id: string }[];
  return new Set(rows.map(row => row.id));
}

/** Who may take an action, and whether a frozen owner stops it. */
export interface ActionRule {
  by: readonly Relation[];
  /** "refuse": a deactivated owner's resource refuses the action for everyone. */
  frozen: "refuse" | "allow";
  /** The act as its refusal says it: "Only Lena can …" for the owner's own,
   * "You are a Viewer here, so you can look but not …" for any other. */
  act: string;
}
const CONTENT: readonly Relation[] = ["owner", "project-owner", "editor"];
const ANYONE: readonly Relation[] = ["owner", "project-owner", "editor", "viewer"];
const OWNER: readonly Relation[] = ["owner"];

/**
 * The actions, per family, and who may take them.
 *
 * Maps: content changes (layers, styles, widgets, camera, legend, history and
 * undo, name, sketches drawn on the map) are the owner's, the project owner's
 * acting as an editor, and an editor's; publishing, unpublishing and the
 * publication's settings (published fields, the widget publication toggle, the
 * theme, the reader controls), browser captures, deletion and transfer are the
 * owner's. A sketch's dataset is its drawer's own. Workflows: content changes
 * and runs likewise, deletion and transfer the owner's; a run reads a frozen
 * space and stays permitted. Datasets change, refresh and go only by their
 * owner, who alone is told what reads them. Projects: rename, note,
 * dissolution, membership (adding, changing and removing a project's people)
 * and transfer are the owner's. Filing has its own rules, below.
 */
export const ACTION_RULES = {
  map: {
    edit: { by: CONTENT, frozen: "refuse", act: "change" },
    publish: { by: OWNER, frozen: "refuse", act: "publish this map" },
    unpublish: { by: OWNER, frozen: "refuse", act: "unpublish this map" },
    publication: { by: OWNER, frozen: "refuse", act: "change how this map is published" },
    capture: { by: OWNER, frozen: "refuse", act: "change this map’s picture" },
    sketch: { by: CONTENT, frozen: "refuse", act: "change" },
    delete: { by: OWNER, frozen: "refuse", act: "delete this map" },
    transfer: { by: OWNER, frozen: "refuse", act: "hand over this map" },
    duplicate: { by: ANYONE, frozen: "allow", act: "copy it" },
  },
  workflow: {
    edit: { by: CONTENT, frozen: "refuse", act: "change" },
    run: { by: CONTENT, frozen: "allow", act: "run it" },
    delete: { by: OWNER, frozen: "refuse", act: "delete this workflow" },
    transfer: { by: OWNER, frozen: "refuse", act: "hand over this workflow" },
    duplicate: { by: ANYONE, frozen: "allow", act: "copy it" },
  },
  dataset: {
    mutate: { by: OWNER, frozen: "refuse", act: "change this table" },
    refresh: { by: OWNER, frozen: "refuse", act: "refresh this table" },
    delete: { by: OWNER, frozen: "refuse", act: "delete this table" },
    readers: { by: OWNER, frozen: "allow", act: "see what reads this table" },
  },
  project: {
    rename: { by: OWNER, frozen: "refuse", act: "rename this project" },
    note: { by: OWNER, frozen: "refuse", act: "change this project’s note" },
    dissolve: { by: OWNER, frozen: "refuse", act: "delete this project" },
    membership: { by: OWNER, frozen: "refuse", act: "change who this project is shared with" },
    transfer: { by: OWNER, frozen: "refuse", act: "hand over this project" },
  },
} as const satisfies Record<Family, Record<string, ActionRule>>;

/** The actions a kind's family names. */
export type ActionOf<K extends ReachKind> = keyof (typeof ACTION_RULES)[(typeof FAMILY)[K]];

/**
 * A run's cancellation: its initiator's, whatever their role is now (a viewer
 * included) and even once they no longer reach its workflow, since the run is
 * their work; or its workflow owner's. The initiator is read from the run's
 * own record. Anyone else who reaches the run is refused by the permission
 * shape, anyone else by the absent one. Returns how the caller reaches the
 * run, or null for an initiator who no longer does: cancelling grants them no
 * view of it.
 */
export function requireCancellable(scope: AccountScope, runId: string, db: Database = metadataDb()): Reached | null {
  const me = requireAccountScope(scope, db);
  const run = db.prepare(`SELECT COALESCE(c.initiator_id, r.owner_id) AS initiator FROM cascade_runs c
    JOIN recipes r ON r.id = c.recipe_id WHERE c.id = ?`).get(runId) as { initiator: string | null } | undefined;
  const reached = standing(scope, "cascade", runId, db);
  if (run && run.initiator === me) return reached;
  if (!reached) throw resourceAbsent();
  if (reached.relation !== "owner") throw permissionRefused();
  return reached;
}

/** Why a standing does not permit an action, the reason that holds for most
 * people first: nobody can change a frozen resource, only its owner may, or
 * the caller only views it. Null when it is permitted. */
type Bar = "frozen" | "owner" | "viewer";
function barOf(reached: Reached, rule: ActionRule): Bar | null {
  if (reached.frozen && rule.frozen === "refuse") return "frozen";
  if (rule.by.includes(reached.relation)) return null;
  return rule.by.every(relation => relation === "owner") ? "owner" : "viewer";
}

/** The permission refusal in words. */
function refusalSentence(reached: Reached, rule: ActionRule, bar: Bar, db: Database): string {
  if (bar === "viewer") return viewerWords(rule.act);
  const owner = accountLabels([reached.ownerId], db).get(reached.ownerId);
  if (!owner) return PERMISSION_REFUSAL;
  return bar === "frozen" ? frozenWords(owner.name, kindWord(FAMILY[reached.kind])) : ownerWords(owner.name, rule.act);
}

/** An action's rule, by the kind it is asked on. */
function ruleOf<K extends ReachKind>(kind: K, action: ActionOf<K>): ActionRule {
  return (ACTION_RULES[FAMILY[kind]] as Record<string, ActionRule>)[action as string];
}

/** The reachable resource when its standing permits the action: else the
 * absent refusal for an unreachable one, the permission refusal otherwise. */
export function requirePermitted<K extends ReachKind>(scope: AccountScope, kind: K, id: string,
  action: ActionOf<K>, db: Database = metadataDb()): Reached {
  if (parseTemplateDocumentId(id)) {
    requireAccountScope(scope, db);
    const template = templateMapPart(id);
    if (template && template.kind === kind && templatePresent(template)) throw permissionRefused();
    throw resourceAbsent();
  }
  const reached = requireReachable(scope, kind, id, db);
  const rule = ruleOf(kind, action), bar = barOf(reached, rule);
  if (bar) throw permissionRefused(refusalSentence(reached, rule, bar, db));
  return reached;
}

/** Whether the acting account's standing permits the action now: the
 * permission rule as an answer rather than a refusal, so nobody's name is
 * read for it. An inactive account is still refused, as everywhere. */
export function isPermitted<K extends ReachKind>(scope: AccountScope, kind: K, id: string,
  action: ActionOf<K>, db: Database = metadataDb()): boolean {
  const reached = standing(scope, kind, id, db);
  return reached !== null && barOf(reached, ruleOf(kind, action)) === null;
}

/** What a project can hold: maps and workflows at most once, datasets in any
 * number of projects. */
export type FilingKind = "map" | "workflow" | "dataset";
const FILED: Record<FilingKind, string> = {
  map: "SELECT owner_id AS owner FROM maps WHERE id = ? AND project_id = ?",
  workflow: "SELECT owner_id AS owner FROM recipes WHERE id = ? AND project_id = ?",
  dataset: `SELECT t.owner_id AS owner FROM data_tables t JOIN project_datasets pd ON pd.table_id = t.id
    WHERE t.id = ? AND pd.project_id = ?`,
};

/**
 * Filing a resource into a project. Adding needs the destination's
 * permission: the resource must be the acting account's own, and the account
 * must own the project or be its editor. A frozen project, one whose owner is
 * deactivated, accepts nothing new. Filing is not content, so a resource's own
 * freeze does not stop it.
 */
export function requireFilingAddition(scope: AccountScope, kind: FilingKind, id: string, projectId: string,
  db: Database = metadataDb()): void {
  const resource = requireReachable(scope, kind, id, db);
  requireFilingDestination(scope, projectId, db);
  if (resource.relation !== "owner") throw permissionRefused();
}

/**
 * A project the acting account may file its own resources into: one it owns
 * or edits, whose owner is active. Checked before anything is created for a
 * project named at creation, and again by the filing itself.
 */
export function requireFilingDestination(scope: AccountScope, projectId: string, db: Database = metadataDb()): void {
  const project = requireReachable(scope, "project", projectId, db);
  if (project.relation !== "owner" && project.relation !== "editor") throw permissionRefused();
  if (project.frozen) throw permissionRefused();
}

/** Whether the acting account may file its own resources into a project now:
 * the filing destination's rule as an answer rather than a refusal. A
 * duplicate lands in its source's project only when this holds. */
export function mayFileInto(scope: AccountScope, projectId: string, db: Database = metadataDb()): boolean {
  try {
    requireFilingDestination(scope, projectId, db);
    return true;
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return false;
    throw error;
  }
}

/**
 * Taking a resource out of a project. Its owner may always withdraw it, from
 * any project it is filed in, a frozen one included and whatever their
 * standing there; the project's owner may remove anything from their project,
 * a frozen resource included. Removal never deletes or reassigns anything.
 */
export function requireFilingRemoval(scope: AccountScope, kind: FilingKind, id: string, projectId: string,
  db: Database = metadataDb()): void {
  const me = requireAccountScope(scope, db);
  if (parseTemplateDocumentId(id)) throw resourceAbsent();
  const filed = db.prepare(FILED[kind]).get(id, projectId) as { owner: string } | undefined;
  if (!filed) throw resourceAbsent();
  if (filed.owner === me) return;
  const project = standing(scope, "project", projectId, db);
  if (!project) throw resourceAbsent();
  if (project.relation !== "owner") throw permissionRefused();
}

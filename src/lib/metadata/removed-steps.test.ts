import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as metadata from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import { eraseAccountContent } from "./account-erasure-content";
import { dissolveAcceptedAccountProjects } from "./account-erasure-projects";
import { changeFilings, changeMembers, createProject, deleteProject, fileRecipe, undoRemoval } from "./owned-projects";
import * as owned from "./owned-recipes";
import { putLayout } from "./recipe-layouts";
import { recordOutput } from "./recipe-outputs";
import { addStep, createRecipe, deleteRecipe, editStep } from "./recipes";
import { REMOVED_STEP_MAX_BYTES, REMOVED_STEPS_KEPT, removedStep } from "./removed-steps";
import { readDocumentRevision } from "./revisions";
import { transferWorkflow } from "./transfers";

/**
 * The record of a removed step: what it was, where it stood, and per person
 * the result it had made and what that result was made from.
 *
 * Ann owns the workflow and has filed it in a project Ben may edit. Both have
 * run its middle step, so each has a result of it of their own.
 */
let db: Database, id: string, middle: string;
const now = "2026-01-01T00:00:00.000Z";
const scope = (account = "ann") => testAccountScope(db, account);
const basis = () => ({ expectedRevision: readDocumentRevision({ kind: "workflow", id }, db)!.editRevision });
const dataset = (table: string, name: string, owner: string) =>
  db.prepare("INSERT INTO data_tables (id, name, format, file, row_count, created_at, owner_id) VALUES (?, ?, 'geoparquet', ?, 1, ?, ?)")
    .run(table, name, `tables/${table}.parquet`, now, owner);
const ran = (step: string, account: string, table: string, name: string, at: string) => {
  recordOutput(step, { id: table, name }, at, db, { accountId: account, jobId: `job-${table}`, runId: `run-${table}` });
  db.prepare(`INSERT INTO lineage_edges (id, step_id, output_table_id, input_table_id, input_table_name, bound_artifact, recorded_at, runner_id)
    VALUES (?, ?, ?, 'roads', 'roads', 'tables/roads.parquet', ?, ?)`).run(`edge-${table}`, step, table, at, account);
};
const remove = (step: string, account = "ann") => owned.removeStep(scope(account), step, db, basis());
const kept = () => (db.prepare("SELECT id FROM removed_steps ORDER BY rowid").all() as { id: string }[]).map((row) => row.id);

beforeEach(() => {
  db = metadata.open(":memory:");
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  for (const account of ["ann", "ben"]) scope(account);
  shareProject("ann", "P", [["ben", "editor"]], [], db);
  id = createRecipe(scope(), "Workflow", db).id;
  db.prepare("UPDATE recipes SET project_id = 'P' WHERE id = ?").run(id);
  addStep(id, { operation: "sql_step", parameters: { sql: "SELECT 1 AS n", name: "first" } }, db);
  middle = addStep(id, { operation: "sql_step", parameters: { sql: "SELECT * FROM roads", name: "middle" }, origin: { layerId: "L1" } }, db).id;
  addStep(id, { operation: "sql_step", parameters: { sql: "SELECT * FROM middle", name: "last" } }, db);
  dataset("roads", "roads", "ann");
  dataset("ann-middle", "middle", "ann"); ran(middle, "ann", "ann-middle", "middle", "2026-01-02T00:00:00.000Z");
  dataset("ben-middle", "middle", "ben"); ran(middle, "ben", "ben-middle", "middle", "2026-01-03T00:00:00.000Z");
  editStep(middle, { sql: "SELECT * FROM roads LIMIT 5", name: "middle" }, db, { layerId: "L2" });
  putLayout(id, { steps: { [middle]: { x: 40, y: 80 } }, sources: {}, notes: [] }, db);
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

it("keeps both definitions, the place, the position and each person's result with what it read", () => {
  remove(middle);
  expect(removedStep(id, middle, db)).toEqual({
    id: middle, removedBy: "ann", operation: "sql_step", ordinal: 1, position: { x: 40, y: 80 },
    parameters: { sql: "SELECT * FROM roads", name: "middle" }, origin: { layerId: "L1" },
    proposedParameters: { sql: "SELECT * FROM roads LIMIT 5", name: "middle" }, proposedOrigin: { layerId: "L2" },
    cameBack: null,
    outputs: [
      { runnerId: "ann", id: "ann-middle", name: "middle", jobId: "job-ann-middle", runId: "run-ann-middle", succeededAt: "2026-01-02T00:00:00.000Z",
        reads: [{ inputTableId: "roads", inputTableName: "roads", boundArtifact: "tables/roads.parquet", recordedAt: "2026-01-02T00:00:00.000Z" }] },
      { runnerId: "ben", id: "ben-middle", name: "middle", jobId: "job-ben-middle", runId: "run-ben-middle", succeededAt: "2026-01-03T00:00:00.000Z",
        reads: [{ inputTableId: "roads", inputTableName: "roads", boundArtifact: "tables/roads.parquet", recordedAt: "2026-01-03T00:00:00.000Z" }] },
    ],
  });
});

it("answers only under the workflow the step was removed from", () => {
  const other = createRecipe(scope(), "Other", db).id;
  remove(middle);
  expect(removedStep(other, middle, db)).toBeNull();
});

it("records a result only while the person's own table is still there, under the recorded name", () => {
  db.prepare("DELETE FROM data_tables WHERE id = 'ann-middle'").run();
  dataset("another", "middle", "ann");
  db.prepare("UPDATE data_tables SET name = 'renamed' WHERE id = 'ben-middle'").run();
  remove(middle);
  expect(removedStep(id, middle, db)?.outputs).toEqual([]);
});

it("keeps nothing of a removal that was refused", () => {
  expect(() => owned.removeStep(scope(), middle, db, { expectedRevision: "stale" })).toThrow();
  expect(kept()).toEqual([]);
});

it("keeps the newest of a workflow's removed steps, and another workflow's apart", () => {
  const other = createRecipe(scope(), "Other", db).id;
  const elsewhere = addStep(other, { operation: "sql_step", parameters: { sql: "SELECT 1", name: "x" } }, db).id;
  owned.removeStep(scope(), elsewhere, db, { expectedRevision: readDocumentRevision({ kind: "workflow", id: other }, db)!.editRevision });
  const removed = Array.from({ length: REMOVED_STEPS_KEPT + 2 }, (_, i) => {
    const step = addStep(id, { operation: "sql_step", parameters: { sql: `SELECT ${i}`, name: `t${i}` } }, db).id;
    remove(step);
    return step;
  });
  expect(kept()).toEqual([elsewhere, ...removed.slice(2)]);
});

it("keeps no record of a step larger than the limit, and removes the step all the same", () => {
  const large = addStep(id, { operation: "sql_step", parameters: { sql: `SELECT '${"é".repeat(REMOVED_STEP_MAX_BYTES / 2)}'`, name: "large" } }, db).id;
  remove(large);
  expect(owned.listSteps(scope(), id, db).some((step) => step.id === large)).toBe(false);
  expect(kept()).toEqual([]);
});

it("counts everything the record holds, so also the names of the results and the people's number", () => {
  const long = "n".repeat(REMOVED_STEP_MAX_BYTES / 2);
  const step = addStep(id, { operation: "sql_step", parameters: { sql: "SELECT 1", name: "both" } }, db).id;
  for (const [i, account] of ["ann", "ben"].entries()) { dataset(`long-${account}`, long, account); ran(step, account, `long-${account}`, long, `2026-01-0${i + 4}T00:00:00.000Z`); }
  remove(step);
  expect(kept()).toEqual([]);
  expect(db.prepare("SELECT COUNT(*) AS n FROM removed_step_outputs").get()).toEqual({ n: 0 });
});

it("goes with the workflow", () => {
  remove(middle);
  deleteRecipe(id, db);
  expect(kept()).toEqual([]);
  expect(db.prepare("SELECT COUNT(*) AS n FROM removed_step_outputs").get()).toEqual({ n: 0 });
});

it("is not handed to the workflow's next owner", () => {
  remove(middle);
  transferWorkflow(scope(), id, "ben", db, basis());
  expect(kept()).toEqual([]);
  expect(db.prepare("SELECT COUNT(*) AS n FROM removed_step_outputs").get()).toEqual({ n: 0 });
});

/** Who may edit a workflow comes from its project. What was taken out of it
 * before is not for the people it is filed with next, and stays for its owner
 * and for the project it came from. */
const seen = () => ({ expectedRevisions: { [`workflow:${id}`]: basis().expectedRevision } });
const inCarlasProject = () => {
  scope("carla");
  shareProject("carla", "C", [["ann", "editor"]], [], db);
  fileRecipe(scope(), id, "C", db, basis());
};
it.each<[string, () => void, (() => void)?]>([
  ["is filed in another project", () => fileRecipe(scope(), id, "Q", db, basis())],
  ["is filed in its first project", () => fileRecipe(scope(), id, "Q", db, basis()), () => { db.prepare("UPDATE recipes SET project_id = NULL WHERE id = ?").run(id); }],
  ["is filed in another project than the one it was taken out of", () => { fileRecipe(scope(), id, null, db, basis()); fileRecipe(scope(), id, "Q", db, basis()); }],
  ["loses its project", () => { deleteProject(scope(), "P", db); }],
  ["loses its project with the account of the person who owned it", () => {
    db.prepare("UPDATE accounts SET status = 'deleting' WHERE id = 'carla'").run();
    dissolveAcceptedAccountProjects("carla", "ann", db);
  }, inCarlasProject],
  ["is taken out of its project, which is deleted then, and filed anew", () => {
    fileRecipe(scope(), id, null, db, basis()); deleteProject(scope(), "P", db); fileRecipe(scope(), id, "Q", db, basis());
  }],
  ["is added to the content of another project", () => changeMembers(scope(), "Q", { addRecipes: [id], ...seen() }, db)],
  ["is what a new project is made of", () => { createProject(scope(), { name: "New", members: { addRecipes: [id], ...seen() } }, db); }],
])("is forgotten when the workflow %s", (_case, move, before) => {
  shareProject("ann", "Q", [], [], db);
  before?.();
  remove(middle);
  expect(kept()).toEqual([middle]);
  move();
  expect(kept()).toEqual([]);
  expect(db.prepare("SELECT COUNT(*) AS n FROM removed_step_outputs").get()).toEqual({ n: 0 });
});

it.each<[string, () => void]>([
  ["is taken out of its project", () => fileRecipe(scope(), id, null, db, basis())],
  ["is removed from the content of its project", () => changeMembers(scope(), "P", { removeRecipes: [id], ...seen() }, db)],
  ["is taken out and filed back", () => { fileRecipe(scope(), id, null, db, basis()); fileRecipe(scope(), id, "P", db, basis()); }],
  ["is taken out and put back by its receipt", () => {
    const { undo: [{ receipt }] } = changeFilings(scope(), "P", { removeRecipes: [id], ...seen() }, db);
    undoRemoval(scope(), "P", receipt, db);
  }],
])("stays whole when the workflow %s", (_case, move) => {
  remove(middle);
  const record = removedStep(id, middle, db);
  move();
  expect(removedStep(id, middle, db)).toEqual(record);
  expect(record!.outputs.length).toBeGreaterThan(0);
});

it("keeps what was removed while the workflow was out of its project, for the way back alone", () => {
  fileRecipe(scope(), id, null, db, basis());
  remove(middle);
  fileRecipe(scope(), id, "P", db, basis());
  expect(kept()).toEqual([middle]);
  shareProject("ann", "Q", [], [], db);
  fileRecipe(scope(), id, "Q", db, basis());
  expect(kept()).toEqual([]);
  // It has been in Q since, so P is another project now.
  const last = owned.listSteps(scope(), id, db).at(-1)!.id;
  remove(last);
  fileRecipe(scope(), id, "P", db, basis());
  expect(kept()).toEqual([]);
});

it("stays while the workflow stays where it is filed", () => {
  const other = createRecipe(scope(), "Other", db).id;
  remove(middle);
  fileRecipe(scope(), id, "P", db, basis());
  changeMembers(scope(), "P", { addRecipes: [id], ...seen() }, db);
  fileRecipe(scope(), other, "P", db, { expectedRevision: readDocumentRevision({ kind: "workflow", id: other }, db)!.editRevision });
  expect(kept()).toEqual([middle]);
});

it("loses a deleted person's results in a workflow that stays, and nobody else's", () => {
  remove(middle);
  db.prepare("UPDATE accounts SET status = 'deleting' WHERE id = 'ben'").run();
  eraseAccountContent("ben", db);
  expect(removedStep(id, middle, db)?.outputs.map((output) => output.runnerId)).toEqual(["ann"]);
});

it("goes with the account of the person who removed the step, everybody's results with it", () => {
  const last = owned.listSteps(scope(), id, db).at(-1)!.id;
  remove(middle, "ben");
  remove(last);
  db.prepare("UPDATE accounts SET status = 'deleting' WHERE id = 'ben'").run();
  eraseAccountContent("ben", db);
  expect(kept()).toEqual([last]);
  expect(db.prepare("SELECT COUNT(*) AS n FROM removed_step_outputs").get()).toEqual({ n: 0 });
});

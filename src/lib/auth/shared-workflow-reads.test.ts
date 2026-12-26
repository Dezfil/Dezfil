import { readDocumentRevision } from "@/lib/metadata/revisions";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { addStep, createRecipe, listSteps } from "@/lib/metadata/recipes";
import { fileRecipe } from "@/lib/metadata/projects";
import { cascadeSettled, readCascade, startCascade, startSingleRun } from "@/lib/operations/cascade";
import { laneSettled, resetLane } from "@/lib/operations/lane";
import { getJob } from "@/lib/metadata/jobs";
import { executeQuery } from "@/lib/query/execute";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { fileDataset, shareProject } from "@/lib/test-support/sharing";
import type { DataTable } from "@/lib/metadata/tables";
import type { AccountScope } from "./scope";

/**
 * What a workflow in a project reads for the people who run it, take a copy
 * of it or receive it.
 *
 * Pat owns project P; Ada and Bob are its editors. Ada owns the workflow W
 * filed in it. Her `roads` is filed in P. Bob's `sites` is his alone until a
 * test files it. A run's result is filed in P, where all three read it.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
let scopes: Record<string, AccountScope>;
let tables: Record<string, DataTable>;
let W: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "shared-workflow-reads-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetLane();
  scopes = Object.fromEntries(["pat", "ada", "bob"].map((id) => [id, testAccountScope(undefined, id)]));
  tables = {};
  for (const [owner, name] of [["ada", "roads"], ["bob", "sites"]]) {
    const file = path.join(directory, `${owner}-${name}.csv`);
    await writeFile(file, `sentinel,lon,lat\n${owner} ${name},1,2\n`);
    tables[name] = await ingestFile(scopes[owner], file, `${name}.csv`);
  }
  shareProject("pat", "P", [["ada", "editor"], ["bob", "editor"]], [tables.roads.id]);
  W = createRecipe(scopes.ada, "Weekly").id;
  fileRecipe(W, "P");
});
afterEach(async () => { await laneSettled(); resetLane(); closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs(); await rm(directory, { recursive: true, force: true }); });

const db = () => metadataDb();
const revision = (id = W) => readDocumentRevision({ kind: "workflow", id })!.editRevision!;
const sqlStep = (sql: string, name: string) => addStep(W, { operation: "sql_step", parameters: { sql, name } }).id;
/** One step run by one person: how it ended, and what it says of itself. */
async function run(who: string, step: string) {
  const started = await startSingleRun(scopes[who], W, step, { expectedRevision: revision() });
  await cascadeSettled(started.id); await laneSettled();
  const member = readCascade(scopes[who], started.id).members[0];
  return { state: member.state, message: member.jobId ? getJob(member.jobId)?.errorMessage ?? null : member.stoppedReason };
}
const output = (owner: string, name: string) => db().prepare(`SELECT t.id, pd.project_id AS project FROM data_tables t
  LEFT JOIN project_datasets pd ON pd.table_id = t.id WHERE t.owner_id = ? AND t.name = ?`).get(owner, name) as { id: string; project: string | null } | undefined;
const reads = async (who: string, sql: string) => (await executeQuery(scopes[who], sql)).preview;

describe("a run of someone else's workflow", () => {
  it("reads what its runner and the workflow's owner both reach", async () => {
    const step = sqlStep("SELECT * FROM bob.sites", "weekly");
    expect(await run("bob", step)).toEqual({ state: "failed", message: 'The dataset "bob.sites" is not available to you.' });
    expect(output("bob", "weekly")).toBeUndefined();

    fileDataset("P", tables.sites.id);
    expect((await run("bob", step)).state).toBe("succeeded");
    expect(output("bob", "weekly")).toMatchObject({ project: "P" });
    expect(await reads("ada", "SELECT sentinel FROM bob.weekly")).toEqual([{ sentinel: "bob sites" }]);
  }, 60_000);

  it("says the same of a dataset that is not shared and of one that is not there", async () => {
    const said = [];
    for (const name of ["bob.sites", "bob.nowhere"]) {
      const step = sqlStep(`SELECT CAST(sentinel AS INTEGER) AS n FROM ${name}`, `cast_${name.slice(4)}`);
      said.push((await run("bob", step)).message!.replace(name, "X"));
    }
    expect(said[0]).toBe(said[1]);
  }, 60_000);

  it("leaves an owner's run of their own workflow to their own reach", async () => {
    db().prepare("DELETE FROM project_datasets WHERE table_id = ?").run(tables.roads.id);
    expect((await run("ada", sqlStep("SELECT * FROM roads", "weekly"))).state).toBe("succeeded");
  }, 60_000);

  it("goes on through its own results where the project takes no filing", async () => {
    sqlStep("SELECT * FROM roads", "first"); sqlStep("SELECT count(*) AS n FROM first", "second");
    db().prepare("UPDATE accounts SET status = 'deactivated' WHERE id = 'pat'").run();
    const started = await startCascade(scopes.bob, { recipeId: W, expectedRevision: revision() });
    await cascadeSettled(started.id); await laneSettled();
    expect(readCascade(scopes.bob, started.id).members.map((m) => m.state)).toEqual(["succeeded", "succeeded"]);
    expect(output("bob", "second")).toMatchObject({ project: null });
  }, 60_000);
});

describe("a listing of datasets in a workflow's step", () => {
  const LISTINGS = [
    "SELECT table_name, column_name FROM information_schema.columns",
    "SELECT view_name FROM duckdb_views()",
    "SELECT table_name FROM duckdb_columns()",
    "SELECT name FROM sqlite_master",
    "SELECT viewname FROM pg_catalog.pg_views",
    "SELECT * FROM (SHOW TABLES)",
    "SELECT * FROM query('SELECT view_name FROM duckdb_views()')",
  ];

  it.each(LISTINGS)("is not made in a project, whoever runs it: %s", async (sql) => {
    const step = sqlStep(sql, "listing");
    for (const who of ["ada", "bob"]) {
      const answer = await run(who, step);
      expect(answer.state).toBe("failed");
      expect(answer.message).toContain("cannot list datasets or their columns");
      expect(output(who, "listing")).toBeUndefined();
    }
  }, 60_000);

  it("is its owner's in a workflow outside any project, and a description of a named dataset is allowed in one", async () => {
    const step = sqlStep("SELECT view_name FROM duckdb_views() WHERE NOT internal", "listing");
    expect((await run("ada", sqlStep("SELECT column_name FROM (DESCRIBE roads)", "described"))).state).toBe("succeeded");
    fileRecipe(W, null);
    expect((await run("ada", step)).state).toBe("succeeded");
    expect(output("ada", "listing")).toMatchObject({ project: null });
  }, 60_000);
});

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
async function post(who: string, act: "transfer" | "duplicate", body: unknown = {}) {
  const { POST } = act === "transfer" ? await import("@/app/api/recipes/[id]/transfer/route") : await import("@/app/api/recipes/[id]/duplicate/route");
  const response = await (POST as Handler)(testAccountRequest(new Request(`http://instance.test/api/recipes/${W}/${act}`, { method: "POST",
    headers: { "content-type": "application/json", "X-Edit-Revision": revision() }, body: JSON.stringify(body) }), undefined, who), { params: Promise.resolve({ id: W }) });
  return { status: response.status, body: await response.json() as { error?: { code: string; message: string } } };
}
const ownerOf = (id: string) => (db().prepare("SELECT owner_id FROM recipes WHERE id = ?").get(id) as { owner_id: string }).owner_id;

describe("a workflow that changes hands", () => {
  it("goes over with steps its owner can read, a pending change of a step included", async () => {
    const step = sqlStep("SELECT * FROM roads", "weekly");
    db().prepare("UPDATE recipe_steps SET proposed_parameters = ? WHERE id = ?").run(JSON.stringify({ sql: "SELECT * FROM bob.sites", name: "weekly" }), step);
    const refused = await post("ada", "transfer", { to: "bob" });
    expect(refused).toEqual({ status: 400, body: { error: { code: "sql_error",
      message: 'Step 1 keeps this workflow from changing hands. The dataset "bob.sites" is not available to you. Change or remove the step first.' } } });
    expect(ownerOf(W)).toBe("ada");
    db().prepare("UPDATE recipe_steps SET proposed_parameters = NULL WHERE id = ?").run(step);
    expect((await post("ada", "transfer", { to: "bob" })).status).toBe(200);
    expect(ownerOf(W)).toBe("bob");
  });

  it("holds a named input to the same", async () => {
    addStep(W, { operation: "buffer", parameters: { input: "bob.sites", distance: 10, unit: "m", name: "ring" } });
    expect((await post("ada", "transfer", { to: "bob" })).body.error?.message).toContain('The dataset "bob.sites" is not available to you.');
    fileDataset("P", tables.sites.id);
    expect((await post("ada", "transfer", { to: "bob" })).status).toBe(200);
  });
});

describe("a copy of someone else's workflow", () => {
  it("is made of steps the workflow's owner can read, or that name what nobody reads", async () => {
    sqlStep("SELECT * FROM roads", "weekly"); sqlStep("SELECT * FROM bob.nowhere", "broken"); sqlStep("SELECT * FROM", "unfinished");
    const copied = await post("bob", "duplicate");
    expect(copied.status).toBe(201);
    const copy = (db().prepare("SELECT id FROM recipes WHERE id <> ?").get(W) as { id: string }).id;
    expect(ownerOf(copy)).toBe("bob");
    expect(listSteps(copy)).toHaveLength(3);
  });

  it.each([
    ["the copier's own dataset, which its owner cannot read", "SELECT * FROM bob.sites", /^The workflow's owner cannot read the dataset "bob\.sites"\. Add it to the workflow's project first\.$/],
    ["a computed name that may change", "SELECT * FROM query_table(CASE WHEN now() < TIMESTAMP '2100-01-01' THEN 'roads' ELSE 'roads' END)", /computes a dataset's name from something that changes/],
  ])("is not made over %s", async (_what, sql, message) => {
    sqlStep(sql, "weekly");
    const before = db().prepare("SELECT count(*) AS n FROM recipes").get();
    const refused = await post("bob", "duplicate");
    expect(refused.status).toBe(400);
    expect(refused.body.error?.message).toMatch(message);
    expect(db().prepare("SELECT count(*) AS n FROM recipes").get()).toEqual(before);
    expect((await post("ada", "duplicate")).status).toBe(201);
  });
});

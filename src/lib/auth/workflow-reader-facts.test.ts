import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { fileRecipe } from "@/lib/metadata/projects";
import { cascadeSettled, startSingleRun } from "@/lib/operations/cascade";
import { laneSettled, resetLane } from "@/lib/operations/lane";
import { recipePayload } from "@/lib/operations/recipe-api";
import { readRecipe } from "@/lib/operations/recipe-view";
import { testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import type { AccountScope } from "./scope";

/**
 * What a workflow tells whoever reads it: that its owner's account is
 * deactivated, whose other results of a step the reader reaches, and one's
 * own result wherever it is filed.
 *
 * Pat owns project P; Ada and Bob edit in it and Vic views. Ada owns the
 * workflow W filed in it. A run's result is filed in P until a test takes
 * it out.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
let scopes: Record<string, AccountScope>;
let W: string;
let step: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "workflow-reader-facts-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetLane();
  scopes = Object.fromEntries(["pat", "ada", "bob", "vic"].map((id) => [id, testAccountScope(undefined, id)]));
  const file = path.join(directory, "roads.csv");
  await writeFile(file, "sentinel,lon,lat\nroads,1,2\n");
  const roads = await ingestFile(scopes.ada, file, "roads.csv");
  shareProject("pat", "P", [["ada", "editor"], ["bob", "editor"], ["vic", "viewer"]], [roads.id]);
  W = createRecipe(scopes.ada, "Weekly").id;
  fileRecipe(W, "P");
  step = addStep(W, { operation: "sql_step", parameters: { sql: "SELECT * FROM roads", name: "weekly" } }).id;
});
afterEach(async () => { await laneSettled(); resetLane(); closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs(); await rm(directory, { recursive: true, force: true }); });

async function run(who: string, one = step) {
  const started = await startSingleRun(scopes[who], W, one, { expectedRevision: readDocumentRevision({ kind: "workflow", id: W })!.editRevision! });
  await cascadeSettled(started.id); await laneSettled();
}
const read = async (who: string) => recipePayload(await readRecipe(scopes[who], W));
const others = async (who: string) => (await read(who)).steps[0].otherOutputs.map((o) => [o.runner.sqlName, o.name]);
const datasetOf = (owner: string) => (metadataDb().prepare("SELECT id FROM data_tables WHERE owner_id = ? AND name = 'weekly'").get(owner) as { id: string }).id;
const withdraw = (owner: string) => metadataDb().prepare("DELETE FROM project_datasets WHERE table_id = ?").run(datasetOf(owner));

describe("other people's results of a step", () => {
  it("are none before a second person has run it", async () => {
    expect(await others("ada")).toEqual([]);
    await run("ada");
    expect(await others("ada")).toEqual([]);
    expect(await others("bob")).toEqual([]);
  }, 60_000);

  it("are everyone's the reader reaches but the one the step describes", async () => {
    await run("ada"); await run("bob");
    const ada = scopes.ada && (await read("ada")).steps[0];
    expect(ada.output).toMatchObject({ id: datasetOf("ada"), runner: { sqlName: "ada" } });
    expect(ada.otherOutputs).toMatchObject([{ id: datasetOf("bob"), name: "weekly", runner: { sqlName: "bob" } }]);
    expect(ada.otherOutputs[0].runId).toEqual(expect.any(String));
    const bob = (await read("bob")).steps[0];
    expect(bob.output).toMatchObject({ id: datasetOf("bob"), runner: { sqlName: "bob" } });
    expect(bob.otherOutputs).toMatchObject([{ id: datasetOf("ada"), runner: { sqlName: "ada" } }]);
    // A reader with no result of their own reads the owner's as the step's.
    expect(await others("vic")).toEqual([["bob", "weekly"]]);
  }, 60_000);

  it("never name a dataset or a person the reader does not reach through it", async () => {
    await run("ada"); await run("bob");
    withdraw("bob");
    expect(await others("ada")).toEqual([]);
    expect(await others("vic")).toEqual([]);
    expect(JSON.stringify((await read("ada")).steps)).not.toContain(datasetOf("bob"));
    withdraw("ada");
    expect(await others("bob")).toEqual([]);
  }, 60_000);

  it("leave out one that went out of reach, or was deleted, while the answer was being made", async () => {
    await run("ada"); await run("bob");
    const bobs = datasetOf("bob");
    // The read has taken its picture of the workflow and waits for the query to be looked at.
    const reading = readRecipe(scopes.ada, W);
    withdraw("bob");
    const steps = recipePayload(await reading).steps;
    expect(steps[0].output).toMatchObject({ id: datasetOf("ada") });
    expect(steps[0].otherOutputs).toEqual([]);
    expect(JSON.stringify(steps)).not.toContain(bobs);
  }, 60_000);

  it("leave out one that was deleted", async () => {
    await run("ada"); await run("bob");
    metadataDb().prepare("DELETE FROM project_datasets WHERE table_id = ?").run(datasetOf("bob"));
    metadataDb().prepare("DELETE FROM data_tables WHERE id = ?").run(datasetOf("bob"));
    expect(await others("ada")).toEqual([]);
  }, 60_000);
});

describe("one's own result in somebody else's workflow", () => {
  it("reads as before once it is out of the project, for whoever made it alone", async () => {
    const total = addStep(W, { operation: "sql_step", parameters: { sql: "SELECT count(*) AS n FROM weekly", name: "total" } }).id;
    await run("bob"); await run("bob", total);
    const before = await read("bob"), vics = await read("vic");
    expect(before.steps.map((one) => [one.output?.name, one.conditions, one.inputs.map((input) => input.name)]))
      .toEqual([["weekly", ["current"], ["roads"]], ["total", ["current"], ["weekly"]]]);
    withdraw("bob");
    const { steps, summary } = await read("bob");
    expect([steps, summary]).toEqual([before.steps, before.summary]);
    // Nobody else learns of it: the step has no result that they reach.
    const theirs = await read("vic");
    expect(theirs.steps.map((one) => [one.output, one.conditions])).toEqual(vics.steps.map(() => [null, ["never_run"]]));
    expect(JSON.stringify(theirs.steps[0])).not.toContain(datasetOf("bob"));
    // Where its maker deletes it, it is gone.
    metadataDb().prepare("DELETE FROM data_tables WHERE id = ?").run(datasetOf("bob"));
    expect((await read("bob")).steps[0].conditions).toEqual(["output_missing"]);
  }, 60_000);

  it("reads a later run of what it was made of as before", async () => {
    const total = addStep(W, { operation: "sql_step", parameters: { sql: "SELECT count(*) AS n FROM weekly", name: "total" } }).id;
    await run("bob"); await run("bob", total); await run("bob");
    const before = (await read("bob")).steps;
    expect(before[1].conditions).toEqual(["stale"]);
    withdraw("bob");
    expect((await read("bob")).steps).toEqual(before);
  }, 60_000);
});

describe("a workflow whose owner is deactivated", () => {
  it("says so to everyone who reads it, and only then", async () => {
    expect((await read("bob")).ownerDeactivated).toBe(false);
    metadataDb().prepare("UPDATE accounts SET status = 'deactivated' WHERE id = 'ada'").run();
    expect((await read("bob")).ownerDeactivated).toBe(true);
    expect((await read("vic")).ownerDeactivated).toBe(true);
    metadataDb().prepare("UPDATE accounts SET status = 'active' WHERE id = 'ada'").run();
    expect((await read("vic")).ownerDeactivated).toBe(false);
  });

  it("is not the project's owner being deactivated", async () => {
    metadataDb().prepare("UPDATE accounts SET status = 'deactivated' WHERE id = 'pat'").run();
    expect((await read("bob")).ownerDeactivated).toBe(false);
  });
});

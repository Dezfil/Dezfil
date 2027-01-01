import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as runsRoute } from "@/app/api/recipes/[id]/runs/route";
import { ApiError } from "@/lib/api/errors";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { addStep, createRecipe, editStep } from "@/lib/metadata/recipes";
import { listCascades, type CascadeRun } from "@/lib/metadata/cascades";
import { accountSqlNames } from "@/lib/metadata/accounts";
import { deleteTable, getTableByName } from "@/lib/metadata/tables";
import { listJobs } from "@/lib/metadata/jobs";
import { requireAccountScope } from "@/lib/auth/scope";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import { cascadeSettled, planCascade, readCascade, startCascade, startSingleRun } from "./cascade";
import * as admission from "./run-admission";
import { resetLane } from "./lane";

/**
 * Each step is checked for itself when a run is composed. One that cannot run
 * stops itself and what needs its result, says why, and leaves the rest alone;
 * the question before the run and the run say the same, because both are
 * composed here.
 */

let dir: string, id: string;
beforeEach(async () => {
  resetLane();
  dir = await mkdtemp(path.join(process.env.DEZFIL_DATA_DIR!, "run-composition-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
  closeMetadataDb(); resetQueryInstance();
  for (const name of ["stations", "stops"]) {
    await writeFile(path.join(dir, `${name}.csv`), "name,lon,lat\nalex,13.41,52.52\nzoo,13.33,52.51\n");
    await ingestFile(testAccountScope(), path.join(dir, `${name}.csv`), `${name}.csv`);
  }
  id = createRecipe(testAccountScope(), "R").id;
});
afterEach(async () => {
  vi.restoreAllMocks(); resetLane(); closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const add = (operation: string, parameters: Record<string, unknown>) => addStep(id, { operation, parameters }).id;
const buffer = (input: string, name: string, distance: unknown = 100) => add("buffer", { input, name, ...(distance === undefined ? {} : { distance }) });
const sql = (text: string, name: string) => add("sql_step", { sql: text, name });
const basis = () => ({ recipeId: id, expectedRevision: readDocumentRevision({ kind: "workflow", id })!.editRevision });
const plan = (extra: object = {}) => planCascade(testAccountScope(), { recipeId: id, ...extra });
const run = async (extra: object = {}) => {
  const started = await startCascade(testAccountScope(), { ...basis(), ...extra });
  await cascadeSettled(started.id);
  return readCascade(testAccountScope(), started.id);
};
const member = (r: CascadeRun, stepId: string) => r.members.find((m) => m.stepId === stepId)!;
const post = (body: unknown) => runsRoute(testAccountRequest(new Request(`http://instance.test/api/recipes/${id}/runs`, {
  method: "POST", headers: { "content-type": "application/json", "X-Edit-Revision": basis().expectedRevision! }, body: JSON.stringify(body) })), { params: Promise.resolve({ id }) });
const NOT_A_DISTANCE = "The distance must be a number of metres, more than 0.";

describe("a step that cannot run", () => {
  it("stops itself and what needs its result, and the rest runs", async () => {
    const wrong = buffer("stations", "wrong", -5);
    const needs = add("centroid", { input: "wrong", name: "needs" });
    const free = buffer("stops", "free");
    const planned = await plan();
    expect(planned.members.map((m) => m.stepId)).toEqual([wrong, needs, free]);
    expect(planned.steps).toEqual([
      { stepId: wrong, runs: false, changed: false, stoppedBy: "invalid_request", stoppedReason: NOT_A_DISTANCE },
      { stepId: needs, runs: false, changed: false, stoppedBy: wrong, stoppedReason: null },
      { stepId: free, runs: true, changed: false, stoppedBy: null, stoppedReason: null },
    ]);
    const ran = await run();
    expect(ran.outcome).toBe("partly_completed");
    expect(member(ran, wrong)).toMatchObject({ state: "not_run", jobId: null, stoppedBy: "invalid_request", stoppedReason: NOT_A_DISTANCE });
    expect(member(ran, needs)).toMatchObject({ state: "not_run", jobId: null, stoppedBy: wrong });
    expect(member(ran, free)).toMatchObject({ state: "succeeded", output: { name: "free" } });
    expect(listJobs({ subjectId: wrong })).toEqual([]);
  }, 120_000);

  it.each([["two statements", "SELECT 1; SELECT 2"], ["a statement that is no SELECT", "DELETE FROM stations"], ["text that is no SQL", "SELEC 1"]])(
    "is a query with %s as much as a wrong value", async (_, text) => {
      const wrong = sql(text, "wrong"), needs = sql("SELECT * FROM wrong", "needs"), free = sql("SELECT 1 AS n", "free");
      const ran = await run();
      expect(ran.members.map((m) => m.state)).toEqual(["not_run", "not_run", "succeeded"]);
      expect(member(ran, wrong)).toMatchObject({ stoppedReason: expect.stringMatching(/\w/) });
      expect(member(ran, needs)).toMatchObject({ stoppedBy: wrong });
      expect(member(ran, free).output!.name).toBe("free");
    }, 120_000);

  it("is known by its own settings while its input is still to be made", async () => {
    const first = buffer("stations", "first"), last = add("simplify", { input: "first", name: "last" }), late = sql("SELECT * FROM first", "late");
    const { steps } = await plan();
    expect(steps.map((s) => [s.stepId, s.runs, s.stoppedReason])).toEqual([
      [first, true, null], [last, false, "Choose a tolerance."], [late, true, null]]);
    expect((await run()).members.map((m) => m.state)).toEqual(["succeeded", "not_run", "succeeded"]);
  }, 120_000);

  it("is not a filter that looks for an empty text, in a run that makes its input and alone", async () => {
    const first = sql("SELECT name, '' AS note FROM stations", "first");
    const empty = add("filter_rows", { input: "first", field: "note", comparison: "equals", value: "", name: "empty" });
    expect((await plan()).steps.map((s) => [s.stepId, s.runs])).toEqual([[first, true], [empty, true]]);
    expect((await run()).members.map((m) => m.state)).toEqual(["succeeded", "succeeded"]);
    expect(getTableByName("empty")?.rowCount).toBe(2);
    expect((await run({ fromStepId: empty })).outcome).toBe("completed");
  }, 120_000);

  it("is one whose table was deleted, for a tool and for a query", async () => {
    const tool = buffer("stops", "by_tool"), query = sql("SELECT * FROM stops", "by_query"), free = buffer("stations", "free");
    deleteTable("stops");
    const { steps } = await plan();
    expect(steps.map((s) => s.runs)).toEqual([false, false, true]);
    for (const step of steps.slice(0, 2)) expect(step.stoppedReason).toContain(`"stops"`);
    const ran = await run();
    expect(ran.members.map((m) => [m.stepId, m.state])).toEqual([[tool, "not_run"], [query, "not_run"], [free, "succeeded"]]);
    expect(ran.members.map((m) => m.stoppedReason)).toEqual(steps.map((s) => s.stoppedReason));
  }, 120_000);

  it("is one that names a column its table does not have, or a name another table holds", async () => {
    const column = add("filter_rows", { input: "stations", field: "gone", comparison: "is_null", name: "by_column" });
    const query = sql("SELECT gone FROM stations", "by_query"), taken = buffer("stations", "stops"), free = buffer("stations", "free");
    const { steps } = await plan();
    expect(steps.map((s) => [s.stepId, s.runs])).toEqual([[column, false], [query, false], [taken, false], [free, true]]);
    expect(steps[2]).toMatchObject({ stoppedBy: "name_taken" });
    expect(listCascades(id)).toEqual([]);
  }, 120_000);

  it("starts nothing when it is every step, and names the first", async () => {
    buffer("stations", "roads", -5); add("simplify", { input: "stations", name: "other" });
    const said = { code: "no_step_can_run", status: 409, message: `No step can run, so nothing started. The first is "roads" (Buffer): ${NOT_A_DISTANCE}` };
    expect((await plan()).refusal).toMatchObject(said);
    await expect(startCascade(testAccountScope(), basis())).rejects.toMatchObject(said);
    expect([listCascades(id), listJobs()]).toEqual([[], []]);
  }, 120_000);
  it("says in plain words why a query cannot run, before the database's own", async () => {
    sql("SELECT severty FROM stations", "only");
    const { refusal } = await plan();
    expect(refusal?.message).toMatch(/^No step can run, so nothing started\. The first is "only" \(SQL step\): There is no column called “severty” in what this query reads\. .*Binder Error: /s);
  });

});

describe("a step that reads what the run makes and something else", () => {
  const words = async (extra: object = {}, who?: string) => (await planCascade(testAccountScope(undefined, who), { recipeId: id, ...extra })).steps.map((s) => [s.stepId, s.runs, s.stoppedReason]);

  it("does not run when the something else is not there, for a tool and for a query", async () => {
    const made = buffer("stations", "made");
    const tool = add("clip", { input: "made", clip: "gone", name: "by_tool" }), after = add("centroid", { input: "by_tool", name: "after" });
    const query = sql("WITH near AS (SELECT * FROM made) SELECT near.* FROM near, gone", "by_query"), alone = sql("SELECT * FROM gone", "alone");
    const [, clipped, , joined, said] = await words();
    expect(clipped).toEqual([tool, false, `The table "gone" is not available. It may have been deleted or renamed, or it is not shared with you. Choose another one.`]);
    expect(said[2]).toContain(`"gone"`);
    // The query says it in the words of one that reads nothing else.
    expect(joined).toEqual([query, false, said[2]]);
    const ran = await run();
    expect(ran.members.map((m) => [m.stepId, m.state, m.jobId === null])).toEqual([
      [made, "succeeded", false], [tool, "not_run", true], [after, "not_run", true], [query, "not_run", true], [alone, "not_run", true]]);
    expect(member(ran, after).stoppedBy).toBe(tool);
  }, 120_000);

  it("runs when it is there, also where the engine provides it", async () => {
    buffer("stations", "made");
    add("clip", { input: "made", clip: "made", name: "by_tool" });
    sql("SELECT made.* FROM made JOIN stops USING (name)", "joined");
    sql("SELECT made.name FROM made, information_schema.tables LIMIT 1", "listed");
    expect((await words()).map(([, runs, reason]) => [runs, reason])).toEqual([[true, null], [true, null], [true, null], [true, null]]);
    expect((await run()).outcome).toBe("completed");
  }, 120_000);

  // A dataset has one name and several ways to write it.
  it.each(["main.made", "memory.main.made", `"made"`, `Main."MADE"`, "OWN.made"])("takes %s for the result this run makes, beside its plain name and alone", async (written) => {
    const me = accountSqlNames([requireAccountScope(testAccountScope())]).values().next().value;
    const named = written.replace("OWN", me!);
    const made = buffer("stations", "made");
    const beside = add("clip", { input: "made", clip: named, name: "beside" }), alone = add("centroid", { input: named, name: "alone" });
    expect(await words()).toEqual([[made, true, null], [beside, true, null], [alone, true, null]]);
    // A step that waits for it does not run without it.
    editStep(made, { input: "gone", name: "made", distance: 100 });
    expect((await plan()).steps.map((step) => [step.runs, step.stoppedBy])).toEqual([[false, "not_found"], [false, made], [false, made]]);
    editStep(made, { input: "stations", name: "made", distance: 100 });
    expect((await run()).outcome).toBe("completed");
  }, 120_000);

  it("waits by such a name only for a step before it, so that two steps never wait for each other", async () => {
    const early = add("centroid", { input: "main.late", name: "early" }), late = add("centroid", { input: "main.early", name: "late" });
    expect((await plan()).steps.map((step) => [step.stepId, step.runs, step.stoppedBy])).toEqual([[early, false, "not_found"], [late, false, early]]);
  }, 60_000);

  it("does not run for somebody who may not read it, and tells them no more than that", async () => {
    const owner = requireAccountScope(testAccountScope());
    testAccountScope(undefined, "ben");
    shareProject(owner, "P", [["ben", "editor"]]);
    metadataDb().prepare("UPDATE recipes SET project_id = 'P' WHERE id = ?").run(id);
    sql("SELECT 1 AS n", "made");
    const query = sql("SELECT made.* FROM made, stations", "by_query"), alone = sql("SELECT * FROM stations", "alone");
    const [, joined, said] = await words({}, "ben");
    expect(joined).toEqual([query, false, said[2]]);
    expect(said).toEqual([alone, false, `The table "stations" is not available to you.`]);
    expect((await words()).map(([, runs]) => runs)).toEqual([true, true, true]);
  }, 120_000);

  it("does not run when the something else is a step's result that this run does not make and nobody has made", async () => {
    buffer("stops", "other");
    const from = buffer("stations", "made"), both = sql("SELECT made.* FROM made, other", "both");
    expect(await words({ fromStepId: from })).toEqual([[from, true, null], [both, false, expect.stringContaining(`"other"`)]]);
    expect((await words()).map(([, runs]) => runs)).toEqual([true, true, true]);
  }, 120_000);
});

describe("a query that names an earlier result by its owner", () => {
  it("runs after the step that makes it, also the first time", async () => {
    const me = accountSqlNames([requireAccountScope(testAccountScope())]).values().next().value;
    const first = sql("SELECT 1 AS n", "first"), second = sql(`SELECT n + 1 AS n FROM ${me}.first`, "second");
    expect((await plan()).steps.map((s) => [s.stepId, s.runs, s.stoppedReason])).toEqual([[first, true, null], [second, true, null]]);
    expect((await run()).outcome).toBe("completed");
    expect(getTableByName("second")?.rowCount).toBe(1);
  }, 120_000);

  it("does not run when that step does not", async () => {
    const me = accountSqlNames([requireAccountScope(testAccountScope())]).values().next().value;
    const wrong = buffer("stations", "wrong", -5), needs = sql(`SELECT * FROM ${me}.wrong`, "needs"), free = buffer("stops", "free");
    expect((await plan()).steps.map((s) => [s.stepId, s.runs, s.stoppedBy])).toEqual([[wrong, false, "invalid_request"], [needs, false, wrong], [free, true, null]]);
    expect((await run()).members.map((m) => m.state)).toEqual(["not_run", "not_run", "succeeded"]);
  }, 120_000);
});

describe("what the check does not know", () => {
  it("never stops a step because the check itself could not finish", async () => {
    const step = buffer("stations", "out");
    const real = admission.admitOwned;
    vi.spyOn(admission, "admitOwned").mockImplementationOnce(async () => { throw new ApiError("query_timeout", "Too slow.", 422); }).mockImplementation(real);
    expect((await plan()).steps).toEqual([expect.objectContaining({ stepId: step, runs: true, stoppedReason: null })]);
  }, 120_000);
});

describe("a run that was confirmed", () => {
  /** The stops once more, under another name. */
  const plant = (name: string) => {
    const row = { ...metadataDb().prepare("SELECT * FROM data_tables WHERE name = 'stops'").get() as object, id: `t-${name}`, name };
    metadataDb().prepare(`INSERT INTO data_tables (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
  };
  const drop = (name: string) => metadataDb().prepare("DELETE FROM data_tables WHERE id = ?").run(`t-${name}`);
  const CHANGED = { status: 409, code: "plan_changed" };
  const ask = async () => {
    const { plan } = await (await post({ plan: true })).json() as { plan: { members: string[]; steps: { stepId: string; runs: boolean }[] } };
    return { members: plan.members, stopped: plan.steps.filter((step) => !step.runs).map((step) => step.stepId) };
  };
  const answer = async (body: object) => { const response = await post(body); return { status: response.status, code: (await response.json()).error?.code }; };

  it("does not start when a step that could not run now would", async () => {
    const waits = buffer("roads", "waits"), free = buffer("stops", "free");
    const asked = await ask();
    expect(asked).toEqual({ members: [waits, free], stopped: [waits] });
    // The dataset it lacked is there again: nobody was asked about this step.
    plant("roads");
    expect(await answer(asked)).toEqual(CHANGED);
    expect([listCascades(id), listJobs()]).toEqual([[], []]);
    expect((await post(await ask())).status).toBe(202);
    await cascadeSettled(listCascades(id)[0].id);
  }, 120_000);

  it("does not start when a step that would run now cannot, and says why when no step can", async () => {
    plant("roads");
    const both = buffer("roads", "both"), free = buffer("stops", "free");
    const asked = await ask(), alone = { fromStepId: both, members: [both], stopped: [] };
    expect(asked).toEqual({ members: [both, free], stopped: [] });
    drop("roads");
    expect(await answer(asked)).toEqual(CHANGED);
    expect(await answer(alone)).toEqual({ status: 409, code: "no_step_can_run" });
    expect(listCascades(id)).toEqual([]);
    // A caller who did not say which steps it expects to run is not asked.
    expect((await post({ members: asked.members })).status).toBe(202);
    await cascadeSettled(listCascades(id)[0].id);
  }, 120_000);

  it("names steps of this workflow", async () => {
    buffer("stops", "free");
    for (const [stopped, status] of [[["nobody"], 404], ["free", 400], [[1], 400]] as const) expect((await post({ stopped })).status).toBe(status);
    expect(listCascades(id)).toEqual([]);
  });
});

describe("a step with a waiting change", () => {
  it("is said to run with it", async () => {
    const changed = buffer("stations", "changed"), same = buffer("stops", "same");
    await run();
    editStep(changed, { input: "stations", name: "changed", distance: 250 });
    expect((await plan()).steps.map((s) => [s.stepId, s.runs, s.changed])).toEqual([[changed, true, true], [same, true, false]]);
  }, 120_000);
});

describe("a step held back by whoever asks", () => {
  const HELD = "The change typed for this step is not saved. Open the step to see why, then run again.";
  it("does not run with its older settings, and stops only what needs it", async () => {
    const held = buffer("stations", "held"), needs = add("centroid", { input: "held", name: "needs" }), free = buffer("stops", "free");
    const body = { heldBack: [held] };
    const planned = await (await post({ plan: true, ...body })).json();
    expect(planned.plan.steps).toEqual([
      { stepId: held, runs: false, changed: false, stoppedBy: "held_back", stoppedReason: HELD },
      { stepId: needs, runs: false, changed: false, stoppedBy: held, stoppedReason: null },
      { stepId: free, runs: true, changed: false, stoppedBy: null, stoppedReason: null }]);
    const started = await post({ ...body, members: planned.plan.members });
    expect(started.status).toBe(202);
    const { run: { id: runId } } = await started.json();
    await cascadeSettled(runId);
    const ran = readCascade(testAccountScope(), runId);
    expect(member(ran, held)).toMatchObject({ state: "not_run", stoppedBy: "held_back", stoppedReason: HELD });
    expect(member(ran, needs)).toMatchObject({ state: "not_run", stoppedBy: held });
    expect(member(ran, free).state).toBe("succeeded");
    expect([getTableByName("held"), getTableByName("needs")]).toEqual([null, null]);
  }, 120_000);

  it("is refused by name when it is the only one, and must be a step of the workflow", async () => {
    const only = buffer("stations", "only");
    const planned = await (await post({ plan: true, heldBack: [only] })).json();
    const alone = await post({ heldBack: [only] });
    expect([alone.status, (await alone.json()).error]).toEqual([409, { code: "no_step_can_run", message: `No step can run, so nothing started. The first is "only" (Buffer): ${HELD}` }]);
    expect(planned.plan).toMatchObject({ members: [only], refusal: { code: "no_step_can_run", message: expect.stringContaining(HELD) } });
    for (const [heldBack, status] of [[["nobody"], 404], ["only", 400], [[1], 400]] as const) expect((await post({ heldBack })).status).toBe(status);
    expect(listCascades(id)).toEqual([]);
  }, 120_000);
});

describe("two starts that race", () => {
  /** A start prepares its steps before it asks for admission, which takes a slow machine longer than the second waitFor gives. */
  const REACHED = { timeout: 30_000 };
  it("yield one run and one refusal, also when the first run ends while the second is still being checked", async () => {
    sql("SELECT name FROM stations", "names");
    const admit = admission.admitOwned;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const checks = vi.spyOn(admission, "admitOwned").mockImplementationOnce(async (...asked) => { await held; return admit(...asked); });
    const second = startCascade(testAccountScope(), basis());
    const answer = expect(second).rejects.toMatchObject({ code: "run_in_flight", status: 409 });
    await vi.waitFor(() => expect(checks).toHaveBeenCalled(), REACHED);
    const first = await run();
    expect(first.outcome).toBe("completed");
    release();
    await answer;
    expect(listCascades(id).map((one) => one.id)).toEqual([first.id]);
    // Asked again, it runs.
    expect((await run()).outcome).toBe("completed");
  }, 120_000);

  it("do not hold back a run for one that was refused before it began", async () => {
    const step = sql("SELECT name FROM stations", "names");
    const wrong = buffer("stations", "wrong", -5);
    const admit = admission.admitOwned;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const checks = vi.spyOn(admission, "admitOwned").mockImplementationOnce(async (...asked) => { await held; return admit(...asked); });
    const second = startCascade(testAccountScope(), { ...basis(), fromStepId: step });
    await vi.waitFor(() => expect(checks).toHaveBeenCalled(), REACHED);
    await expect(startSingleRun(testAccountScope(), id, wrong, basis())).rejects.toBeInstanceOf(ApiError);
    release();
    const started = await second;
    await cascadeSettled(started.id);
    expect(readCascade(testAccountScope(), started.id).outcome).toBe("completed");
  }, 120_000);
});

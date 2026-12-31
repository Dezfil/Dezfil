import { afterEach, describe, expect, it } from "vitest";
import { DELETE as removeRoute, PATCH as editRoute } from "@/app/api/recipes/[id]/steps/[stepId]/route";
import { POST as restoreRoute } from "@/app/api/recipes/[id]/steps/[stepId]/restore/route";
import { fileRecipe } from "@/lib/metadata/owned-projects";
import { addStep, reorderSteps } from "@/lib/metadata/owned-recipes";
import { removeProjectPerson, setProjectPerson } from "@/lib/metadata/project-people";
import * as recipes from "@/lib/metadata/recipes";
import { forgetRemovedSteps, REMOVED_STEP_MAX_BYTES } from "@/lib/metadata/removed-steps";
import { deleteTable } from "@/lib/metadata/tables";
import { testAccountRequest } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import { cascadeSettled, planCascade } from "./cascade";
import { laneSettled } from "./lane";
import { readLayout, writeLayout } from "./recipe-layout";
import { readRecipe } from "./recipe-view";
import { runBasisFixture } from "./run-basis-fixture";

/**
 * A removed step brought back: its settings, a change that waits, its place,
 * its position and its connections, and per person the result they had, while
 * that result is still theirs and nobody else's. Whatever cannot come back
 * whole comes back without its result, and no table and no other step changes.
 *
 * The workflow is first, then second reading first, then third reading
 * second; the owner's account is "runner", and "ben" may edit it too.
 */
const f = runBasisFixture();
afterEach(() => { restored = null; });

interface Restored { removed: string; name: string | null; renamedFrom: string | null; output: string; readers: { id: string; label: string; name: string | null }[]; message: string }
interface Answer { editRevision: string; step: { id: string }; restored: Restored }
let restored: Restored | null = null;

const call = (route: typeof removeRoute, method: string, stepId: string, account: string, revision: string) => route(
  testAccountRequest(new Request(`http://instance.test/api/recipes/${f.id}/steps/${stepId}`, { method, headers: { "X-Edit-Revision": revision } }), undefined, account),
  { params: Promise.resolve({ id: f.id, stepId }) });
const now = () => f.facts().editRevision!;
const remove = async (stepId: string, account = "runner") => { expect((await call(removeRoute, "DELETE", stepId, account, now())).status).toBe(200); };
const ask = (stepId: string, account = "runner", revision = now()) => call(restoreRoute, "POST", stepId, account, revision);
const restore = async (stepId: string, account = "runner") => {
  const response = await ask(stepId, account), body = await response.json() as Answer;
  expect(response.status, JSON.stringify(body)).toBe(201);
  expect(body.editRevision).toBe(now());
  restored = body.restored;
  return body.step.id;
};
const failure = async (response: Response) => ({ status: response.status, code: (await response.json() as { error: { code: string } }).error.code });
const db = () => f.db();
const third = () => recipes.listSteps(f.id).find((step) => step.parameters.name === "third")!;
const names = () => recipes.listSteps(f.id).map((step) => step.parameters.name);
const table = (name: string, owner = "runner") =>
  db().prepare("SELECT id, name, file, owner_id FROM data_tables WHERE name = ? AND owner_id = ?").get(name, owner) as { id: string; file: string } | undefined;
const tables = () => db().prepare("SELECT * FROM data_tables ORDER BY id").all();
const run = async (account = "runner") => expect((await f.settle((await f.start(account)).id)).outcome).toBe("completed");
const share = (role: "editor" | "viewer" = "editor", ...others: string[]) => {
  for (const account of ["ben", ...others]) f.scope(account);
  shareProject("runner", "p", [["ben", role], ...others.map((account): [string, "editor"] => [account, "editor"])]);
  fileRecipe(f.scope(), f.id, "p", undefined, f.basis());
};
const plant = (id: string, name: string, owner = "runner") =>
  db().prepare("INSERT INTO data_tables (id, name, format, file, row_count, created_at, owner_id) VALUES (?, ?, 'geoparquet', ?, 1, '2026-01-01', ?)")
    .run(id, name, `tables/${id}.parquet`, owner);
const addThird = () => addStep(f.scope(), f.id, { operation: "sql_step", parameters: { sql: "SELECT n FROM second", name: "third" } }, undefined, f.basis());

/** The workflow as one person sees it, without what a new identity and the
 * time of the change make different. */
async function seen(account: string) {
  const { steps } = await readRecipe(f.scope(account), f.id);
  const place = new Map(steps.map(({ step }, index) => [step.id, index]));
  return steps.map(({ step, condition, output, otherOutputs, edges, reads }) => ({
    ordinal: step.ordinal, operation: step.operation, parameters: step.parameters, proposed: step.proposedParameters,
    origin: step.origin, proposedOrigin: step.proposedOrigin, table: step.outputTableId, name: step.outputTableName, lastSuccessAt: step.lastSuccessAt,
    conditions: condition.conditions, causes: condition.causes.map((cause) => ({ ...cause, id: undefined })), output, otherOutputs, reads,
    edges: edges.map((edge) => ({ ...edge, id: undefined, stepId: place.get(edge.stepId) })),
  }));
}

describe("a step that comes back whole", () => {
  it("has its settings, its waiting change, its place, its position and both people's results", async () => {
    addThird(); share();
    await run(); await run("ben");
    f.edit(f.second, 7, { note: "from a map" });
    const spot = { x: 320, y: 40 };
    writeLayout(f.scope(), f.id, { steps: { [f.first]: { x: 0, y: 0 }, [f.second]: spot }, sources: {}, notes: [] }, undefined, f.basis());
    const before = { runner: await seen("runner"), ben: await seen("ben"), tables: tables() };
    expect(before.ben[1].table).not.toBe(before.runner[1].table);

    await remove(f.second);
    expect(names()).toEqual(["first", "third"]);
    const back = await restore(f.second);

    expect(back).not.toBe(f.second);
    expect({ runner: await seen("runner"), ben: await seen("ben"), tables: tables() }).toEqual(before);
    expect(readLayout(f.scope(), f.id).document.steps).toEqual({ [f.first]: { x: 0, y: 0 }, [back]: spot });
    expect(restored).toMatchObject({ removed: f.second, name: "second", renamedFrom: null, output: "back", readers: [] });
    // The table is the step's own again: the next run replaces it.
    const id = table("second")!.id;
    await run();
    expect(table("second")!.id).toBe(id);
    expect(f.step(back).proposedParameters).toBeNull();
  }, 60_000);

  it("is judged by what its input holds now", async () => {
    await run();
    await remove(f.second);
    db().prepare("UPDATE data_tables SET file = 'tables/newer.parquet' WHERE name = 'first'").run();
    await restore(f.second);
    expect((await seen("runner"))[1]).toMatchObject({ conditions: ["stale"], causes: [expect.objectContaining({})] });
  });

  it("that had not run yet has its settings, name and place again", async () => {
    const before = await seen("runner");
    await remove(f.first);
    await restore(f.first);
    expect(await seen("runner")).toEqual(before);
    expect(restored).toMatchObject({ name: "first", renamedFrom: null, output: "none" });
  });

  it("comes back once: the second request answers the step that is there", async () => {
    await run();
    await remove(f.second);
    const asked = now(), back = await restore(f.second), told = restored;
    // Sent again as it was, its answer lost, or from the version since.
    for (const revision of [asked, now()]) {
      const again = await ask(f.second, "runner", revision);
      expect(again.status).toBe(200);
      expect(await again.json()).toMatchObject({ editRevision: now(), step: { id: back }, restored: told });
    }
    expect(names()).toEqual(["first", "second"]);
    // Another change since is not handed over with it.
    addThird();
    expect(await failure(await ask(f.second, "runner", asked))).toEqual({ status: 409, code: "stale_revision" });
    await remove(third().id);
    // Removed again, the newer record is the one that brings it back.
    await remove(back);
    expect(await failure(await ask(f.second))).toEqual({ status: 404, code: "removed_step_gone" });
    await restore(back);
    expect(names()).toEqual(["first", "second"]);
    expect(restored?.output).toBe("back");
  });

  it("is not touched by a run of the removed step that is still under way", async () => {
    await run();
    const table1 = table("first")!, held = f.hold(), running = await f.start();
    await held.reached();
    await remove(f.first);
    const back = await restore(f.first), step = f.step(back);
    held.release();
    await cascadeSettled(running.id); await laneSettled();
    expect(f.step(back)).toEqual(step);
    expect(table("first")).toEqual(table1);
    expect(db().prepare("SELECT COUNT(*) AS n FROM step_runner_outputs WHERE step_id = ? AND run_id = ?").get(back, running.id)).toEqual({ n: 0 });
  });
});

describe("a step whose result cannot come back", () => {
  const settled = async () => { addThird(); await run(); f.edit(f.second, 7); await remove(f.second); };
  const neverRun = { table: null, conditions: ["never_run"], parameters: expect.objectContaining({ sql: "SELECT n FROM first" }), proposed: expect.objectContaining({ sql: "SELECT n + 7 AS n FROM first" }) };

  it("has not run, under its name, when the table was deleted", async () => {
    await settled();
    deleteTable("second");
    await restore(f.second);
    expect((await seen("runner"))[1]).toMatchObject({ ...neverRun, parameters: { name: "second" } });
    expect(restored).toMatchObject({ name: "second", renamedFrom: null, output: "deleted" });
    expect(restored?.message).toContain("was deleted");
  });

  it("has not run, under its name, when the table is somebody else's now", async () => {
    await settled();
    f.scope("ben");
    db().exec("DROP TRIGGER data_tables_owner_immutable");
    db().prepare("UPDATE data_tables SET owner_id = 'ben' WHERE name = 'second'").run();
    const before = tables();
    await restore(f.second);
    expect((await seen("runner"))[1]).toMatchObject({ ...neverRun, parameters: { name: "second" } });
    expect(restored).toMatchObject({ name: "second", renamedFrom: null, output: "lost" });
    expect(tables()).toEqual(before);
  });

  it.each([
    ["another step claims the table", () => {
      const other = recipes.createRecipe(f.scope(), "Other").id;
      const step = recipes.addStep(other, { operation: "sql_step", parameters: { sql: "SELECT 1", name: "elsewhere" } });
      recipes.recordOutput(step.id, { id: table("second")!.id, name: "second" }, "2026-01-01T00:00:00.000Z");
    }, "lost"],
    ["a new table has taken the name", () => { deleteTable("second"); plant("newcomer", "second"); }, "deleted"],
  ] as const)("comes back under a free name when %s", async (_case, meanwhile, output) => {
    await settled();
    // One step already reads the next name along: giving it to the step
    // that comes back would change what that one reads.
    addStep(f.scope(), f.id, { operation: "sql_step", parameters: { sql: "SELECT * FROM second_2", name: "fourth" } }, undefined, f.basis());
    meanwhile();
    const before = tables(), others = recipes.listSteps(f.id).map((step) => step.parameters);
    const back = await restore(f.second);
    expect((await seen("runner"))[1]).toMatchObject({ ...neverRun, ordinal: 1, parameters: { name: "second_3" }, proposed: { name: "second_3" } });
    expect(tables()).toEqual(before);
    expect(recipes.listSteps(f.id).filter((step) => step.id !== back).map((step) => step.parameters)).toEqual(others);
    expect(restored).toMatchObject({ name: "second_3", renamedFrom: "second", output, readers: [{ id: third().id, name: "third" }] });
    expect(restored?.message).toMatch(/second_3.*"second".*third/s);
    // Its next run lands beside the table that holds the old name.
    await f.settle((await f.start()).id);
    expect(table("second_3")).toBeDefined();
    expect(tables()).toEqual(expect.arrayContaining(before.filter((row) => (row as { name: string }).name === "second")));
  });

  it("comes back under a free name when another step of the workflow has taken the name", async () => {
    await remove(f.second);
    addStep(f.scope(), f.id, { operation: "sql_step", parameters: { sql: "SELECT 5 AS n", name: "second" } }, undefined, f.basis());
    await restore(f.second);
    expect(names()).toEqual(["first", "second_2", "second"]);
    expect(restored).toMatchObject({ name: "second_2", renamedFrom: "second", output: "none" });
  });

  it("gives one person their result back when only the other's is gone", async () => {
    share(); await run(); await run("ben");
    const bens = table("second", "ben")!;
    await remove(f.second);
    db().prepare("DELETE FROM data_tables WHERE name = 'second' AND owner_id = 'runner'").run();
    const back = await restore(f.second);
    expect(restored).toMatchObject({ name: "second", output: "deleted" });
    expect((await seen("ben"))[1]).toMatchObject({ table: bens.id, conditions: ["current"] });
    expect(db().prepare("SELECT runner_id FROM step_runner_outputs WHERE step_id = ?").all(back)).toEqual([{ runner_id: "ben" }]);
  });
});

describe("the name of a step that others have results of", () => {
  it("stays, with everybody's results, when the person who brings it back has a dataset of that name", async () => {
    share("editor", "carla");
    await run(); await run("ben");
    plant("carlas", "second", "carla");
    const all = async () => ({ runner: await seen("runner"), ben: await seen("ben"), carla: await seen("carla"), tables: tables() });
    const before = await all();
    await remove(f.second, "carla");
    await restore(f.second, "carla");
    expect(restored).toMatchObject({ name: "second", renamedFrom: null, output: "back" });
    expect(await all()).toEqual(before);
  }, 60_000);

  it("is a free one all the same when the workflow's home has another dataset of that name, or nobody has a result", async () => {
    share("editor", "carla");
    await run("ben");
    plant("anns", "second");
    await remove(f.second, "ben");
    await restore(f.second, "ben");
    expect(restored).toMatchObject({ name: "second_2", renamedFrom: "second", output: "lost" });
    plant("carlas", "first", "carla");
    db().prepare("DELETE FROM data_tables WHERE name = 'first' AND owner_id = 'ben'").run();
    await remove(f.first, "carla");
    await restore(f.first, "carla");
    expect(restored).toMatchObject({ name: "first_2", renamedFrom: "first" });
  }, 60_000);
});

describe("the record of a step that is back", () => {
  const LONG = "n".repeat(140_000);
  const bytes = () => (db().prepare("SELECT * FROM removed_steps").all() as Record<string, string | number | null>[])
    .flatMap((row) => Object.values(row)).reduce<number>((sum, value) => sum + Buffer.byteLength(String(value ?? "")), 0);

  it.each([
    ["a step that reads it has a very long name", () => {
      addStep(f.scope(), f.id, { operation: "sql_step", parameters: { sql: "SELECT n FROM second", name: LONG } }, undefined, f.basis());
    }],
    ["its own name is very long", () => { recipes.editStep(f.second, { sql: "SELECT n FROM first", name: LONG }); }],
  ])("stays within its limit when %s, and still answers the request sent again", async (_case, long) => {
    long();
    const { name } = f.step(f.second).parameters;
    await remove(f.second);
    addStep(f.scope(), f.id, { operation: "sql_step", parameters: { sql: "SELECT 5 AS n", name } }, undefined, f.basis());
    const asked = now(), back = await restore(f.second), told = restored;
    expect(told).toMatchObject({ name: `${name}_2`, renamedFrom: name });
    expect(bytes()).toBeLessThanOrEqual(REMOVED_STEP_MAX_BYTES);
    const again = await ask(f.second, "runner", asked);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ step: { id: back }, restored: told });
  }, 60_000);
});

describe("the place in the order", () => {
  it("is the former one, or the nearest that keeps every step after what it reads", async () => {
    addThird();
    await remove(f.second);
    // With second away, third may stand before first.
    reorderSteps(f.scope(), f.id, [third().id, f.first], undefined, f.basis());
    await restore(f.second);
    expect(names()).toEqual(["first", "second", "third"]);
  });

  it("does not close a circle: the step then takes a free name", async () => {
    await run();
    await remove(f.second);
    recipes.editStep(f.first, { sql: "SELECT n FROM second", name: "first" });
    await restore(f.second);
    expect(names()).toEqual(["first", "second_2"]);
    expect(restored).toMatchObject({ renamedFrom: "second", readers: [{ id: f.first }] });
  });
});

describe("who may bring a step back", () => {
  it("is held to the version, the right to edit, and the record of the removal", async () => {
    share("viewer");
    const old = now();
    await remove(f.second);
    const before = recipes.listSteps(f.id);
    expect(await failure(await ask(f.second, "runner", old))).toEqual({ status: 409, code: "stale_revision" });
    expect((await failure(await ask(f.second, "ben"))).status).toBe(403);
    f.scope("stranger");
    expect((await failure(await ask(f.second, "stranger"))).status).toBe(404);
    expect(await failure(await ask(f.first))).toEqual({ status: 404, code: "removed_step_gone" });
    expect(recipes.listSteps(f.id)).toEqual(before);
    forgetRemovedSteps(f.id);
    expect(await failure(await ask(f.second))).toEqual({ status: 404, code: "removed_step_gone" });
  });

  // The settings of a removed step are no longer in the workflow, so the right
  // to edit what is there now does not open them. Its id stands in the list of
  // runs, for everybody.
  const role = (account: string, as: "editor" | "viewer") => { f.scope(account); setProjectPerson(f.scope(), "p", account, as); };
  const refused = async (stepId: string, account: string) => {
    const response = await ask(stepId, account);
    return { status: response.status, body: await response.json() as unknown };
  };
  it.each<[string, () => void, () => void]>([
    ["came to the project after the removal", () => share("editor"), () => role("carla", "editor")],
    ["could edit at the removal, which somebody else made", () => share("editor", "carla"), () => undefined],
    ["could only view then and may edit now", () => { share("editor"); role("carla", "viewer"); }, () => role("carla", "editor")],
  ])("is refused to an editor who %s, in the words for a step that never was", async (_case, before, after) => {
    before();
    f.edit(f.second, 7);
    await remove(f.second, "ben");
    after();
    const steps = recipes.listSteps(f.id), never = await refused("no-such-step", "carla");
    expect(never).toMatchObject({ status: 404, body: { error: { code: "removed_step_gone" } } });
    expect(await refused(f.second, "carla")).toEqual(never);
    expect(recipes.listSteps(f.id)).toEqual(steps);
    // Nor do they learn which step it is once it is back.
    await restore(f.second, "ben");
    expect(await refused(f.second, "carla")).toEqual(never);
  });

  it("is given to the workflow's owner, whoever removed the step, and the answer does not say who did", async () => {
    share(); await run();
    const before = await seen("runner");
    await remove(f.second, "ben");
    await restore(f.second);
    expect(await seen("runner")).toEqual(before);
    expect(Object.keys(restored!).sort()).toEqual(["message", "name", "output", "readers", "removed", "renamedFrom"]);
  });

  it("is taken from the person who removed the step with their right to edit, and comes back with it", async () => {
    share();
    await remove(f.second, "ben");
    const steps = recipes.listSteps(f.id);
    role("ben", "viewer");
    expect((await failure(await ask(f.second, "ben"))).status).toBe(403);
    removeProjectPerson(f.scope(), "p", "ben");
    expect((await failure(await ask(f.second, "ben"))).status).toBe(404);
    expect(recipes.listSteps(f.id)).toEqual(steps);
    role("ben", "editor");
    await restore(f.second, "ben");
    expect(names()).toEqual(["first", "second"]);
  });
});

/**
 * What a removal took out of a workflow was in it before: bringing it back
 * lodges nothing new, so its settings are not asked about again, whoever
 * brings it. A run still checks what the person who starts it may read.
 */
describe("the settings of a step that comes back to somebody who may edit", () => {
  it("are taken as they were, so that two removals that hung together come back one after the other", async () => {
    share();
    const before = await seen("ben");
    await remove(f.first, "ben");
    await remove(f.second, "ben");
    await restore(f.second, "ben");
    await restore(f.first, "ben");
    expect(await seen("ben")).toEqual(before);
    expect((await f.settle((await f.start("ben")).id)).outcome).toBe("completed");
  });

  const reading = (from: string) => recipes.editStep(f.second, { sql: `SELECT * FROM ${from}`, name: "second" });
  const drop = (id: string) => db().prepare("DELETE FROM data_tables WHERE id = ?").run(id);
  it.each<[string, () => Promise<unknown> | void, (() => unknown)?]>([
    ["read a dataset only the owner reaches", () => { plant("private", "private_roads"); reading("private_roads"); }],
    ["read a dataset that is gone by now", () => { plant("roads", "roads"); reading("roads"); }, () => drop("roads")],
    ["read what is called like a dataset of that person's own", () => remove(f.first), () => plant("bens", "first", "ben")],
    ["read nothing that is missing, and only those of its last run do", async () => {
      await run();
      recipes.editStep(f.second, { sql: "SELECT 7 AS n", name: "second" });
      await remove(f.first);
    }, () => deleteTable("first")],
  ])("come back also when they %s", async (_case, before, meanwhile) => {
    share();
    await before();
    const { parameters, proposedParameters } = f.step(f.second);
    await remove(f.second, "ben");
    meanwhile?.();
    const back = await restore(f.second, "ben");
    expect(f.step(back)).toMatchObject({ parameters, proposedParameters });
  });

  it("give them no more to read: their run is refused for the owner's dataset in the same words as before", async () => {
    share(); plant("private", "private_roads"); reading("private_roads");
    const told = async (stepId: string) => (await planCascade(f.scope("ben"), { recipeId: f.id })).steps.find((step) => step.stepId === stepId);
    const before = await told(f.second);
    expect(before).toMatchObject({ runs: false, stoppedReason: expect.stringMatching(/\w/) });
    await remove(f.second, "ben");
    const back = await restore(f.second, "ben");
    expect(await told(back)).toEqual({ ...before, stepId: back });
    const ran = await f.settle((await f.start("ben")).id);
    expect(ran.members.find((member) => member.stepId === back)).toMatchObject({ state: "not_run", jobId: null, stoppedReason: before?.stoppedReason });
    expect(table("second", "ben")).toBeUndefined();
    // Settings of their own that read it are refused, as ever.
    expect((await failure(await editRoute(testAccountRequest(new Request(`http://instance.test/api/recipes/${f.id}/steps/${back}`, {
      method: "PATCH", headers: { "content-type": "application/json", "X-Edit-Revision": now() }, body: JSON.stringify({ parameters: { sql: "SELECT 1 FROM private_roads", name: "second" } }),
    }), undefined, "ben"), { params: Promise.resolve({ id: f.id, stepId: back }) }))).status).toBe(400);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTools } from "@/lib/tools/tools";
import { drawnMap, point, square, type DrawnMap, type Way } from "@/lib/test-support/drawn-map";

/** An undo or redo takes back the step the caller means, or nothing at all. */

let on: DrawnMap;
beforeEach(async () => { on = await drawnMap(); });
afterEach(async () => { vi.restoreAllMocks(); await on.close(); });

const all = async (table: string) => ({ shapes: await on.shapes("ada", table), steps: on.steps(), cursor: on.cursor(), revision: on.revision() });
const next = async (way: Way) => (await on.history("ada"))[`${way}Target`]!.steps[0].id;

describe("a drawn shape's step", () => {
  it("has to be named, for undo and for redo", async () => {
    const { table } = (await on.draw("ada", square(13))).body;
    for (const way of ["undo", "redo"] as const) {
      const before = await all(table);
      expect(before.shapes).toHaveLength(way === "undo" ? 1 : 0);
      expect(await on.replay("ada", way, { step: null })).toMatchObject({ status: 400, body: { error: { code: "invalid_request",
        message: "The next change is a drawn shape. Read the map's history and send the id of that step in X-History-Step." } } });
      expect(await all(table)).toEqual(before);
      expect((await on.replay("ada", way)).status).toBe(200);
      expect(await on.shapes("ada", table)).toHaveLength(way === "undo" ? 0 : 1);
    }
  });

  it("is taken back once, however often it is asked for, and never the one below it", async () => {
    const first = (await on.draw("ada", square(13))).body;
    const second = (await on.add("ada", first.table, point(14))).body;
    const third = (await on.add("ada", first.table, point(15))).body;
    expect(await on.shapes("ada", first.table)).toHaveLength(3);
    const step = third.historyStep!.id;
    const twice = await Promise.all([on.replay("ada", "undo", { step }), on.replay("ada", "undo", { step })]);
    expect(twice.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(twice.find(({ status }) => status === 409)!.body.error!.code).toBe("history_changed");
    expect((await on.shapes("ada", first.table)).map(({ id }) => id)).toEqual([first.featureId, second.featureId]);
    // The next one goes by its own name.
    expect((await on.replay("ada", "undo", { step: second.historyStep!.id })).status).toBe(200);
    expect((await on.shapes("ada", first.table)).map(({ id }) => id)).toEqual([first.featureId]);
  });

  it("stays where it is when another shape was drawn since", async () => {
    const drawn = (await on.draw("ada", square(13))).body;
    const step = await next("undo"), revision = on.revision();
    // Drawing does not move the revision: only the name tells the two apart.
    expect((await on.add("ada", drawn.table, point(14))).status).toBe(201);
    expect(on.revision()).toBe(revision);
    const before = await all(drawn.table);
    expect(await on.replay("ada", "undo", { step })).toMatchObject({ status: 409, body: { error: { code: "history_changed",
      message: "The map's history or the drawing changed since you read it. Nothing was undone or redone. Read the map's history again." } } });
    expect(await all(drawn.table)).toEqual(before);
    expect(before.shapes).toHaveLength(2);
  });
});

describe("any other step", () => {
  it("needs no name, and is held to one that is given", async () => {
    await on.rename("ada", "First");
    const drawn = (await on.draw("ada", square(13))).body;
    const named = await next("undo");
    await on.replay("ada", "undo");
    const before = await all(drawn.table);
    expect(before.shapes).toEqual([]);
    // The shape is gone and the rename comes next: the caller meant the shape.
    expect(await on.replay("ada", "undo", { step: named })).toMatchObject({ status: 409, body: { error: { code: "history_changed" } } });
    expect(await all(drawn.table)).toEqual(before);
    expect(await on.replay("ada", "undo", { step: null })).toMatchObject({ status: 200, body: { name: "Survey" } });
    expect(await on.replay("ada", "undo", { step: named })).toMatchObject({ status: 409, body: { error: { code: "history_changed" } } });
    expect(await on.replay("ada", "undo", { step: null })).toMatchObject({ status: 409, body: { error: { message: "Nothing to undo." } } });
    expect(await on.replay("ada", "redo", { step: null })).toMatchObject({ status: 200, body: { name: "First" } });
    await on.replay("ada", "undo");
    expect(await on.replay("ada", "redo", { step: await next("redo") })).toMatchObject({ status: 200, body: { name: "First" } });
  });
});

it("the name is looked at last: the right to change the map first, then its revision", async () => {
  const drawn = (await on.draw("ada", square(13))).body;
  const before = await all(drawn.table), step = crypto.randomUUID(), revision = "0".repeat(32);
  expect((await on.replay("vi", "undo", { step, revision })).status).toBe(403);
  expect(await on.replay("ada", "undo", { step, revision })).toMatchObject({ status: 409, body: { error: { code: "stale_revision" } } });
  expect(await on.replay("ada", "undo", { step })).toMatchObject({ status: 409, body: { error: { code: "history_changed" } } });
  expect(await all(drawn.table)).toEqual(before);
});

it("a tool names it as an argument", () => {
  for (const name of ["undo_change", "redo_change"]) {
    const tool = buildTools().find((candidate) => candidate.name === name)!;
    expect(tool.inputSchema.properties).toHaveProperty("step");
    expect(tool.inputSchema.required).not.toContain("step");
    expect(tool.headerParams).toContainEqual({ name: "X-History-Step", argument: "step" });
  }
});

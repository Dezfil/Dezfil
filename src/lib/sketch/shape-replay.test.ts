import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { metadataDb } from "@/lib/metadata/db";
import { drawnMap, point, square, type DrawnMap, type Drawn, type Way } from "@/lib/test-support/drawn-map";

/** Undo and Redo give a drawn shape back exactly, through the map's own two. */

let on: DrawnMap;
beforeEach(async () => { on = await drawnMap(); });
afterEach(async () => { vi.restoreAllMocks(); await on.close(); });

const ok = async (way: Way, account = "ada") => {
  const answer = await on.replay(account, way);
  expect(answer).toMatchObject({ status: 200 });
  return answer.body;
};
/** What a drawn shape belongs to: its layer and its table, by identity. */
const homes = ({ layerId, tableId }: Drawn) => ({
  layer: metadataDb().prepare("SELECT * FROM layers WHERE id = ?").get(layerId),
  table: metadataDb().prepare("SELECT id, name, owner_id, source, source_params FROM data_tables WHERE id = ?").get(tableId),
});

describe("taking back a drawn shape", () => {
  it("gives back drawing, deleting and moving a corner one by one, exactly, and does them again", async () => {
    const drawn = (await on.draw("ada", square(13.123456789012345))).body;
    const { table } = drawn;
    const states = [await on.shapes("ada", table)];
    const change = async (work: () => Promise<{ status: number }>) => {
      expect((await work()).status).toBeLessThan(300);
      states.push(await on.shapes("ada", table));
    };
    await change(() => on.add("ada", table, { kind: "line", geometry: { type: "LineString", coordinates: [[1, 2], [3.000000000000004, 4]] } }));
    await change(() => on.add("ada", table, point(15)));
    await change(() => on.erase("ada", table, states[2][1].id));
    await change(() => on.move("ada", table, states[0][0].id, 2, [13.9, 52.900000000000006]));
    expect(states.map((shapes) => shapes.length)).toEqual([1, 2, 3, 2, 2]);
    expect(new Set(states.map((shapes) => JSON.stringify(shapes))).size).toBe(5);
    const home = homes(drawn), revision = on.revision();

    for (const state of [3, 2, 1, 0]) {
      const { history } = await ok("undo");
      expect(await on.shapes("ada", table)).toEqual(states[state]);
      expect(on.table(drawn.tableId)!.row_count).toBe(states[state].length);
      expect(history).toMatchObject({ canUndo: true, canRedo: true });
    }
    for (const state of [1, 2, 3, 4]) {
      await ok("redo");
      expect(await on.shapes("ada", table)).toEqual(states[state]);
    }
    expect(await on.history("ada")).toMatchObject({ canUndo: true, canRedo: false });
    // The shapes changed; the map, its layer and the dataset are the same.
    expect(homes(drawn)).toEqual(home);
    expect(on.revision()).toBe(revision);
    expect(on.steps()).toHaveLength(5);
  });

  it("leaves the empty layer when the first shape is taken back, and draws on in it", async () => {
    const drawn = (await on.draw("ada", square(13))).body;
    const first = await on.shapes("ada", drawn.table), home = homes(drawn);
    const answer = await ok("undo");
    expect(await on.shapes("ada", drawn.table)).toEqual([]);
    expect(homes(drawn)).toEqual(home);
    expect(answer).toMatchObject({ layers: [{ id: drawn.layerId }], history: { canUndo: false, canRedo: true } });
    await ok("redo");
    expect(await on.shapes("ada", drawn.table)).toEqual(first);
    await ok("undo");
    expect((await on.add("ada", drawn.table, point(14))).status).toBe(201);
    expect(await on.shapes("ada", drawn.table)).toHaveLength(1);
    expect(await on.history("ada")).toMatchObject({ canUndo: true, canRedo: false });
  });

  it("stands in one line with the map's other changes", async () => {
    await on.rename("ada", "Renamed");
    const drawn = (await on.draw("ada", square(13))).body;
    expect(await on.shapes("ada", drawn.table)).toHaveLength(1);
    expect(await ok("undo")).toMatchObject({ name: "Renamed" });
    expect(await on.shapes("ada", drawn.table)).toEqual([]);
    expect(await ok("undo")).toMatchObject({ name: "Survey", history: { canUndo: false } });
    expect(await ok("redo")).toMatchObject({ name: "Renamed" });
    await ok("redo");
    expect(await on.shapes("ada", drawn.table)).toHaveLength(1);
  });

  it("is told apart in the history: the layer by its name, the shape by its identity", async () => {
    const drawn = (await on.draw("ada", square(13))).body;
    const { undoTarget } = await on.history("ada");
    expect(undoTarget).toEqual({ eligible: true, reason: null, steps: [{ id: drawn.historyStep!.id, scope: "shape", op: "add",
      targetId: drawn.layerId, name: drawn.layerName, featureId: drawn.featureId, author: { name: "ada", sqlName: "ada" }, createdAt: expect.any(String),
      drawing: { tableId: drawn.drawing.tableId, version: drawn.drawing.version } }] });
  });
});

describe("shapes of two people on one map", () => {
  async function both() {
    const hers = (await on.draw("ada", square(10))).body;
    const his = (await on.draw("bob", square(20))).body;
    return { hers, his };
  }
  const everything = async ({ hers, his }: Awaited<ReturnType<typeof both>>) => ({
    hers: await on.shapes("ada", hers.table), his: await on.shapes("bob", his.table), steps: on.steps(), cursor: on.cursor(), revision: on.revision(),
  });

  it.each([["ada", "bob", "Bob"], ["bob", "ada", "Ada"]])("%s can take back their own newest shape and never one of %s", async (me, other, name) => {
    metadataDb().exec("UPDATE accounts SET name = 'Bob Bird' WHERE id = 'bob'; UPDATE accounts SET name = 'Ada Ant' WHERE id = 'ada'");
    const mine = (await on.draw(me, square(10))).body, theirs = (await on.draw(other, square(20))).body;
    const both = async () => [await on.shapes(me, mine.table), await on.shapes(other, theirs.table), on.steps(), on.cursor()];
    const before = await both();
    const reason = `Only ${name} can change these shapes.`;
    expect((await on.history(me)).undoTarget).toMatchObject({ eligible: false, reason, steps: [{ scope: "shape", author: { name: expect.stringContaining(name) } }] });
    expect(await on.replay(me, "undo")).toMatchObject({ status: 403, body: { error: { code: "forbidden", message: reason } } });
    expect(await both()).toEqual(before);
    // The one who drew it can, and then it is the first person's turn.
    await ok("undo", other);
    expect(await on.shapes(other, theirs.table)).toEqual([]);
    expect((await on.history(me)).redoTarget).toMatchObject({ eligible: false, reason });
    expect((await on.replay(me, "redo")).status).toBe(403);
    await ok("undo", me);
    expect(await on.shapes(me, mine.table)).toEqual([]);
  });

  it("stops at another's shape without skipping it, while the map can still be changed", async () => {
    const drawn = await both(), before = await everything(drawn);
    expect((await on.replay("ada", "undo")).status).toBe(403);
    expect(await everything(drawn)).toEqual(before);
    expect((await on.rename("ada", "Still mine")).status).toBe(200);
    expect(await ok("undo")).toMatchObject({ name: "Survey" });
    expect((await on.replay("ada", "undo")).status).toBe(403);
    expect(await on.shapes("ada", drawn.hers.table)).toEqual(before.hers);
  });

  it("names the drawer to someone who does not reach the drawing, who is on the step already", async () => {
    const { his } = await both();
    metadataDb().prepare("DELETE FROM project_datasets WHERE table_id = ?").run(his.tableId);
    expect((await on.call("ada", on.route.features, { name: `bob.${his.table}` }, "GET")).status).toBe(404);
    expect((await on.history("ada")).undoTarget).toMatchObject({ eligible: false, reason: "Only bob can change these shapes." });
  });

  it("leaves a deactivated person's shapes to nobody", async () => {
    await both();
    metadataDb().prepare("UPDATE accounts SET status = 'deactivated' WHERE id = 'bob'").run();
    expect((await on.history("ada")).undoTarget).toMatchObject({ eligible: false, reason: "bob’s account is deactivated, so nobody can change this drawing." });
  });

  it("refuses a viewer", async () => {
    const drawn = await both(), before = await everything(drawn);
    expect((await on.replay("vi", "undo")).status).toBe(403);
    expect(await everything(drawn)).toEqual(before);
  });
});

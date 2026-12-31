import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { metadataDb } from "@/lib/metadata/db";
import { fileMap } from "@/lib/metadata/projects";
import { drawnMap, point, square, type Drawn, type DrawnMap, type Way } from "@/lib/test-support/drawn-map";

/**
 * A drawer can always change their own shapes, but not always the history of
 * the map they lie on. A change that history does not hold must never be
 * overwritten by a form it does hold: the shape's steps go with that change,
 * and a step whose shape is not as it left it is not replayed.
 */

let on: DrawnMap;
beforeEach(async () => { on = await drawnMap(); });
afterEach(async () => { vi.restoreAllMocks(); await on.close(); });

const role = (as: string) => metadataDb().prepare("UPDATE project_people SET role = ? WHERE account_id = 'bob'").run(as);
/** Each way a drawer's change goes unrecorded, and how that ends again. */
const ways: Record<string, { begins: (drawn: Drawn) => unknown; ends: (drawn: Drawn) => unknown }> = {
  "the drawer only views the map": { begins: () => role("viewer"), ends: () => role("editor") },
  "the drawer has left the project": {
    begins: () => metadataDb().exec("CREATE TABLE left_people AS SELECT * FROM project_people WHERE account_id = 'bob'; DELETE FROM project_people WHERE account_id = 'bob'"),
    ends: () => metadataDb().exec("INSERT INTO project_people SELECT * FROM left_people"),
  },
  "the map is out of the project": { begins: () => fileMap(on.mapId, null), ends: () => fileMap(on.mapId, "P") },
  "the map's owner is deactivated": {
    begins: () => metadataDb().exec("UPDATE accounts SET status = 'deactivated' WHERE id = 'ada'"),
    ends: () => metadataDb().exec("UPDATE accounts SET status = 'active' WHERE id = 'ada'"),
  },
  "the layer is off the map": {
    begins: async (drawn) => expect((await on.removeLayer("ada", drawn.layerId)).status).toBe(200),
    ends: async () => expect((await on.replay("ada", "undo")).status).toBe(200),
  },
};
type Change = "moved" | "deleted" | "added";
const change = async (what: Change, { table }: Drawn, shape: string) => {
  const answer = what === "moved" ? await on.move("bob", table, shape, 2, [13.9, 52.9])
    : what === "deleted" ? await on.erase("bob", table, shape) : await on.add("bob", table, point(19));
  expect(answer).toMatchObject({ body: { historyStep: null } });
  expect(answer.status).toBeLessThan(300);
};

/** Ada's rename, then Bob's square with a corner moved, and a point of his. */
async function drawing() {
  await on.rename("ada", "Renamed");
  const drawn = (await on.draw("bob", square(13))).body;
  const other = (await on.add("bob", drawn.table, point(14))).body;
  expect((await on.move("bob", drawn.table, drawn.featureId, 1, [13.5, 52])).status).toBe(200);
  expect(on.steps().map(({ scope, op }) => `${scope} ${op}`)).toEqual(["map update", "shape add", "shape add", "shape update"]);
  return { drawn, other };
}
const about = (steps: ReturnType<DrawnMap["steps"]>, shape: string) => steps.filter(({ before, after }) => (after ?? before)!.includes(shape));

describe.each(Object.keys(ways))("while %s", (way) => {
  it.each(["undo", "redo"].flatMap((then) => ["moved", "deleted", "added"].map((what) => [what, then])) as [Change, Way][])(
    "a shape is %s: no later %s puts an older form back", async (what, then) => {
      const { drawn, other } = await drawing();
      // For redo the moved corner has been taken back, and could be done again.
      if (then === "redo") expect((await on.replay("bob", "undo")).status).toBe(200);
      const before = await on.shapes("bob", drawn.table);
      expect(before).toHaveLength(2);
      await ways[way].begins(drawn);
      const steps = on.steps();
      await change(what, drawn, drawn.featureId);
      const changed = await on.shapes("bob", drawn.table);
      expect(changed).not.toEqual(before);
      const left = on.steps();
      await ways[way].ends(drawn);

      const kept = (shapes: typeof changed) => shapes.find(({ id }) => id === drawn.featureId);
      for (const press of [then, then, "undo", "undo"] as Way[]) await on.replay("bob", press);
      if (what === "added") expect((await on.shapes("bob", drawn.table)).at(-1)).toEqual(changed.at(-1));
      else expect(kept(await on.shapes("bob", drawn.table))).toEqual(kept(changed));
      expect(changed.find(({ id }) => id === other.featureId)).toBeDefined();
      // The changed shape's steps went with the change, every other step stood.
      const gone = what === "added" ? [] : about(steps, drawn.featureId);
      if (what !== "added" && way !== "the layer is off the map") expect(gone).toHaveLength(2);
      expect(left).toEqual(steps.filter((step) => !gone.includes(step)));
    });
});

it("gives a shape deleted as a viewer back to nobody, beside the one drawn in its place", async () => {
  const { drawn, other } = await drawing();
  role("viewer");
  await change("deleted", drawn, drawn.featureId);
  await change("added", drawn, drawn.featureId);
  const changed = await on.shapes("bob", drawn.table), [, placed] = changed;
  expect(changed.map(({ id }) => id)).toEqual([other.featureId, placed.id]);
  role("editor");
  // What the history still holds is the other point; the new shape has no step.
  expect((await on.replay("bob", "undo")).status).toBe(200);
  expect(await on.shapes("bob", drawn.table)).toEqual([placed]);
  expect((await on.history("bob")).undoTarget).toMatchObject({ steps: [{ scope: "map" }] });
  expect((await on.replay("bob", "redo")).status).toBe(200);
  expect(new Set((await on.shapes("bob", drawn.table)).map(({ id }) => id))).toEqual(new Set([other.featureId, placed.id]));
  expect((await on.history("bob")).redoTarget).toBeNull();
});

it("holds over many shapes and any order of recorded and unrecorded changes", async () => {
  // The same pseudo-random walk each time: whoever may not write the history
  // now changes shapes all the same, and Undo and Redo go up and down between.
  let seed = 20260101;
  const any = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const drawn = (await on.draw("bob", square(1))).body;
  for (let i = 2; i < 6; i++) await on.add("bob", drawn.table, square(i));
  const deletedUnseen = new Set<string>(), unseen = new Map<string, unknown>();
  let editor = true, unrecorded = 0, replayed = 0, refused = 0;
  for (let round = 0; round < 160; round++) {
    const shapes = await on.shapes("bob", drawn.table), one = shapes[any(Math.max(shapes.length, 1))];
    const act = any(12);
    if (act === 0) { editor = !editor; role(editor ? "editor" : "viewer"); }
    else if (act < 7 && one) {
      const answer = act === 1 ? await on.erase("bob", drawn.table, one.id) : act === 2 ? await on.add("bob", drawn.table, square(6 + any(100)))
        : await on.move("bob", drawn.table, one.id, any(4), [any(170), any(80)]);
      if (answer.status >= 300) continue;
      if (editor) { if (act !== 2) unseen.delete(one.id); continue; }
      unrecorded++;
      if (act === 1) { deletedUnseen.add(one.id); unseen.delete(one.id); }
      else if (act !== 2) unseen.set(one.id, (await on.shapes("bob", drawn.table)).find(({ id }) => id === one.id));
    } else if (editor) {
      const { status } = await on.replay("bob", any(3) ? "undo" : "redo");
      expect([200, 409]).toContain(status);
      if (status === 200) replayed++; else refused++;
    }
    const now = new Map((await on.shapes("bob", drawn.table)).map((shape) => [shape.id, shape]));
    for (const id of deletedUnseen) expect(now.has(id), `round ${round}: a deleted shape came back`).toBe(false);
    for (const [id, form] of unseen) expect(now.get(id), `round ${round}: an unrecorded change was overwritten`).toEqual(form);
  }
  expect(Math.min(unrecorded, replayed)).toBeGreaterThan(8);
  expect(refused).toBeLessThan(replayed);
}, 90_000);

describe("a shape that is not as its step left it", () => {
  /** The history is put off by one step, as it would stand if the table had
   * been changed by something that keeps no history. */
  const cursor = (by: number) => metadataDb().prepare("UPDATE maps SET history_cursor = history_cursor + ? WHERE id = ?").run(by, on.mapId);
  const last: Record<string, (drawn: Drawn) => Promise<unknown>> = {
    drawn: async (drawn) => on.add("ada", drawn.table, square(15)),
    moved: async (drawn) => on.move("ada", drawn.table, drawn.featureId, 1, [13.5, 52]),
    deleted: async (drawn) => on.erase("ada", drawn.table, drawn.featureId),
  };

  it.each(["undo", "redo"].flatMap((way) => Object.keys(last).map((what) => [way, what])) as [Way, string][])(
    "is left alone by %s of a shape that was %s, and its steps make way", async (way, what) => {
      await on.rename("ada", "Renamed");
      const drawn = (await on.draw("ada", square(13))).body;
      const between = (await on.add("ada", drawn.table, point(14))).body;
      await last[what](drawn);
      const step = on.steps().at(-1)!, shape = JSON.parse((step.after ?? step.before)!).id as string;
      if (way === "undo") { expect((await on.replay("ada", "undo")).status).toBe(200); cursor(1); } else cursor(-1);
      const shapes = await on.shapes("ada", drawn.table), row = on.table(drawn.tableId), steps = on.steps();
      expect((await on.history("ada"))[`${way}Target`]).toMatchObject({ eligible: true, steps: [{ id: step.id }] });

      expect(await on.replay("ada", way)).toMatchObject({ status: 409, body: { error: { code: "history_changed" } } });
      expect(await on.shapes("ada", drawn.table)).toEqual(shapes);
      expect(on.table(drawn.tableId)).toEqual(row);
      expect(on.steps()).toEqual(steps.filter((other) => !about(steps, shape).includes(other)));
      // Nobody is stuck: what lies below can be taken back.
      expect((await on.replay("ada", "undo")).status).toBe(200);
      expect((await on.shapes("ada", drawn.table)).some(({ id }) => id === between.featureId)).toBe(false);
    });

  it("is not told by its place among the others, and keeps the place it has", async () => {
    const { drawn, other } = await drawing();
    role("viewer");
    const third = (await on.add("bob", drawn.table, point(15))).body.featureId;
    await change("deleted", drawn, drawn.featureId);
    role("editor");
    // The point is first now, and was second when it was drawn.
    expect((await on.shapes("bob", drawn.table)).map(({ id }) => id)).toEqual([other.featureId, third]);
    expect((await on.replay("bob", "undo")).status).toBe(200);
    expect((await on.shapes("bob", drawn.table)).map(({ id }) => id)).toEqual([third]);
    expect((await on.replay("bob", "redo")).status).toBe(200);
    expect(await on.shapes("bob", drawn.table)).toHaveLength(2);
  });
});

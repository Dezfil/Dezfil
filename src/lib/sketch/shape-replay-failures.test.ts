import { readdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as ingest from "@/lib/ingest/ingest";
import { metadataDb } from "@/lib/metadata/db";
import { drawnMap, point, square, type Drawn, type DrawnMap, type Way } from "@/lib/test-support/drawn-map";

/**
 * An Undo or Redo of a drawn shape that cannot be finished leaves the shape,
 * the history and the files as they were. Everything here happens after the
 * new file is written and before it is put in place, which is the longest
 * moment of the work and the one no lock covers.
 */

let on: DrawnMap;
beforeEach(async () => { on = await drawnMap(); });
afterEach(async () => { vi.restoreAllMocks(); await on.close(); });

/** Bob's drawing on Ada's map: a square whose corner was moved, and a point. */
async function drawing(way: Way) {
  const drawn = (await on.draw("bob", square(13))).body;
  await on.add("bob", drawn.table, point(14));
  expect((await on.move("bob", drawn.table, drawn.featureId, 1, [13.5, 52])).status).toBe(200);
  const moved = await on.shapes("bob", drawn.table);
  await on.replay("bob", "undo");
  // The two states differ, so a replay that slipped through would show.
  const whole = await on.shapes("bob", drawn.table);
  expect(moved).toHaveLength(2);
  expect(whole).not.toEqual(moved);
  if (way === "undo") await on.replay("bob", "redo");
  expect(await on.shapes("bob", drawn.table)).toEqual(way === "undo" ? moved : whole);
  expect(on.steps()).toHaveLength(3);
  expect((await on.history("bob"))[`${way}Target`]).toMatchObject({ eligible: true, steps: [{ op: "update", featureId: drawn.featureId }] });
  return drawn;
}
const files = async () => (await readdir(path.join(on.directory, "tables"))).sort();
const state = async ({ table, tableId }: Drawn) => ({
  shapes: await on.shapes("bob", table), row: on.table(tableId), steps: on.steps(), cursor: on.cursor(),
});

/** Hold the next new file between its writing and its place in the store. The
 * test goes on from its own turn, as another request would. */
function between() {
  const measure = ingest.measureArtifact;
  const written = Promise.withResolvers<number>(), go = Promise.withResolvers<void>();
  vi.spyOn(ingest, "measureArtifact").mockImplementationOnce(async (...args) => {
    const measured = await measure(...args);
    written.resolve((await files()).length);
    await go.promise;
    return measured;
  });
  return { written: written.promise, go: go.resolve };
}

describe.each<Way>(["undo", "redo"])("%s of a drawn shape", (way) => {
  /** The files that belong to the store now, and one attempt that is refused. */
  async function refused(drawn: Drawn, work: () => unknown, expected: { status: number; code: string }) {
    const before = await state(drawn), kept = path.basename(before.row!.file);
    expect(await files()).toContain(kept);
    const held = await files(), { written, go } = between();
    const answering = on.replay("bob", way);
    expect(await written).toBe(held.length + 1);
    await work();
    go();
    const answer = await answering;
    expect(answer).toMatchObject({ status: expected.status, body: { error: { code: expected.code } } });
    expect(await files()).toEqual(held);
    return before;
  }
  /** It worked after all once nothing stood in its way. */
  async function works(drawn: Drawn) {
    const { shapes } = await state(drawn);
    expect((await on.replay("bob", way)).status).toBe(200);
    expect(await on.shapes("bob", drawn.table)).not.toEqual(shapes);
  }

  it("changes nothing when the disk is full at the last write", async () => {
    const drawn = await drawing(way), db = metadataDb();
    // The last write of the transaction needs room the store does not have.
    db.exec(`CREATE TABLE ballast (bytes BLOB);
      CREATE TRIGGER fills AFTER UPDATE OF history_cursor ON maps BEGIN INSERT INTO ballast VALUES (zeroblob(4000000)); END`);
    const silent = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = await refused(drawn, () => db.pragma(`max_page_count = ${db.pragma("page_count", { simple: true })}`),
      { status: 507, code: "storage_exhausted" });
    silent.mockRestore();
    db.pragma("max_page_count = 4294967294");
    expect(await state(drawn)).toEqual(before);
    expect(db.prepare("SELECT count(*) AS n FROM ballast").get()).toEqual({ n: 0 });
    db.exec("DROP TRIGGER fills");
    await works(drawn);
  });

  it.each([
    ["loses the right to change the map", "UPDATE project_people SET role = 'viewer' WHERE account_id = 'bob'", { status: 403, code: "forbidden" }],
    ["no longer reaches the map", "DELETE FROM project_people WHERE account_id = 'bob'", { status: 404, code: "not_found" }],
  ])("changes nothing when the drawer %s meanwhile", async (_what, sql, expected) => {
    const drawn = await drawing(way);
    const before = await refused(drawn, () => metadataDb().exec(sql), expected);
    expect(await state(drawn)).toEqual(before);
  });

  it("changes nothing when somebody takes the layer off the map meanwhile", async () => {
    const drawn = await drawing(way);
    const before = await refused(drawn, async () => expect((await on.removeLayer("ada", drawn.layerId)).status).toBe(200),
      { status: 409, code: "stale_revision" });
    // Removing the layer took the steps of its shapes along; the drawing is Bob's and stays.
    const after = await state(drawn);
    expect({ shapes: after.shapes, row: after.row }).toEqual({ shapes: before.shapes, row: before.row });
    expect(after.steps).toEqual([expect.objectContaining({ scope: "layer", op: "delete", target: drawn.layerId })]);
  });

  it("asks for the layer and the table itself at the end, too", async () => {
    // Whatever takes a layer away moves the map's revision, which is refused
    // first. This is the second guard: here only the layer's row goes.
    const drawn = await drawing(way);
    const before = await refused(drawn, () => metadataDb().prepare("DELETE FROM layers WHERE id = ?").run(drawn.layerId),
      { status: 404, code: "not_found" });
    expect(await state(drawn)).toEqual(before);
  });

  it("brings nothing back when the drawing is deleted meanwhile", async () => {
    const drawn = await drawing(way);
    // Deleting a drawing waits for its turn, so take the row away underneath.
    await refused(drawn, () => metadataDb().prepare("DELETE FROM data_tables WHERE id = ?").run(drawn.tableId),
      { status: 409, code: "history_changed" });
    expect(on.table(drawn.tableId)).toBeUndefined();
    expect(on.steps()).toEqual([]);
  });

  it("changes nothing when the map is changed meanwhile", async () => {
    const drawn = await drawing(way);
    const before = await refused(drawn, async () => expect((await on.rename("ada", "Renamed")).status).toBe(200),
      { status: 409, code: "stale_revision" });
    const after = await state(drawn);
    expect(after.shapes).toEqual(before.shapes);
    expect(after.row).toEqual(before.row);
    expect(after.steps.at(-1)).toMatchObject({ scope: "map", author: "ada" });
  });

  it("and a deletion of the drawing take their turns, whichever comes first", async () => {
    const drawn = await drawing(way);
    const remove = () => on.call("bob", on.route.sketch, { name: drawn.table }, "DELETE");
    const { written, go } = between();
    const first = on.replay("bob", way);
    await written;
    const removed = remove();
    go();
    expect((await first).status).toBe(200);
    expect((await removed).status).toBe(200);
    expect(on.table(drawn.tableId)).toBeUndefined();
    expect(on.steps()).toEqual([]);

    const other = await drawing(way), target = await on.history("bob");
    const removing = on.call("bob", on.route.sketch, { name: other.table }, "DELETE");
    const late = on.replay("bob", way, { step: target[`${way}Target`]!.steps[0].id, revision: target.editRevision });
    expect((await removing).status).toBe(200);
    expect([404, 409]).toContain((await late).status);
    expect(on.table(other.tableId)).toBeUndefined();
    expect(on.steps()).toEqual([]);
  });
});

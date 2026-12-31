import { readdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { duplicateMap } from "@/lib/map-service";
import { metadataDb } from "@/lib/metadata/db";
import { redoSteps, undoSteps } from "@/lib/metadata/history";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountScope } from "@/lib/test-support/accounts";
import { drawnMap, point, square, type DrawnMap } from "@/lib/test-support/drawn-map";

/**
 * Every drawn, moved and deleted shape is one step of its map's history,
 * stored with the shape or not at all.
 */

let on: DrawnMap;
beforeEach(async () => { on = await drawnMap(); });
afterEach(async () => { vi.restoreAllMocks(); await on.close(); });

/** Rows without their large parts. */
const heads = (mapId?: string) => on.steps(mapId).map(({ scope, op, target, table, group, author }) => ({ scope, op, target, table, group, author }));

describe("a change of a drawn shape", () => {
  it("is a step of its own kind: drawing, moving a corner and deleting, with the shape before and after", async () => {
    const drawn = (await on.draw("bob", square(13.4))).body;
    const added = (await on.add("bob", drawn.table, point(13.7))).body;
    const [first, second] = await on.shapes("bob", drawn.table);
    const moved = (await on.move("bob", drawn.table, first.id, 1, [13.55, 52.05])).body;
    const [after] = await on.shapes("bob", drawn.table);
    const erased = (await on.erase("bob", drawn.table, second.id)).body;

    const of = { scope: "shape", target: drawn.layerId, table: drawn.tableId, group: null, author: "bob" };
    expect(heads()).toEqual([{ ...of, op: "add" }, { ...of, op: "add" }, { ...of, op: "update" }, { ...of, op: "delete" }]);
    const images = on.steps().map(({ before, after }) => [before, after].map((image) => image && JSON.parse(image)));
    expect(after.geometry).not.toEqual(first.geometry);
    expect(images).toEqual([
      [null, { ...first, at: 0 }],
      [null, { ...second, at: 1 }],
      [{ ...first, at: 0 }, { ...after, at: 0 }],
      [{ ...second, at: 1 }, null],
    ]);
    // Each answer names the step it made, so a program can take it back.
    expect([drawn, added, moved, erased].map(({ historyStep }) => historyStep))
      .toEqual(on.steps().map(({ id }) => ({ mapId: on.mapId, id })));
  });

  it("keeps positions exactly, and nothing of a shape but its form", async () => {
    const at: [number, number] = [13.123456789012345, -0.000001234567890123];
    const drawn = (await on.draw("ada", { kind: "point", note: "mine",
      geometry: { type: "Point", coordinates: [...at, 34], bbox: [1, 2, 3, 4] } })).body;
    const [shape] = await on.shapes("ada", drawn.table);
    expect(shape.geometry).toEqual({ type: "Point", coordinates: at });
    expect(JSON.parse(on.steps()[0].after!)).toEqual({ ...shape, at: 0 });
  });

  it("is never merged with the one before it, for one shape as for two, and belongs to no group", async () => {
    const drawn = (await on.draw("ada", square(13.4))).body;
    const other = (await on.add("ada", drawn.table, square(14.4), { "X-Change-Group": "one_turn" })).body;
    const group = { "X-Change-Group": "one_turn" };
    await on.rename("ada", "Named in the turn", on.mapId, group);
    for (const [shape, lng] of [[drawn.featureId, 13.51], [drawn.featureId, 13.52], [other.featureId, 14.51]] as const)
      await on.move("ada", drawn.table, shape, 1, [lng, 52]);
    await on.rename("ada", "Named again", on.mapId, group);
    expect(heads().map(({ scope, op, group }) => `${scope} ${op} ${group}`)).toEqual([
      "shape add null", "shape add null", "map update one_turn",
      "shape update null", "shape update null", "shape update null", "map update one_turn"]);
    expect(new Set(on.steps().map(({ id }) => id)).size).toBe(7);
    // The rename that follows is taken back alone, not with the turn's first.
    expect(undoSteps(on.mapId)).toHaveLength(1);
  });

  it("writes nothing where nothing changed, and leaves the map's version alone", async () => {
    const drawn = (await on.draw("ada", square(13.4))).body;
    const before = on.revision();
    expect(before).toBe(drawn.editRevision);
    await on.move("ada", drawn.table, drawn.featureId, 1, [13.5, 52]);
    expect((await on.shapes("ada", drawn.table))[0].geometry).toEqual(square(13.4).geometry);
    expect(on.steps()).toHaveLength(1);
    await on.add("ada", drawn.table, point(13));
    expect(on.steps()).toHaveLength(2);
    expect(on.revision()).toBe(before);
  });

  it("gives the map a new version with the layer of the first shape only, and never on the way back", async () => {
    const bare = on.revision(), drawn = (await on.draw("ada", square(13.4))).body, made = on.revision();
    expect(made).not.toBe(bare);
    const { featureId } = (await on.add("ada", drawn.table, point(13))).body;
    await on.erase("ada", drawn.table, featureId);
    for (const way of ["undo", "undo", "undo", "redo", "redo", "redo"] as const) {
      expect((await on.replay("ada", way)).status).toBe(200);
      expect(on.revision()).toBe(made);
    }
  });

  it("takes the steps that could still be redone, as any change does", async () => {
    await on.rename("ada", "Second name");
    expect((await on.replay("ada", "undo")).status).toBe(200);
    expect(redoSteps(on.mapId)).toHaveLength(1);
    await on.draw("ada", point(13));
    expect(redoSteps(on.mapId)).toEqual([]);
    expect(heads().map(({ scope }) => scope)).toEqual(["shape"]);
  });
});

describe("where the step goes", () => {
  it("to the map the shape was drawn on, never to a copy that reads the same table", async () => {
    const drawn = (await on.draw("ada", point(13))).body;
    const copy = await duplicateMap(testAccountScope(undefined, "ada"), on.mapId);
    await on.add("ada", drawn.table, point(14));
    expect(on.steps()).toHaveLength(2);
    expect(on.steps(copy.id)).toEqual([]);
    // The map it was drawn on goes, the copy still reads the table.
    expect((await on.call("ada", on.route.map, { id: on.mapId }, "DELETE", { headers: { "X-Edit-Revision": on.revision() } })).status).toBe(204);
    const later = await on.add("ada", drawn.table, point(15));
    expect(later).toMatchObject({ status: 201, body: { historyStep: null } });
    expect(await on.shapes("ada", drawn.table)).toHaveLength(3);
    expect(on.steps(copy.id)).toEqual([]);
  });

  it("nowhere once the drawn layer is gone", async () => {
    const drawn = (await on.draw("bob", point(13))).body;
    expect((await on.removeLayer("ada", drawn.layerId)).status).toBe(200);
    const steps = on.steps();
    expect(await on.add("bob", drawn.table, point(14))).toMatchObject({ status: 201, body: { historyStep: null } });
    expect(await on.shapes("bob", drawn.table)).toHaveLength(2);
    expect(on.steps()).toEqual(steps);
  });

  it("nowhere for a drawer who may no longer change that map", async () => {
    const drawn = (await on.draw("bob", point(13))).body;
    metadataDb().prepare("UPDATE project_people SET role = 'viewer' WHERE account_id = 'bob'").run();
    expect(await on.add("bob", drawn.table, point(14))).toMatchObject({ status: 201, body: { historyStep: null } });
    expect(await on.shapes("bob", drawn.table)).toHaveLength(2);
    expect(on.steps()).toHaveLength(1);
  });
});

describe("a shape and its step", () => {
  const files = async () => (await readdir(path.join(on.directory, "tables"))).sort();

  it("fail together when the step cannot be written", async () => {
    const drawn = (await on.draw("ada", square(13.4))).body;
    const second = (await on.add("ada", drawn.table, point(13.7))).body;
    const [stored, shapes, steps] = [on.table(drawn.tableId), await on.shapes("ada", drawn.table), on.steps()];
    expect([shapes.length, steps.length]).toEqual([2, 2]);
    const held = await files();
    metadataDb().exec("CREATE TRIGGER no_step BEFORE INSERT ON map_history BEGIN SELECT RAISE(ABORT, 'no step'); END");
    const silent = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await on.add("ada", drawn.table, point(14))).status).toBe(500);
    expect((await on.move("ada", drawn.table, drawn.featureId, 1, [13.6, 52])).status).toBe(500);
    expect((await on.erase("ada", drawn.table, second.featureId)).status).toBe(500);
    expect((await on.draw("ada", point(15))).status).toBe(500);
    silent.mockRestore();
    expect(on.table(drawn.tableId)).toEqual(stored);
    expect(await on.shapes("ada", drawn.table)).toEqual(shapes);
    expect(on.steps()).toEqual(steps);
    expect(await files()).toEqual(held);
    expect(metadataDb().prepare("SELECT count(*) AS n FROM layers WHERE map_id = ?").get(on.mapId)).toEqual({ n: 1 });
  });

  it("fail together when the shape cannot be stored", async () => {
    const drawn = (await on.draw("ada", point(13))).body;
    const steps = on.steps(), held = await files();
    expect(steps).toHaveLength(1);
    metadataDb().exec("CREATE TRIGGER no_swap BEFORE UPDATE OF file ON data_tables BEGIN SELECT RAISE(ABORT, 'no swap'); END");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await on.add("ada", drawn.table, point(14))).status).toBe(500);
    expect(on.steps()).toEqual(steps);
    expect(await on.shapes("ada", drawn.table)).toHaveLength(1);
    expect(await files()).toEqual(held);
  });
});

describe("large shapes", () => {
  /** A ring of the most positions a shape may have, each written out long. */
  const ring = (seed: number) => {
    const positions = Array.from({ length: 9_999 }, (_, i) => {
      const angle = (i / 9_999) * 2 * Math.PI;
      return [13 + seed / 7 + Math.cos(angle) / 3, 52 + Math.sin(angle) / 3];
    });
    return { kind: "freehand", geometry: { type: "Polygon", coordinates: [[...positions, positions[0]]] } };
  };
  const held = () => (metadataDb().prepare(`SELECT COALESCE(SUM(LENGTH(CAST(before AS BLOB))), 0) + COALESCE(SUM(LENGTH(CAST(after AS BLOB))), 0) AS bytes
    FROM map_history WHERE map_id = ? AND scope = 'shape'`).get(on.mapId) as { bytes: number }).bytes;

  it("keep under 8 MB in one map's history together, and the oldest steps fall off without a hole", async () => {
    await on.rename("ada", "Oldest step");
    const drawn = (await on.draw("ada", ring(0))).body;
    const one = held();
    expect(one).toBeGreaterThan(300_000);
    const fit = Math.floor((8 * 1024 * 1024 - 1) / one);
    await on.rename("ada", "Between the shapes");
    for (let i = 1; i < fit; i++) await on.add("ada", drawn.table, ring(0));
    // All of them still fit: nothing has fallen off.
    expect(on.steps()).toHaveLength(fit + 2);
    expect(held()).toBeLessThan(8 * 1024 * 1024);
    await on.add("ada", drawn.table, ring(0));
    expect(held()).toBeLessThan(8 * 1024 * 1024);
    // The first shape went, and with it what lies below; what lies above stays.
    expect(on.steps().map(({ scope }) => scope)).toEqual(["map", ...Array(fit).fill("shape")]);
    expect(JSON.parse(on.steps()[0].after!)).toEqual({ name: "Between the shapes" });
    expect(on.table(drawn.tableId)!.row_count).toBe(fit + 1);
  });

  it("are not read to say what can be undone: only the step in question is", async () => {
    const drawn = (await on.draw("ada", ring(0))).body;
    for (let i = 0; i < 4; i++) await on.add("ada", drawn.table, ring(0));
    await on.rename("ada", "Small step on top");
    expect(on.steps().map(({ scope }) => scope)).toEqual([...Array(5).fill("shape"), "map"]);
    const database = metadataDb(), prepare = database.prepare.bind(database);
    let read = 0;
    const count = (rows: unknown) => { read += JSON.stringify(rows ?? null).length; };
    vi.spyOn(database, "prepare").mockImplementation(((sql: string) => {
      const statement = prepare(sql), all = statement.all.bind(statement), get = statement.get.bind(statement);
      statement.all = ((...args: unknown[]) => { const rows = all(...args); count(rows); return rows; }) as typeof statement.all;
      statement.get = ((...args: unknown[]) => { const row = get(...args); count(row); return row; }) as typeof statement.get;
      return statement;
    }) as typeof database.prepare);
    const history = await on.history("ada");
    expect(history.undoTarget?.steps).toMatchObject([{ scope: "map" }]);
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThan(100_000);
  });
});

it("keeps a program's shapes each a step of its own, with the map's version unchanged", async () => {
  const { buildTools } = await import("@/lib/tools/tools");
  // No drawing operation takes a change group: the shapes of a turn never become one step.
  for (const name of ["create_sketch", "append_sketch_feature", "move_sketch_vertex", "delete_sketch_feature"])
    expect(buildTools().find((tool) => tool.name === name)!.inputSchema.properties, name).not.toHaveProperty("change_group");
  const drawn = (await on.draw("bob", point(13))).body;
  for (const lng of [14, 15]) await on.add("bob", drawn.table, point(lng));
  expect(on.steps()).toHaveLength(3);
  expect(undoSteps(on.mapId)).toHaveLength(1);
  expect(readDocumentRevision({ kind: "map", id: on.mapId })!.editRevision).toBe(drawn.editRevision);
});

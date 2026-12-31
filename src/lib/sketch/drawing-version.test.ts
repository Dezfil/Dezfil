import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as admission from "@/lib/history-admission-cache";
import * as ingest from "@/lib/ingest/ingest";
import { createLayer, renderLayer, requireLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { metadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountScope } from "@/lib/test-support/accounts";
import { drawnMap, point, square, type Drawn, type DrawnMap, type Way } from "@/lib/test-support/drawn-map";
import { unfileDataset } from "@/lib/test-support/sharing";
import { resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { resetTileArchives } from "@/lib/tiles/serve";
import { buildTools } from "@/lib/tools/tools";

/**
 * Every state of a drawn table has a version that never comes back, also when
 * the same shapes do. What draws a layer names the versions it drew, and an
 * undo or redo that sends the one it was pressed on takes nothing else.
 */

let on: DrawnMap, drawn: Drawn;
beforeEach(async () => {
  on = await drawnMap();
  drawn = (await on.draw("ada", point(13))).body;
});
afterEach(async () => { vi.restoreAllMocks(); await on.close(); });

/** The version a layer was drawn from, as its answer says. */
const shown = async (layerId = drawn.layerId, account = "ada") => (await on.render(account, layerId)).drawings;
const version = async () => (await shown())![0].version;
const lngs = async () => (await on.shapes("ada", drawn.table)).map(({ geometry }) => (geometry.coordinates as number[])[0]);
const layerOver = (mapId: string, sql: string) =>
  createLayer(testAccountScope(undefined, "ada"), mapId, { name: "Reader", sql }, { expectedRevision: readDocumentRevision({ kind: "map", id: mapId })!.editRevision });

describe("the version of a drawing", () => {
  it("is new with every change, and never one that was there before", async () => {
    const seen = [await version()];
    const change = async (work: () => Promise<{ status: number; body: { drawing?: unknown } }>) => {
      const { status, body } = await work();
      expect(status).toBeLessThan(300);
      seen.push(await version());
      // Whoever changes the drawing is told which one it was, and which it is.
      expect(body.drawing).toEqual({ tableId: drawn.tableId, version: seen.at(-1), previous: seen.at(-2) });
    };
    expect(drawn.drawing).toEqual({ tableId: drawn.tableId, version: seen[0], previous: null });
    await change(() => on.add("ada", drawn.table, square(14)));
    const [, { id }] = await on.shapes("ada", drawn.table);
    await change(() => on.move("ada", drawn.table, id, 1, [14.5, 52]));
    await change(() => on.erase("ada", drawn.table, id));
    for (const way of ["undo", "undo", "undo", "redo", "undo", "redo"] as const) await change(() => on.replay("ada", way));
    expect(new Set(seen).size).toBe(seen.length);
    // Nothing of where the file lies gets out.
    expect(seen.some((one) => on.table(drawn.tableId)!.file.includes(one))).toBe(false);
  });

  it("is the same wherever the drawing is read, and named also where a layer leaves shapes out", async () => {
    await on.add("ada", drawn.table, square(14));
    const other = createMap(testAccountScope(undefined, "ada"), "Second").id;
    const layers = [await layerOver(on.mapId, `SELECT * FROM ${drawn.table} WHERE kind = 'line'`), await layerOver(other, `SELECT * FROM ${drawn.table}`)];
    const now = await shown();
    expect(now).toEqual([{ tableId: drawn.tableId, version: expect.stringMatching(/^[\w-]{22}$/) }]);
    for (const { id } of layers) expect(await shown(id)).toEqual(now);
    // Somebody else on the map reads the same one.
    expect(await shown(drawn.layerId, "vi")).toEqual(now);
    await on.add("ada", drawn.table, point(15));
    expect(await shown()).not.toEqual(now);
    for (const { id } of layers) expect(await shown(id)).toEqual(await shown());
  });

  it("is not named by a layer that reads no drawing, nor where nobody asked", async () => {
    const plain = await layerOver(on.mapId, "SELECT ST_Point(13, 52) AS geom");
    expect(await on.render("ada", plain.id)).toMatchObject({ ok: true, featureCount: 1 });
    expect(await shown(plain.id)).toBeUndefined();
    const scope = testAccountScope(undefined, "ada");
    expect(await renderLayer(scope, requireLayer(scope, drawn.layerId))).not.toHaveProperty("drawings");
  });

  it("stands in the history beside the step it belongs to", async () => {
    await on.add("ada", drawn.table, point(14));
    const at = { tableId: drawn.tableId, version: await version() };
    expect((await on.history("ada")).undoTarget!.steps[0].drawing).toEqual(at);
    const { body } = await on.replay("ada", "undo");
    const now = { tableId: drawn.tableId, version: await version() };
    expect(now).not.toEqual(at);
    for (const history of [body.history, await on.history("ada")])
      expect([history.undoTarget!.steps[0].drawing, history.redoTarget!.steps[0].drawing]).toEqual([now, now]);
    await on.rename("ada", "Renamed");
    expect((await on.history("ada")).undoTarget!.steps[0]).not.toHaveProperty("drawing");
  });

  it("is told in the history only to who can read the drawing, and so is which shape it was", async () => {
    await on.add("ada", drawn.table, point(14));
    const step = async (account: string) => (await on.history(account)).undoTarget!.steps[0];
    const whole = await step("ada");
    expect(whole).toMatchObject({ featureId: expect.any(String), drawing: { tableId: drawn.tableId } });
    // The map's project holds the drawing too, so everybody in it reads both.
    for (const reader of ["bob", "vi"]) expect(await step(reader)).toEqual(whole);
    // The drawing leaves the project and the map stays. What is left is what
    // the map says by itself: its layer's name, and who changed it when.
    unfileDataset("P", drawn.tableId);
    const { featureId, drawing, ...left } = whole;
    expect(await on.render("vi", drawn.layerId)).toMatchObject({ ok: false });
    for (const reader of ["bob", "vi"]) {
      expect(await step(reader)).toEqual(left);
      const told = JSON.stringify(await on.history(reader));
      for (const secret of [featureId!, drawing!.tableId, drawing!.version, drawn.table]) expect(told).not.toContain(secret);
    }
    expect(await step("ada")).toEqual(whole);
  });

  it("is not told either where that ends while the history is put together", async () => {
    // What comes next to redo is a query, which takes a while to check.
    await layerOver(on.mapId, "SELECT ST_Point(13, 52) AS geom");
    await on.replay("ada", "undo");
    const admit = admission.admitHistoryTarget;
    const checked = vi.spyOn(admission, "admitHistoryTarget").mockImplementation(async (...args) => {
      await admit(...args);
      unfileDataset("P", drawn.tableId);
    });
    const { undoTarget, redoTarget } = await on.history("bob");
    expect(checked).toHaveBeenCalledOnce();
    expect(redoTarget!.steps[0].scope).toBe("layer");
    expect(undoTarget!.steps[0]).toMatchObject({ scope: "shape", name: "Sketch" });
    expect(undoTarget!.steps[0]).not.toHaveProperty("drawing");
    expect(undoTarget!.steps[0]).not.toHaveProperty("featureId");
  });

  it("of a drawing in tiles is named once they are made, and is the one they were made from", async () => {
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "1");
    resetTileBuilds(); resetTileArchives();
    await on.add("ada", drawn.table, point(14));
    const made = (await on.history("ada")).undoTarget!.steps[0].drawing;
    const building = await on.render("ada", drawn.layerId);
    expect(building).toMatchObject({ ok: true, mode: "tiled", tiles: { state: "building" } });
    expect(building).not.toHaveProperty("drawings");
    await tileBuildsSettled();
    expect(await on.render("ada", drawn.layerId)).toMatchObject({ tiles: { state: "ready" }, drawings: [made] });
    // Drawn on while the tiles are the old ones: they prove nothing now.
    await on.add("ada", drawn.table, point(15));
    expect(await on.render("ada", drawn.layerId)).not.toHaveProperty("drawings");
    await tileBuildsSettled();
    const after = await on.render("ada", drawn.layerId);
    expect(after.tiles!.state).toBe("ready");
    expect(after.drawings).toEqual([(await on.history("ada")).undoTarget!.steps[0].drawing]);
    expect(after.drawings).not.toEqual([made]);
    await tileBuildsSettled(); resetTileBuilds(); resetTileArchives();
  });
});

describe.each<Way>(["undo", "redo"])("%s with the version that was seen", (way) => {
  beforeEach(async () => {
    await on.add("ada", drawn.table, point(14));
    if (way === "redo") await on.replay("ada", "undo");
  });
  const back: Way = way === "undo" ? "redo" : "undo";
  const all = async () => ({ shapes: await on.shapes("ada", drawn.table), steps: on.steps(), cursor: on.cursor(), file: on.table(drawn.tableId)!.file });
  const changed = { status: 409, body: { error: { code: "history_changed" } } };

  it("goes on where the drawing is still that one", async () => {
    expect((await on.replay("ada", way, { version: await version() })).status).toBe(200);
    expect(await lngs()).toEqual(way === "undo" ? [13] : [13, 14]);
  });

  it("changes nothing where the same step was taken back and done again in between", async () => {
    const step = (await on.history("ada"))[`${way}Target`]!.steps[0].id;
    await on.replay("ada", way);
    const seen = await version();
    await on.replay("ada", back);
    // The same step comes next again, over the same shapes. They were not seen.
    const before = await all();
    expect((await on.history("ada"))[`${way}Target`]!.steps[0].id).toBe(step);
    expect(await on.replay("ada", way, { step, version: seen })).toMatchObject(changed);
    expect(await all()).toEqual(before);
    // Read anew it works, and so it does without a version, as before.
    expect((await on.replay("ada", way, { version: await version() })).status).toBe(200);
    await on.replay("ada", back);
    expect((await on.replay("ada", way, { step })).status).toBe(200);
  });

  it("is held to it in the moment that decides, too", async () => {
    const before = await all(), measure = ingest.measureArtifact;
    vi.spyOn(ingest, "measureArtifact").mockImplementationOnce(async (...args) => {
      const measured = await measure(...args);
      // A change of a drawing waits for its turn, so this one goes underneath.
      metadataDb().prepare("UPDATE data_tables SET file = 'tables/other.parquet' WHERE id = ?").run(drawn.tableId);
      return measured;
    });
    expect(await on.replay("ada", way, { version: await version() })).toMatchObject(changed);
    expect(on.table(drawn.tableId)!.file).toBe("tables/other.parquet");
    metadataDb().prepare("UPDATE data_tables SET file = ? WHERE id = ?").run(before.file, drawn.tableId);
    expect(await all()).toEqual(before);
  });

  it("takes no other text for one, and asks for none", async () => {
    const before = await all();
    for (const version of ["", "1", before.file, `${await shown()}`])
      expect(await on.replay("ada", way, { version })).toMatchObject(changed);
    expect(await all()).toEqual(before);
    expect((await on.replay("ada", way)).status).toBe(200);
  });

  it("leaves every other step as it is", async () => {
    await on.rename("ada", "Renamed");
    if (way === "redo") await on.replay("ada", "undo", { version: "seen long ago" });
    expect((await on.replay("ada", way, { version: "seen long ago" })).status).toBe(200);
    expect(metadataDb().prepare("SELECT name FROM maps WHERE id = ?").get(on.mapId)).toEqual({ name: way === "undo" ? "Survey" : "Renamed" });
  });

  it("is an argument of the tool as well", () => {
    const tool = buildTools().find(({ name }) => name === `${way}_change`)!;
    expect(tool.headerParams).toContainEqual({ name: "X-Drawing-Version", argument: "drawing_version" });
    expect((tool.inputSchema as { required?: string[] }).required ?? []).not.toContain("drawing_version");
  });
});

it("is said beside the step in the page about the API", () => {
  expect(readFileSync("docs/api/http-api.md", "utf8")).toContain("`X-Drawing-Version`");
});

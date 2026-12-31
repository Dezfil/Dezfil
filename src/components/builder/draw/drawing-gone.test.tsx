import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMap } from "@/lib/map-service";
import { testAccountScope } from "@/lib/test-support/accounts";
import { drawnMap, point, square, type DrawnMap } from "@/lib/test-support/drawn-map";
import { drawingPage, type Beside, type DrawingPage } from "../../testing/drawing-page";
import { useBuilderLayerActions } from "../use-builder-layer-actions";
import { drawState, setDrawSelection } from "./draw-mode";

/**
 * The drawing on the page was deleted somewhere else: in another window with
 * its table, or by somebody else, who takes the layer alone. What is drawn or
 * changed then never lands in another drawing, nor where no map shows it.
 */

let deleteLayer: (layerId: string) => Promise<void>;
function Layers({ map, setMap, mutations, draw }: Beside) {
  const acts = useBuilderLayerActions({ mutations, draw, mapId: map.id, selectedId: null, setSelectedId: () => {}, setMap, removeRender: () => {}, refreshLayer: async () => {} });
  useEffect(() => { deleteLayer = acts.deleteLayer; });
  return null;
}

let on: DrawnMap, page: DrawingPage;
beforeEach(async () => { on = await drawnMap(); page = await drawingPage("ada", on.mapId, Layers); });
afterEach(async () => { page.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); await on.close(); });

const session = () => page.shown.draw.session.session!;
const layers = () => page.shown.map!.layers.map(({ id }) => id);
const draw = async (...at: [number, number][]) => {
  await page.do(() => page.tool("point"));
  for (const place of at) await page.do(() => page.click(place));
};
const lngs = async (account: string, table: string) => (await on.shapes(account, table)).map(({ geometry }) => (geometry.coordinates as [number, number])[0]);
/** Another map of the same name begins a drawing: it takes the first free name. */
const elsewhere = async () => (await on.draw("ada", point(50), createMap(testAccountScope(undefined, "ada"), "Survey").id)).body;

describe("its name went to a drawing on another map", () => {
  it("the next shape begins a new layer here", async () => {
    await draw([10, 10]);
    const old = session();
    expect((await on.removeLayer("ada", old.layerId)).status).toBe(200);
    const other = await elsewhere();
    expect(other.table).toBe(old.table);
    await draw([20, 20], [30, 30]);
    expect(await lngs("ada", other.table)).toEqual([50]);
    expect([await lngs("ada", session().table), layers()]).toEqual([[20, 30], [session().layerId]]);
    expect([page.said, page.notSaved(), page.shown.draw.session.waiting]).toEqual([["Sketch was removed. Your next shapes are in a new layer."], null, []]);
  });

  it("deleting the layer here leaves the other drawing alone", async () => {
    await draw([10, 10]);
    const old = session();
    await on.removeLayer("ada", old.layerId);
    const other = await elsewhere();
    await page.do(() => { void deleteLayer(old.layerId); });
    expect(await lngs("ada", other.table)).toEqual([50]);
  });
});

describe.each([["ada", "bob"], ["bob", "ada"]] as const)("%s draws, and %s deletes the layer alone", (who, other) => {
  beforeEach(async () => {
    if (who === "ada") return;
    page.close();
    page = await drawingPage(who, on.mapId, Layers);
  });

  it("the next shapes begin a new layer, and none is stored where no map shows it", async () => {
    await draw([10, 10]);
    const old = session();
    expect((await on.removeLayer(other, old.layerId)).status).toBe(200);
    await draw([20, 20], [30, 30]);
    expect(await lngs(who, old.table)).toEqual([10]);
    expect(session().layerId).not.toBe(old.layerId);
    expect([await lngs(who, session().table), layers()]).toEqual([[20, 30], [session().layerId]]);
    // Said once, with who did it and where the shapes are now.
    // The new layer has the name that is free again.
    expect([old.layerName, session().layerName, page.said]).toEqual(["Sketch", "Sketch", [`${other} removed Sketch. Your next shapes are in a new layer.`]]);
    expect([page.notSaved(), page.shown.mutations.stale]).toEqual([null, false]);
  });

  it("names the new layer where another one took the name", async () => {
    await draw([10, 10]);
    await on.removeLayer(other, session().layerId);
    expect((await on.draw(other, point(50))).body.layerName).toBe("Sketch");
    await draw([20, 20]);
    expect(page.said).toEqual([`Sketch was removed. Your next shapes are in ${session().layerName}.`]);
    expect(session().layerName).not.toBe("Sketch");
  });

  it("names nobody where the map was changed since, as by a new name", async () => {
    await draw([10, 10]);
    const old = session();
    await on.removeLayer(other, old.layerId);
    await on.call(other, on.route.map, { id: on.mapId }, "PATCH", { body: { name: "Harbours" }, headers: { "X-Edit-Revision": on.revision() } });
    await draw([20, 20]);
    expect([old.layerName, session().layerName, page.said]).toEqual(["Sketch", "Sketch", ["Sketch was removed. Your next shapes are in a new layer."]]);
  });
});

describe.each([["with its table", "ada"], ["alone", "bob"]] as const)("a shape is changed whose layer was deleted %s", (_, who) => {
  const chosen = async () => {
    const { layerId, table, tableId, featureId } = (await on.draw("ada", square(13))).body;
    await page.reload();
    const selection = { layerId, table, tableId, featureId, kind: "polygon" };
    await page.do(() => setDrawSelection(selection));
    expect((await on.removeLayer(who, layerId)).status).toBe(200);
    return selection;
  };

  it("deleting it says that it was deleted, and the layer leaves the page", async () => {
    const selection = await chosen();
    await page.do(() => { void page.shown.draw.session.deleteFeature(selection); });
    expect(page.said).toEqual(["This shape was already deleted."]);
    expect([layers(), drawState().selected, page.shown.mutations.stale]).toEqual([[], null, false]);
  });

  it("moving a corner says that it was deleted, and the layer leaves the page", async () => {
    const selection = await chosen();
    await page.do(() => { void page.shown.draw.moveVertex(selection, 0, [13.01, 52.01]); });
    expect(page.said).toEqual(["This shape was deleted, so its corner did not move."]);
    expect([layers(), drawState().selected, page.shown.mutations.stale]).toEqual([[], null, false]);
  });
});

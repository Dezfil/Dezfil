import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { metadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { drawnMap, point, type DrawnMap, type Way } from "@/lib/test-support/drawn-map";
import { resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { resetTileArchives } from "@/lib/tiles/serve";
import { savesRefused } from "../../auth/open-saves";
import { drawingPage, type DrawingPage } from "../../testing/drawing-page";
import { closeDraw, drawState, setDrawSelection } from "./draw-mode";

/**
 * Undo and Redo while drawing are the map's own, by the buttons as by the
 * keys: first the points of an unfinished shape, then the steps of the
 * history, newest first and only those the page has shown.
 */

let on: DrawnMap, page: DrawingPage;
beforeEach(async () => { on = await drawnMap(); page = await drawingPage("ada", on.mapId); });
afterEach(async () => { page.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); await on.close(); });

const table = () => page.shown.draw.session.session!.table, tableId = () => page.shown.draw.session.session!.tableId;
/** A tool taken up, and the places clicked with it one after the other. */
const draw = async (tool: Parameters<DrawingPage["tool"]>[0], ...at: [number, number][]) => {
  await page.do(() => page.tool(tool));
  for (const place of at) await page.do(() => page.click(place));
};
/** Points, each stored before the next. */
const points = (...at: [number, number][]) => draw("point", ...at);
const lngs = (shapes: { geometry: { coordinates: unknown } }[]) => shapes.map(({ geometry }) => (geometry.coordinates as [number, number])[0]);
const stored = async (of = table()) => lngs(await on.shapes("ada", of));

describe.each(["button", "key"] as const)("by the %s", (road) => {
  const press = (way: Way) => page.do(() => page.press[road](way));

  it.each(["the bar open", "the bar closed", "the page loaded anew"])("takes shapes back one by one and draws them again, with %s", async (where) => {
    await draw("polygon", [10, 10], [20, 10], [20, 20]);
    await page.do(() => page.key("Enter"));
    await points([30, 30], [40, 40]);
    const sketch = table();
    const states = [await on.shapes("ada", sketch)];
    const layer = page.shown.map!.layers[0].id;
    await page.do(() => { void page.shown.draw.session.deleteFeature({ layerId: layer, table: sketch, tableId: tableId(), featureId: states[0][1].id, kind: "point" }); });
    states.push(await on.shapes("ada", sketch));
    await page.do(() => { void page.shown.draw.moveVertex({ layerId: layer, table: sketch, tableId: tableId(), featureId: states[0][0].id, kind: "polygon" }, 1, [25, 5]); });
    states.push(await on.shapes("ada", sketch));
    expect(states.map((shapes) => shapes.length)).toEqual([3, 2, 2]);
    expect(states[1]).not.toEqual(states[2]);

    if (where === "the bar closed") await page.do(() => closeDraw());
    if (where === "the page loaded anew") await page.reload();
    expect(page.words("undo")).toBe("Undo moving a corner in Sketch");
    await press("undo");
    expect(await on.shapes("ada", sketch)).toEqual(states[1]);
    expect(page.words("undo")).toBe("Undo deleting a shape in Sketch");
    await press("undo");
    expect(await on.shapes("ada", sketch)).toEqual(states[0]);
    expect(page.words("undo")).toBe("Undo drawing a shape in Sketch");
    // The map shows what is stored, and so does the bar.
    const [render] = Object.values(page.shown.renders) as { geojson?: { features: unknown[] } }[];
    expect(render.geojson!.features).toHaveLength(3);
    if (where === "the bar open") expect(page.shown.draw.session.session!.committed).toHaveLength(3);
    await press("redo");
    expect(await on.shapes("ada", sketch)).toEqual(states[1]);
    await press("redo");
    expect(await on.shapes("ada", sketch)).toEqual(states[2]);
    expect(page.words("redo")).toBe("Nothing to redo");
    expect(page.warned()).toBe("");
  });

  it("leaves an earlier rename alone, and takes it back only after the shape", async () => {
    await page.do(() => { void page.shown.mutations.patchMap({ name: "Renamed" }); });
    await points([10, 10]);
    const sketch = table();
    expect(await stored()).toEqual([10]);
    await press("undo");
    expect(await stored(sketch)).toEqual([]);
    expect(page.shown.map!.name).toBe("Renamed");
    expect(page.shown.map!.layers).toHaveLength(1);
    await press("undo");
    expect(page.shown.map!.name).toBe("Survey");
    expect(page.words("undo")).toBe("Nothing to undo");
  });

  it("pressed twice before the first answer takes back exactly the two newest shapes", async () => {
    await points([10, 10], [20, 20], [30, 30]);
    expect(await stored()).toEqual([10, 20, 30]);
    const first = page.hold("POST /api/maps/");
    await page.act(() => page.press[road]("undo"));
    await first.met;
    await page.act(() => page.press[road]("undo"));
    // The second waits for the first one's answer.
    await page.settle(1);
    expect(page.sent.filter((line) => line.endsWith("/undo"))).toHaveLength(1);
    first.go();
    await page.settle();
    expect(await stored()).toEqual([10]);
    expect(page.warned()).toBe("");
  });

  it("takes back the last point of an unfinished shape, and touches nothing stored", async () => {
    await points([10, 10], [20, 20]);
    await draw("line", [30, 30], [40, 40]);
    const steps = on.steps(), asked = page.sent.length;
    const drafted = () => page.shown.draw.mode.tool === "line" && page.words("undo") === "Undo the last point";
    expect(drafted()).toBe(true);
    expect(page.words("redo")).toBe("Nothing to redo");
    await press("undo");
    expect(drafted()).toBe(true);
    await press("redo");
    expect(drafted()).toBe(true);
    await press("undo");
    expect(page.words("undo")).toBe("Undo drawing a shape in Sketch");
    expect(page.sent).toHaveLength(asked);
    expect(on.steps()).toEqual(steps);
    expect(await stored()).toEqual([10, 20]);
    // No point is left, so the next one goes on in the history.
    await press("undo");
    expect(await stored()).toEqual([10]);
  });

  it("pressed quickly over a last point and on takes the point and one shape", async () => {
    await points([10, 10], [20, 20]);
    await draw("polygon", [30, 30]);
    await page.do(() => { page.press[road]("undo"); page.press[road]("undo"); });
    expect(await stored()).toEqual([10]);
  });

  it.each([["first", 0], ["next", 1]])("waits for the %s shape that is still on its way, and takes that one", async (_which, before) => {
    if (before) await points([10, 10]);
    await page.do(() => page.tool("point"));
    const way = page.hold(before ? "POST /api/sketches/" : "POST /api/maps/");
    await page.act(() => page.click([20, 20]));
    await way.met;
    await page.settle(1);
    expect(page.words("undo")).toBe("Undo your last change to the drawing");
    expect(page.historyButton("undo").disabled).toBe(false);
    await page.act(() => page.press[road]("undo"));
    await page.settle(1);
    expect(page.sent.some((line) => line.endsWith("/undo"))).toBe(false);
    way.go();
    await page.settle();
    expect(page.sent.filter((line) => line.endsWith("/undo"))).toHaveLength(1);
    expect(await stored()).toEqual(before ? [10] : []);
    expect(on.steps()).toHaveLength(before + 1);
    expect(page.warned()).toBe("");
    // A shape drawn afterwards comes after the undo.
    await page.do(() => page.click([30, 30]));
    expect(await stored()).toEqual(before ? [10, 30] : [30]);
  });

  it("takes nothing else when the shape it waited for was refused", async () => {
    await points([10, 10], [20, 20]);
    const way = Promise.withResolvers<void>();
    page.answer("POST /api/sketches/", () => Response.json({ error: { code: "invalid_request", message: "This sketch is full." } }, { status: 422 }), way.promise);
    await page.act(() => page.click([30, 30]));
    await page.act(() => page.press[road]("undo"));
    way.resolve();
    await page.settle();
    expect(page.notSaved()!.textContent).toContain("This sketch is full.");
    expect(await stored()).toEqual([10, 20]);
    await press("undo");
    expect(await stored()).toEqual([10]);
  });

  it("changes nothing when something was drawn between two presses, shows it and says so", async () => {
    await points([10, 10], [20, 20], [30, 30]);
    const sketch = table(), first = page.hold("POST /api/maps/");
    await page.act(() => page.press[road]("undo"));
    await first.met;
    await page.act(() => page.press[road]("undo"));
    // The first is done on the server; a program draws before its answer is here.
    expect(await stored()).toEqual([10, 20]);
    await on.add("ada", sketch, point(99));
    const before = on.steps();
    first.go();
    await page.settle();
    expect(await stored()).toEqual([10, 20, 99]);
    expect(on.steps()).toEqual(before);
    expect(page.warned()).toBe("Nothing was undone, because the map had a newer change. The map shows it now. Press Undo again to go on.");
    const [render] = Object.values(page.shown.renders) as { geojson?: { features: unknown[] } }[];
    expect(render.geojson!.features).toHaveLength(3);
    // Now it was seen, and the next press takes it.
    await press("undo");
    expect(await stored()).toEqual([10, 20]);
    expect(page.warned()).toBe("");
  });

  it("stops before a shape below its own that was not on the map at the press", async () => {
    await points([10, 10]);
    await on.add("ada", table(), point(99));
    // Drawn over it, and pressed while the layer still shows neither.
    const drawing = page.hold("GET /api/layers/", "before");
    await page.act(() => page.click([20, 20]));
    await drawing.met;
    await page.act(() => { page.press[road]("undo"); page.press[road]("undo"); });
    drawing.go();
    await page.settle();
    expect(await stored()).toEqual([10, 99]);
    expect(page.warned()).toContain("Nothing was undone");
    await press("undo");
    expect(await stored()).toEqual([10]);
    expect(page.warned()).toBe("");
  });

  it("takes one below its own that came onto the map with it", async () => {
    await points([10, 10]);
    await on.add("ada", table(), point(99));
    await page.do(() => page.click([20, 20]));
    const [render] = Object.values(page.shown.renders) as { geojson?: { features: unknown[] } }[];
    expect(render.geojson!.features).toHaveLength(3);
    await page.do(() => { page.press[road]("undo"); page.press[road]("undo"); });
    expect(await stored()).toEqual([10]);
    expect(page.warned()).toBe("");
  });

  it("shows a shape drawn elsewhere before it takes it", async () => {
    await points([10, 10]);
    await on.add("ada", table(), point(99));
    await press("undo");
    expect(await stored()).toEqual([10, 99]);
    expect(page.warned()).toContain("Nothing was undone");
    await press("undo");
    expect(await stored()).toEqual([10]);
  });
});

it("lets go of a selected shape that an undo takes away, and keeps one that comes back", async () => {
  await points([10, 10], [20, 20]);
  const [, second] = await on.shapes("ada", table());
  const selection = { layerId: page.shown.map!.layers[0].id, table: table(), tableId: tableId(), featureId: second.id, kind: "point" };
  await page.do(() => setDrawSelection(selection));
  expect(page.shown.draw.selectedRing!.geometry).toEqual(second.geometry);
  await page.do(() => page.press.key("undo"));
  expect(drawState().selected).toBeNull();
  await page.do(() => page.press.key("redo"));
  await page.do(() => setDrawSelection(selection));
  expect(page.shown.draw.selectedRing!.geometry).toEqual(second.geometry);
});

describe("a shape that another window has deleted", () => {
  const selection = (featureId: string, kind = "point") => ({ layerId: page.shown.map!.layers[0].id, table: table(), tableId: tableId(), featureId, kind });

  it("goes when it is deleted here as well, and a line says that it was", async () => {
    await points([10, 10], [20, 20]);
    const [first] = await on.shapes("ada", table());
    await page.do(() => setDrawSelection(selection(first.id)));
    await on.erase("ada", table(), first.id);
    await page.do(() => { void page.shown.draw.session.deleteFeature(selection(first.id)); });
    expect(page.said.at(-1)).toBe("This shape was already deleted.");
    expect(drawState().selected).toBeNull();
    expect(page.shown.draw.session.session!.committed).toHaveLength(1);
    // What took it is known now, and an undo brings the shape back.
    await page.do(() => page.press.key("undo"));
    expect((await stored()).sort()).toEqual([10, 20]);
  });

  it("goes when a corner of it is moved here", async () => {
    await points([10, 10]);
    const { featureId } = (await on.add("ada", table(), { kind: "polygon", geometry: { type: "Polygon", coordinates: [[[1, 1], [2, 1], [2, 2], [1, 1]]] } })).body;
    await page.do(() => page.shown.mutations.reload());
    await page.do(() => setDrawSelection(selection(featureId, "polygon")));
    await on.erase("ada", table(), featureId);
    await page.do(() => { void page.shown.draw.moveVertex(selection(featureId, "polygon"), 0, [3, 3]); });
    expect(page.said.at(-1)).toBe("This shape was deleted, so its corner did not move.");
    expect(drawState().selected).toBeNull();
    expect(await stored()).toEqual([10]);
  });
});

it("says whose a shape is that only somebody else can take back, to a key as well, and does nothing", async () => {
  await on.draw("bob", point(10));
  await page.reload();
  expect(page.words("undo")).toBe("Can’t undo bob drawing a shape in Sketch: only bob can change these shapes.");
  expect(page.historyButton("undo").getAttribute("aria-disabled")).toBe("true");
  const before = on.steps();
  await page.do(() => page.press.key("undo"));
  expect(page.sent.some((line) => line.endsWith("/undo"))).toBe(false);
  expect(on.steps()).toEqual(before);
  // The button has the reason in its hint; a key has only this.
  expect(page.warned()).toBe(page.words("undo"));
});

it.each(["key", "button"] as const)("goes on by the %s once the other person has taken their own shape back", async (way) => {
  await points([10, 10]);
  const mine = table();
  await on.draw("bob", point(50));
  await page.reload();
  expect(page.words("undo")).toBe("Can’t undo bob drawing a shape in Sketch 2: only bob can change these shapes.");
  expect((await on.replay("bob", "undo")).status).toBe(200);
  await page.do(() => page.press[way]("undo"));
  await page.settle();
  expect(await stored(mine)).toEqual([10]);
  await page.do(() => page.press[way]("undo"));
  expect(await stored(mine)).toEqual([]);
});

it("counts what is left when the bar closes on an undo", async () => {
  await points([10, 10], [20, 20], [30, 30]);
  await page.do(() => { page.press.key("undo"); closeDraw(); });
  expect(page.said.at(-1)).toMatch(/^Sketch saved · 2 shapes · /);
});

it("leaves the view where it is when the first shape brings its layer, and still frames one that arrives otherwise", async () => {
  await points([10, 10]);
  expect(page.shown.map!.layers).toHaveLength(1);
  expect(page.shown.selectedId).toBe(page.shown.map!.layers[0].id);
  expect(page.fits).toEqual([]);
  await points([20, 20]);
  await page.do(() => { page.press.key("undo"); page.press.key("undo"); });
  await page.do(() => page.press.key("redo"));
  expect(page.fits).toEqual([]);
  // A drawing that a program makes comes into view, as any new layer does.
  await on.draw("ada", point(50));
  await page.do(() => page.shown.mutations.reload());
  expect(page.shown.map!.layers).toHaveLength(2);
  expect(page.fits).toHaveLength(1);
});

describe("only what the map shows is taken", () => {
  /** How many shapes the map draws now. */
  const onScreen = () => (Object.values(page.shown.renders) as { geojson?: { features: unknown[] } }[])
    .reduce((all, { geojson }) => all + (geojson?.features.length ?? 0), 0);
  const press = (way: Way = "undo") => page.do(() => page.press.key(way));
  let sketch: string, drawn: string, layer: string;
  beforeEach(async () => {
    await points([10, 10], [20, 20]);
    sketch = table(); drawn = tableId(); layer = page.shown.map!.layers[0].id;
  });
  /** A press that takes nothing, says so, and brings the map up to date. */
  const refused = async (way: Way = "undo", words = `Nothing was ${way === "undo" ? "undone" : "redone"}, because the map had a newer change.`) => {
    const before = { shapes: await stored(sketch), steps: on.steps(), cursor: on.cursor() };
    await press(way);
    expect({ shapes: await stored(sketch), steps: on.steps(), cursor: on.cursor() }).toEqual(before);
    expect(page.warned()).toContain(words);
  };
  const takes = async (left: number[], way: Way = "undo") => {
    await press(way);
    expect(await stored(sketch)).toEqual(left);
    expect(page.warned()).toBe("");
  };

  const tiles = () => (page.shown.renders[layer] as { tiles?: { state: string } }).tiles?.state;
  /** The server has made the tiles, and the page knows where they are. */
  const made = async () => {
    await tileBuildsSettled();
    for (let turns = 0; tiles() !== "ready"; turns += 1) {
      if (turns > 60) throw new Error("The tiles never came.");
      await page.act(() => {}); await new Promise((go) => setTimeout(go, 100));
    }
  };
  const preparing = "Nothing was undone, because the drawing is still being prepared. Press Undo again once the map shows it.";
  const failed = "Nothing was undone, because “Sketch” could not be drawn.";

  it("not a shape that was away while its layer was drawn, and is back by now", async () => {
    // Another window takes the newest shape back just before the layer is
    // read, and draws it again after. The history names it all along.
    const drawing = page.hold("GET /api/layers/", "before");
    await page.reload(1);
    await drawing.met;
    expect(page.words("undo")).toBe("Undo drawing a shape in Sketch");
    await on.replay("ada", "undo");
    drawing.go();
    await page.settle();
    expect(onScreen()).toBe(1);
    await on.replay("ada", "redo");
    await refused();
    expect(onScreen()).toBe(2);
    await takes([10]);
  });

  it.each(["before", "after"] as const)("not one that a history read %s the drawings knows of alone", async (when) => {
    const late = page.hold(when === "before" ? "GET /api/layers/" : `GET /api/maps/${on.mapId}/history`, "after");
    await page.reload(1);
    await late.met;
    await on.add("ada", sketch, point(99));
    late.go();
    await page.settle();
    expect(onScreen()).toBe(2);
    // Whichever step the button names, the shape was not on the map.
    await refused();
    expect(onScreen()).toBe(3);
    await takes([10, 20]);
  });

  it("nor one drawn while the assistant's answer was read", async () => {
    const history = page.hold(`GET /api/maps/${on.mapId}/history`, "before");
    await page.act(() => { void page.shown.mutations.turn(async () => {}); });
    await history.met;
    await page.settle(1);
    await on.add("ada", sketch, point(99));
    history.go();
    await page.settle();
    expect(page.words("undo")).toBe("Undo drawing a shape in Sketch");
    await refused();
    await takes([10, 20]);
  });

  it("nor while the layer is not drawn yet, which is said", async () => {
    const drawing = page.hold("GET /api/layers/", "before");
    await page.reload(1);
    await drawing.met;
    await page.act(() => page.press.key("undo"));
    // It is said at the press, and no longer than it is so.
    expect(page.warned()).toBe(preparing);
    await page.settle(1);
    expect(page.warned()).toBe(preparing);
    drawing.go();
    await page.settle();
    expect(await stored(sketch)).toEqual([10, 20]);
    expect(page.warned()).toBe("");
    await takes([10]);
  });

  it("nor where the layer could not be drawn, which is tried again", async () => {
    page.answer("GET /api/layers/", () => Response.json({ error: { code: "query_timeout", message: "Too slow." } }, { status: 422 }));
    await page.reload();
    expect(onScreen()).toBe(0);
    const again = page.hold("GET /api/layers/", "before");
    await page.act(() => page.press.key("undo"));
    await again.met;
    expect(page.warned()).toBe(`${failed} The map tries again now. Press Undo again once it shows the drawing.`);
    again.go();
    await page.settle();
    expect(await stored(sketch)).toEqual([10, 20]);
    expect(page.warned()).toBe("");
    expect(onScreen()).toBe(2);
    await takes([10]);
  });

  it("nor while the tiles of a large drawing are being made, or are not on the map yet", async () => {
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "1");
    await on.add("ada", sketch, point(30));
    await page.reload();
    expect(tiles()).toBe("building");
    const asked = page.sent.length;
    await refused("undo", preparing);
    await made();
    await refused("undo", preparing);
    await page.drawTiles();
    await page.settle();
    expect(page.warned()).toBe("");
    // No press before this one made the page read the map again.
    expect(page.sent.slice(asked).filter((line) => line === `GET /api/maps/${on.mapId}`)).toEqual([]);
    // Two quick presses go by the tiles that are on the map, and a later one
    // by what this page has made of them, while new ones are being made.
    await page.do(() => { page.press.key("undo"); page.press.key("undo"); });
    expect(await stored(sketch)).toEqual([10]);
    expect(page.warned()).toBe("");
    await takes([10, 20], "redo");
    expect(tiles()).toBe("building");
    // What another window brings back is seen first.
    await on.replay("ada", "redo");
    await page.do(() => { void page.shown.mutations.patchMap({ name: "Renamed" }); });
    await press();
    expect(page.shown.map!.name).toBe("Survey");
    expect(page.words("undo")).toBe("Undo drawing a shape in Sketch");
    await refused("undo", preparing);
    await refused("undo", preparing);
    await made(); await page.drawTiles();
    await takes([10, 20]);
    await tileBuildsSettled(); resetTileBuilds(); resetTileArchives();
  }, 60_000);

  it("nor where a tile of a large drawing has failed for good, which is asked for again", async () => {
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "1");
    await page.reload();
    await made(); await page.failTiles();
    const asked = page.sent.length;
    await refused("undo", `${failed} The map tries again now. Press Undo again once it shows the drawing.`);
    expect(page.sent.slice(asked)).toContain(`GET /api/layers/${layer}/render`);
    // Now they are on their way, until they have failed again.
    await refused("undo", preparing);
    await page.failTiles();
    await page.settle();
    expect(page.warned()).toBe(`${failed} Press Undo again and the map tries once more.`);
    await refused("undo", `${failed} The map tries again now.`);
    await page.drawTiles();
    await page.settle();
    expect(page.warned()).toBe("");
    await takes([10]);
    await takes([10, 20], "redo");
    // The same where older tiles are on the map and only the new ones fail.
    await made(); await page.drawTiles();
    await on.add("ada", sketch, point(99));
    await refused("undo", preparing);
    await made(); await page.failTiles();
    await refused("undo", failed);
    await page.drawTiles();
    await takes([10, 20]);
    await tileBuildsSettled(); resetTileBuilds(); resetTileArchives();
  }, 60_000);

  it("nor what came onto the map only while the press waited behind another", async () => {
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "1");
    await on.add("ada", sketch, point(99));
    await page.do(() => page.click([30, 30]));
    await made();
    const first = page.hold("POST /api/maps/");
    await page.act(() => { page.press.key("undo"); page.press.key("undo"); });
    await first.met;
    await page.drawTiles();
    first.go();
    await page.settle();
    // Its own shape went, and the one under it is seen by now: nothing is
    // being prepared that the words could speak of.
    expect(await stored(sketch)).toEqual([10, 20, 99]);
    expect(page.warned()).toBe("Nothing was undone, because the map had a newer change. The map shows it now. Press Undo again to go on.");
    await takes([10, 20]);
    await tileBuildsSettled(); resetTileBuilds(); resetTileArchives();
  }, 60_000);

  it("nor promises another try that nobody has asked for yet", async () => {
    await on.add("ada", sketch, point(99));
    const broken = () => page.answer("GET /api/layers/", () => Response.json({ error: { code: "query_timeout", message: "Too slow." } }, { status: 422 }));
    // Refused as another change, then as the map is read again for it, and
    // after each further try that failed: nothing is under way then.
    for (let tries = 0; tries < 3; tries += 1) {
      broken();
      await refused("undo", `${failed} Press Undo again and the map tries once more.`);
    }
    await refused("undo", "");
    expect(page.warned()).toBe("");
    await takes([10, 20]);
  });

  it("and all of it however long the history takes to read", async () => {
    page.slow(`GET /api/maps/${on.mapId}/history`, 1_500);
    await page.reload();
    await page.do(() => page.press.button("undo"));
    expect(await stored(sketch)).toEqual([10]);
    expect(page.warned()).toBe("");
    await on.add("ada", sketch, point(99));
    await refused();
    await takes([10]);
    await takes([]);
  }, 60_000);

  it("in two windows of one person, whichever takes and redoes", async () => {
    await page.reload();
    await on.replay("ada", "undo");
    await on.replay("ada", "redo");
    await refused();
    await takes([10]);
    // The same for a step to redo: the other window did it and took it back.
    await page.reload();
    await on.replay("ada", "redo");
    await on.replay("ada", "undo");
    await refused("redo");
    await takes([10, 20], "redo");
    // Several at once stand on what was shown, and on what each one made of it.
    await page.do(() => { page.press.key("undo"); page.press.key("undo"); page.press.key("redo"); });
    expect(await stored(sketch)).toEqual([10]);
    expect(page.warned()).toBe("");
  });

  it("where two maps show one drawing, and it is changed on the other", async () => {
    const scope = testAccountScope(undefined, "ada"), other = createMap(scope, "Second").id;
    await createLayer(scope, other, { name: "Reader", sql: `SELECT * FROM ${sketch}` }, { expectedRevision: on.revision(other) });
    await page.reload();
    const second = await on.shapes("ada", sketch);
    page.close();
    page = await drawingPage("ada", other);
    expect(onScreen()).toBe(2);
    await page.do(() => { void page.shown.draw.session.deleteFeature({ layerId: layer, table: sketch, tableId: drawn, featureId: second[1].id, kind: "point" }); });
    expect(onScreen()).toBe(1);
    // The step stands in the history of the map it was drawn on, not here.
    await press();
    expect(await stored(sketch)).toEqual([10]);
    page.close();
    page = await drawingPage("ada", on.mapId);
    expect(page.words("undo")).toBe("Undo deleting a shape in Sketch");
    await on.add("ada", sketch, point(99));
    await refused();
    await takes([10]);
    await takes([10, 20]);
  });

  it.each([
    ["leaves the shape out", (from: string) => `SELECT * FROM ${from} WHERE kind = 'line'`, 0],
    ["does not read the drawing at all", () => "SELECT ST_Point(1, 1) AS geom", 1],
  ])("where the layer's own query %s", async (_what, sql, drawn) => {
    await page.do(() => { void page.shown.mutations.patchLayer(layer, { sql: sql(sketch) }); });
    await page.reload();
    expect(onScreen()).toBe(drawn);
    await on.add("ada", sketch, point(99));
    // Nothing more can be shown of it than its name on the button.
    await refused();
    expect(page.words("undo")).toBe("Undo drawing a shape in Sketch");
    expect(onScreen()).toBe(drawn);
    await takes([10, 20]);
  });
});

it("does not take a shape again that somebody drew again after it was taken back here", async () => {
  await points([10, 10], [20, 20]);
  await page.do(() => page.press.key("undo"));
  expect(await stored()).toEqual([10]);
  expect((await on.replay("ada", "redo")).status).toBe(200);
  // The page learns of it only with the rename that it takes back.
  await page.do(() => { void page.shown.mutations.patchMap({ name: "Renamed" }); });
  await page.do(() => { page.press.key("undo"); page.press.key("undo"); });
  expect(page.shown.map!.name).toBe("Survey");
  expect(await stored()).toEqual([10, 20]);
  expect(page.warned()).toContain("Nothing was undone");
  await page.do(() => page.press.key("undo"));
  expect(await stored()).toEqual([10]);
});

describe("a press that takes nothing says so", () => {
  const newer = "Nothing was undone, because the map had a newer change.";

  it("and that the next one works, where it will", async () => {
    await points([10, 10]);
    await on.add("ada", table(), point(99));
    const history = page.hold(`GET /api/maps/${on.mapId}/history`, "before");
    await page.act(() => page.press.key("undo"));
    await history.met;
    await page.settle(1);
    // Nothing is promised before it is known.
    expect(page.warned()).toBe(newer);
    history.go();
    await page.settle();
    expect(page.warned()).toBe(`${newer} The map shows it now. Press Undo again to go on.`);
    await page.do(() => page.press.key("undo"));
    expect(await stored()).toEqual([10]);
  });

  it.each(["one press", "two at once"])("and that only somebody else can go on, where the newer shape is theirs, after %s", async (how) => {
    const theirs = (await on.draw("bob", point(50))).body;
    await page.do(() => page.shown.mutations.reload());
    await points([10, 10]);
    await on.add("bob", theirs.table, point(60));
    const before = on.steps();
    await page.do(() => { page.press.key("undo"); if (how !== "one press") page.press.key("undo"); });
    expect(on.steps()).toEqual(before);
    expect(page.warned()).toBe(`${newer} The map shows it now. ${page.words("undo")}`);
    expect(page.words("undo")).toBe("Can’t undo bob drawing a shape in Sketch: only bob can change these shapes.");
  });

  it("and that nothing is left, where the newer change took it along", async () => {
    await points([10, 10]);
    const [layer] = page.shown.map!.layers;
    const answer = Response.json({ error: { code: "history_changed", message: "Changed." } }, { status: 409 });
    page.answer(`POST /api/maps/${on.mapId}/undo`, () => answer);
    metadataDb().prepare("DELETE FROM map_history WHERE map_id = ?").run(on.mapId);
    await page.do(() => page.press.key("undo"));
    expect(page.warned()).toBe(`${newer} The map shows it now. There is nothing left to undo.`);
    expect(page.shown.map!.layers.map(({ id }) => id)).toEqual([layer.id]);
  });

  it("and is no unsaved change, where somebody saved a newer version of the map", async () => {
    await points([10, 10]);
    await on.draw("bob", point(50));
    await page.do(() => page.press.key("undo"));
    const { sequence } = page.shown.mutations;
    expect([sequence.stale, sequence.haltedStep]).toEqual([true, "undo"]);
    // So Back in the browser has nothing to stay for.
    expect(savesRefused()).toBe(false);
    expect(await stored()).toEqual([10]);
  });

  it("as little as a publication that is refused for it, while a change of the map refused for it is one", async () => {
    await points([10, 10]);
    await on.draw("bob", point(50));
    const { mutations } = page.shown;
    let answered = 0;
    await page.do(async () => { answered = (await mutations.request(`/api/maps/${on.mapId}/publish`, { method: "POST", body: "{}" })).status; });
    expect([answered, mutations.sequence.stale, mutations.sequence.haltedStep, savesRefused()]).toEqual([409, true, null, false]);
    await page.do(() => { mutations.patchMap({ name: "Harbour" }); });
    expect(savesRefused()).toBe(true);
  });

  const refuse = (code: string, message: string, status = 409) => page.answer(`POST /api/maps/${on.mapId}/undo`, () => Response.json({ error: { code, message } }, { status }));

  it.each([
    ["storage_full", "The data folder is nearly full. Free space, then try again."],
    ["sketch_gone", "The drawing was replaced meanwhile. Nothing was written."],
    ["input_changed", "The dataset changed."],
  ])("for a refusal of its own: %s", async (code, message) => {
    await points([10, 10], [20, 20]);
    refuse(code, message);
    await page.do(() => page.press.key("undo"));
    expect(page.warned()).toBe(message);
    expect(await stored()).toEqual([10, 20]);
    await page.do(() => page.press.key("undo"));
    expect(page.warned()).toBe("");
    expect(await stored()).toEqual([10]);
  });

  it("until the next change, which makes it something else that a press would take", async () => {
    await points([10, 10]);
    refuse("input_changed", "The dataset changed.");
    await page.do(() => page.press.key("undo"));
    expect(page.warned()).toBe("The dataset changed.");
    await points([20, 20]);
    expect(page.warned()).toBe("");
    // The same where somebody else saved a newer version, which has words of its own.
    await on.add("ada", table(), point(99));
    await page.do(() => page.press.key("undo"));
    expect(page.warned()).toBe(`${newer} The map shows it now. Press Undo again to go on.`);
    await on.rename("bob", "Renamed");
    await page.do(() => page.press.key("undo"));
    expect(page.shown.mutations.sequence.stale).toBe(true);
    expect(page.warned()).toBe("");
  });

  it("but not where there is nothing to undo any more", async () => {
    await points([10, 10]);
    refuse("invalid_request", "Nothing to undo.");
    await page.do(() => page.press.key("undo"));
    expect(page.warned()).toBe("");
  });

  it("while the drawer may not change the map, and goes on once they may again", async () => {
    page.close();
    const drawn = (await on.draw("bob", point(10))).body;
    await on.add("bob", drawn.table, point(20));
    await on.add("bob", drawn.table, point(30));
    page = await drawingPage("bob", on.mapId);
    const role = (as: string) => metadataDb().prepare("UPDATE project_people SET role = ? WHERE account_id = 'bob'").run(as);
    const [first, second] = await on.shapes("bob", drawn.table);
    const at = async () => lngs(await on.shapes("bob", drawn.table));
    // His page is open. He is a viewer now, and still takes his shapes away and moves on.
    role("viewer");
    await page.do(() => { void page.shown.draw.session.deleteFeature({ layerId: drawn.layerId, table: drawn.table, tableId: drawn.tableId, featureId: second.id, kind: "point" }); });
    expect(await at()).toEqual([10, 30]);
    await page.do(() => page.press.key("undo"));
    expect(await at()).toEqual([10, 30]);
    expect(page.warned()).toContain("Can’t undo");
    role("editor");
    // Every press now takes a step or says why not, and the deleted shape stays away.
    for (const left of [[10], []]) {
      await page.do(() => page.press.key("undo"));
      expect(await at()).toEqual(left);
      expect(page.warned()).toBe("");
    }
    expect(page.words("undo")).toBe("Nothing to undo");
    for (const back of [[10], [10, 30]]) {
      await page.do(() => page.press.key("redo"));
      expect(await at()).toEqual(back);
    }
    expect((await on.shapes("bob", drawn.table))[0]).toEqual(first);
    expect(page.words("redo")).toBe("Nothing to redo");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawnMap, point, type DrawnMap, type Way } from "@/lib/test-support/drawn-map";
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

const table = () => page.shown.draw.session.session!.table;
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
    await page.do(() => { void page.shown.draw.session.deleteFeature({ layerId: layer, table: sketch, featureId: states[0][1].id, kind: "point" }); });
    states.push(await on.shapes("ada", sketch));
    await page.do(() => { void page.shown.draw.moveVertex({ layerId: layer, table: sketch, featureId: states[0][0].id, kind: "polygon" }, 1, [25, 5]); });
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
    expect(page.said).toEqual(["This sketch is full."]);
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

  it("stops before a shape that it has not shown, below its own", async () => {
    await points([10, 10]);
    await on.add("ada", table(), point(99));
    await page.do(() => page.click([20, 20]));
    expect(await stored()).toEqual([10, 99, 20]);
    await page.do(() => { page.press[road]("undo"); page.press[road]("undo"); });
    expect(await stored()).toEqual([10, 99]);
    expect(page.warned()).toContain("Nothing was undone");
    await press("undo");
    expect(await stored()).toEqual([10]);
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
  const selection = { layerId: page.shown.map!.layers[0].id, table: table(), featureId: second.id, kind: "point" };
  await page.do(() => setDrawSelection(selection));
  expect(page.shown.draw.selectedRing!.geometry).toEqual(second.geometry);
  await page.do(() => page.press.key("undo"));
  expect(drawState().selected).toBeNull();
  await page.do(() => page.press.key("redo"));
  await page.do(() => setDrawSelection(selection));
  expect(page.shown.draw.selectedRing!.geometry).toEqual(second.geometry);
});

it("says whose a shape is that only somebody else can take back, and does nothing", async () => {
  await on.draw("bob", point(10));
  await page.reload();
  expect(page.words("undo")).toBe("Can’t undo bob drawing a shape in Sketch: only bob can change these shapes.");
  expect(page.historyButton("undo").disabled).toBe(true);
  const before = on.steps();
  await page.do(() => page.press.key("undo"));
  expect(page.sent.some((line) => line.endsWith("/undo"))).toBe(false);
  expect(on.steps()).toEqual(before);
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

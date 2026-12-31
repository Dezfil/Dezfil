import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawnMap, point, type DrawnMap } from "@/lib/test-support/drawn-map";
import { savesOpen, savesRefused } from "../../auth/open-saves";
import { drawingPage, type DrawingPage } from "../../testing/drawing-page";

/**
 * A drawn shape that the server has not taken stays on the map and is sent
 * again, over the shipped routes and the real store: once for each time it
 * was drawn, also where the server had taken it and only its answer was lost.
 */

let on: DrawnMap, page: DrawingPage;
beforeEach(async () => { on = await drawnMap(); page = await drawingPage("ada", on.mapId); });
afterEach(async () => { page.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); await on.close(); });

const FIRST = "POST /api/maps/", NEXT = "POST /api/sketches/";
const table = () => page.shown.draw.session.session!.table;
const draw = async (...at: [number, number][]) => {
  await page.do(() => page.tool("point"));
  for (const place of at) await page.do(() => page.click(place));
};
const stored = async (of = table()) => (await on.shapes("ada", of)).map(({ geometry }) => (geometry.coordinates as [number, number])[0]);
const waiting = () => page.shown.draw.session.waiting.map(({ geometry }) => (geometry as { coordinates: number[] }).coordinates[0]);
/** The page asks again by itself, a second and more later. */
const inTime = (done: () => void | Promise<void>) => act(async () => { await vi.waitFor(done, { timeout: 8_000, interval: 50 }); });
const busy = () => Response.json({ error: { code: "server_busy", message: "The server is busy." } }, { status: 503 });
const broken = () => Response.json({ error: { code: "internal", message: "Broken." } }, { status: 500 });

describe.each([["first", 0], ["next", 1]] as const)("the %s shape of a drawing", (_which, before) => {
  const way = before ? NEXT : FIRST;
  beforeEach(async () => { if (before) await draw([10, 10]); });
  const all = before ? [10, 20] : [20];

  it("waits on the map while the server is busy, and is stored once it answers", async () => {
    page.answer(way, busy);
    await draw([20, 20]);
    expect(waiting()).toEqual([20]);
    expect(page.said).toEqual([]);
    await inTime(() => expect(waiting()).toEqual([]));
    expect(await stored()).toEqual(all);
  });

  it("is sent again over a short loss of the network", async () => {
    page.lose(way); page.lose(way);
    await draw([20, 20]);
    expect(waiting()).toEqual([20]);
    await inTime(() => expect(waiting()).toEqual([]));
    expect(await stored()).toEqual(all);
    expect(page.said).toEqual([]);
  });

  it("is there once where only the answer was lost", async () => {
    page.lose(way, "back");
    await draw([20, 20]);
    await inTime(() => expect(waiting()).toEqual([]));
    expect(await stored()).toEqual(all);
    expect(page.shown.map!.layers).toHaveLength(1);
    expect(on.steps()).toHaveLength(all.length);
    // The page goes on: nothing says that the map was changed elsewhere.
    expect(page.shown.mutations.stale).toBe(false);
    await draw([30, 30]);
    expect(await stored()).toEqual([...all, 30]);
  });

  it("stays where the server refused it, and is stored by another try", async () => {
    page.answer(way, broken);
    await draw([20, 20]);
    expect(waiting()).toEqual([20]);
    await page.do(() => page.shown.draw.session.tryAgain());
    expect(waiting()).toEqual([]);
    expect(await stored()).toEqual(all);
  });
});

const refusal = (message: string) => () => Response.json({ error: { code: "invalid_request", message } }, { status: 422 });
const press = (name: string) => page.do(() => page.notSaved()!.querySelectorAll("button").find((button) => button.textContent === name)!.click());

it("says beside the map which shapes were refused and why, until they are stored or let go", async () => {
  await draw([10, 10]);
  page.answer(NEXT, broken);
  await draw([20, 20]);
  expect(page.notSaved()!.textContent).toBe("A drawn shape is not savedThe server had a problem. The shape is still on this map.Try againRemove shape");
  page.answer(NEXT, refusal("This sketch is full"));
  await draw([30, 30]);
  expect(page.notSaved()!.textContent).toBe("2 drawn shapes are not savedThis sketch is full. The shapes are still on this map.Try againRemove shapes");
  // A page that is left now would drop them, so it asks.
  expect(savesRefused()).toBe(true);
  page.answer(NEXT, refusal("This sketch is full"));
  await press("Try again");
  expect(waiting()).toEqual([20]);
  expect(await stored()).toEqual([10, 30]);
  await press("Remove shape");
  expect([waiting(), page.notSaved(), savesRefused()]).toEqual([[], null, false]);
  expect(await stored()).toEqual([10, 30]);
  // The next one is stored as ever.
  await draw([40, 40]);
  expect(await stored()).toEqual([10, 30, 40]);
});

describe("a first shape whose answer was lost", () => {
  it("keeps its turn, so that a change made meanwhile comes after it", async () => {
    page.lose(FIRST, "back"); page.answer(FIRST, busy);
    await draw([20, 20]);
    const saves = page.shown.mutations.sequence.saves;
    // The next try is a while away; until then the page says that it waits.
    await page.act(() => { void page.shown.mutations.patchMap({ name: "Mine" }); });
    await page.settle();
    expect(page.sent.some((line) => line.startsWith("PATCH /api/maps/"))).toBe(false);
    expect([waiting(), saves.snapshot().since !== null, savesOpen()]).toEqual([[20], true, true]);
    await inTime(() => expect(waiting()).toEqual([]));
    await page.settle();
    expect([page.shown.mutations.stale, page.shown.map!.name, page.shown.map!.layers.length, page.notSaved()]).toEqual([false, "Mine", 1, null]);
    expect(await stored()).toEqual([20]);
    expect((await on.call<{ name: string }>("ada", on.route.map, { id: on.mapId }, "GET")).body.name).toBe("Mine");
  });
});

it("tells a page that is left that a shape is on its way", async () => {
  const way = page.hold(FIRST, "before");
  await page.act(() => { page.tool("point"); });
  await page.act(() => page.click([20, 20]));
  await way.met;
  expect(savesOpen()).toBe(true);
  way.go();
  await page.settle();
  expect(savesOpen()).toBe(false);
});

describe("on a map that somebody else has changed meanwhile", () => {
  it("a first shape is stored all the same, and the page shows the map as it is now", async () => {
    await on.rename("bob", "Renamed");
    await draw([20, 20], [30, 30]);
    expect(waiting()).toEqual([]);
    expect([page.shown.map!.name, page.shown.map!.layers.length, page.shown.mutations.stale]).toEqual(["Renamed", 1, false]);
    expect(await stored()).toEqual([20, 30]);
    expect([page.said, page.notSaved()]).toEqual([[], null]);
    // The next change is made on that map too.
    await page.do(() => { void page.shown.mutations.patchMap({ name: "Mine" }); });
    expect([page.shown.map!.name, page.shown.mutations.stale]).toEqual(["Mine", false]);
    // And the shape is the newest step of its history.
    await page.do(() => page.press.button("undo"));
    await page.do(() => page.press.button("undo"));
    expect(await stored()).toEqual([20]);
  });

  it("two people begin to draw at once, and neither loses a shape", async () => {
    const mine = page.hold(FIRST, "before");
    await page.act(() => { page.tool("point"); });
    await page.act(() => page.click([20, 20]));
    await mine.met;
    await on.draw("bob", point(50));
    mine.go();
    await page.settle();
    expect(waiting()).toEqual([]);
    expect(page.shown.map!.layers).toHaveLength(2);
    expect(await stored()).toEqual([20]);
  });

  it("a first shape waits beside a change that is not saved, and is stored once the map was loaded anew", async () => {
    page.answer("PATCH /api/maps/", refusal("No."));
    await page.do(() => { void page.shown.mutations.patchMap({ name: "Mine" }); });
    await on.rename("bob", "Renamed");
    // Both are drawn before the first is answered: the tools are off after it.
    const first = page.hold(FIRST, "before");
    await page.act(() => { page.tool("point"); });
    await page.act(() => page.click([20, 20], [30, 30]));
    first.go();
    await page.settle();
    expect(page.shown.mutations.stale).toBe(true);
    expect(waiting()).toEqual([20, 30]);
    // The map's own card speaks for them: nothing is sent before a reload.
    expect(page.notSaved()).toBeNull();
    await page.recover();
    expect(waiting()).toEqual([]);
    expect(page.shown.map!.name).toBe("Renamed");
    const { layers } = page.shown.map!;
    expect(layers).toHaveLength(1);
    expect(await stored(layers[0].sql.split(" ").at(-1))).toEqual([20, 30]);
  });
});

it("deletes a shape and moves a corner once the network is back, also where only the answer was lost", async () => {
  await draw([10, 10], [20, 20], [30, 30]);
  const sketch = table(), { layerId, tableId } = page.shown.draw.session.session!, shapes = await on.shapes("ada", sketch);
  const remove = (at: number) => page.do(() => { void page.shown.draw.session.deleteFeature({ layerId, table: sketch, tableId, featureId: shapes[at].id, kind: "point" }); });
  page.lose("DELETE /api/sketches/");
  await remove(0);
  expect(await stored()).toEqual([20, 30]);
  page.lose("DELETE /api/sketches/", "back");
  await remove(1);
  expect(await stored()).toEqual([30]);
  expect(page.shown.draw.session.session!.committed).toHaveLength(1);
  expect(page.said).toEqual([]);
  // The step that was made without a word is the next one to take back.
  expect(page.words("undo")).toBe("Undo deleting a shape in Sketch");
  await page.do(() => page.press.button("undo"));
  expect(await stored()).toEqual([20, 30]);
});

it("goes on in a new layer after the drawing's own was deleted with the bar open", async () => {
  await draw([10, 10], [20, 20]);
  const old = page.shown.draw.session.session!;
  await page.do(() => { void page.shown.mutations.request(`/api/sketches/${old.table}`, { method: "DELETE" }); });
  await page.do(() => page.shown.mutations.reload());
  expect(page.shown.map!.layers).toEqual([]);
  await draw([30, 30], [40, 40]);
  const now = page.shown.draw.session.session!;
  expect(now.layerId).not.toBe(old.layerId);
  expect(now.committed).toHaveLength(2);
  expect(page.shown.map!.layers.map(({ id }) => id)).toEqual([now.layerId]);
  expect(await stored()).toEqual([30, 40]);
  expect([page.said, page.notSaved(), page.shown.mutations.stale]).toEqual([["Sketch was removed. Your next shapes are in a new layer."], null, false]);
});

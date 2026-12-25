import type * as maplibregl from "maplibre-gl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachPatientImagery, styleComesBack } from "./patient-imagery";

const HERE = "http://app.example";
beforeEach(() => { vi.useFakeTimers({ now: 0 }); vi.spyOn(Math, "random").mockReturnValue(0); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type Tile = { x: number; y: number; z: number };
/** A map as far as its events and its sources go. */
function fakeMap() {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  const sources: Record<string, { tiles: string[] }> = {
    imagery: { tiles: [`${HERE}/api/basemaps/satellite/tiles/{z}/{x}/{y}`] },
    elsewhere: { tiles: ["https://tiles.example/{z}/{x}/{y}.png"] },
  };
  const asked: { at: number; tiles: number[] }[] = [];
  const map = {
    on: (name: string, listener: (event: unknown) => void) => { (listeners[name] ??= []).push(listener); },
    getSource: (id: string) => sources[id],
    refreshTiles: (_source: string, tiles: Tile[]) => { asked.push({ at: Date.now(), tiles: tiles.map((tile) => tile.x) }); },
  };
  attachPatientImagery(map as unknown as maplibregl.Map, HERE);
  const fire = (name: string, event: object = {}) => { for (const listener of listeners[name] ?? []) listener(event); };
  const tile = (x: number) => ({ tileID: { canonical: { x, y: 1, z: 4 } } });
  return {
    asked, sources, fire,
    fails: (x: number, error: unknown = { status: 503 }, sourceId = "imagery") => fire("error", { sourceId, error, tile: tile(x) }),
    loads: (x: number, sourceId = "imagery") => fire("sourcedata", { sourceId, tile: tile(x) }),
  };
}

it("asks with the newest few tiles after a wait, and for the rest once one is there", async () => {
  const c = fakeMap();
  for (let x = 0; x < 10; x++) c.fails(x);
  await vi.advanceTimersByTimeAsync(999);
  expect(c.asked).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(c.asked).toEqual([{ at: 1_000, tiles: [6, 7, 8, 9] }]);
  c.loads(6); c.loads(7);
  expect(c.asked.slice(1)).toEqual([{ at: 1_000, tiles: [0, 1, 2, 3, 4, 5] }]);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(c.asked).toHaveLength(2);
});

it("asks later each time while the server stays busy, a few tiles at a time", async () => {
  const c = fakeMap();
  for (let x = 0; x < 30; x++) c.fails(x);
  for (let round = 0; round < 6; round++) {
    await vi.advanceTimersByTimeAsync(1_000 * 2 ** round);
    expect(c.asked).toHaveLength(round + 1);
    for (const x of c.asked[round].tiles) c.fails(x, round % 2 ? { status: 429 } : new TypeError("Failed to fetch"));
  }
  expect(c.asked.every(({ tiles }) => tiles.length === 4)).toBe(true);
  expect(c.asked.map(({ at }) => at)).toEqual([1_000, 3_000, 7_000, 15_000, 31_000, 63_000]);
});

it("leaves other servers' tiles, and tiles that were answered, as they are", async () => {
  const c = fakeMap();
  c.fails(1, { status: 503 }, "elsewhere"); c.fails(2, { status: 404 }); c.fails(3, { status: 500 }); c.fails(4, new Error("Could not decode the image"));
  c.fire("error", { error: { status: 503 } });
  await vi.advanceTimersByTimeAsync(120_000);
  expect(c.asked).toEqual([]);
});

it("forgets the tiles of a style that is gone, and stops with the map", async () => {
  const c = fakeMap();
  c.fails(1); delete c.sources.imagery; c.fire("styledata");
  await vi.advanceTimersByTimeAsync(5_000);
  expect(c.asked).toEqual([]);
  const d = fakeMap();
  d.fails(1); d.fire("remove");
  await vi.advanceTimersByTimeAsync(5_000);
  expect(d.asked).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it("says that a style can be drawn after all once its server answers", async () => {
  const answers = [new Response("Come back later.", { status: 503 }), Response.json({ version: 8 })];
  const fetch = vi.fn(async () => answers.shift()!);
  vi.stubGlobal("fetch", fetch);
  const back = styleComesBack("/api/basemaps/satellite/style.json", { status: 503 }, HERE);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await back).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  ["of another server", "https://tiles.example/style.json", { status: 503 }],
  ["that was refused", "/api/basemaps/satellite/style.json", { status: 404 }],
  ["that is no style", "/api/basemaps/satellite/style.json", new Error("layers[0]: missing required property \"type\"")],
])("asks nothing about a style %s", async (_what, url, error) => {
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  expect(await styleComesBack(url, error, HERE)).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

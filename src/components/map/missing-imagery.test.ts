import type * as maplibregl from "maplibre-gl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachMissingImagery, type MissingImagery } from "./missing-imagery";

/**
 * The satellite images a map waits for in vain. The map itself says nothing
 * of a tile that failed: the place stays black.
 */
beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => vi.useRealTimers());

const TILES = "http://app.example/api/basemaps/satellite/tiles/{z}/{x}/{y}";
/** A map as far as its events, its sources and the tiles in its view go. */
function fakeMap(tiles: string[] = [TILES]) {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  let sources: Record<string, object> = { satellite: { type: "raster", tiles, tileSize: 256 } };
  let view = [1, 2];
  const told: MissingImagery[] = [];
  const map = {
    on: (name: string, listener: (event: unknown) => void) => { (listeners[name] ??= []).push(listener); },
    getSource: (id: string) => sources[id],
    coveringTiles: () => view.map((x) => ({ canonical: { z: 4, x, y: 1 } })),
  };
  attachMissingImagery(map as unknown as maplibregl.Map, (missing) => told.push(missing));
  const fire = (name: string, event: object = {}) => { for (const listener of listeners[name] ?? []) listener(event); };
  const tile = (x: number, state: string) => ({ state, tileID: { canonical: { x, y: 1, z: 4 } } });
  return {
    told, fire,
    fails: (...tiles: number[]) => tiles.forEach((x) => fire("error", { sourceId: "satellite", error: { status: 502 }, tile: tile(x, "errored") })),
    loads: (...tiles: number[]) => tiles.forEach((x) => fire("sourcedata", { sourceId: "satellite", tile: tile(x, "loaded") })),
    absent: (x: number) => fire("sourcedata", { sourceId: "satellite", tile: tile(x, "errored") }),
    look: (...tiles: number[]) => { view = tiles; fire("moveend"); },
    wears: (next: Record<string, object>) => { sources = next; fire("styledata"); },
  };
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it("are told of once they have been missing for two seconds", async () => {
  const c = fakeMap();
  c.fails(1, 2);
  await wait(1_999);
  expect(c.told).toEqual([]);
  await wait(1);
  expect(c.told).toEqual(["all"]);
});

it("are not told of where they come within that time", async () => {
  const c = fakeMap();
  c.fails(1, 2);
  await wait(1_000);
  c.loads(1, 2);
  await wait(10_000);
  expect(c.told).toEqual([]);
});

it("are some of them, once others are there, and none when the last one came", async () => {
  const c = fakeMap();
  c.fails(1, 2);
  await wait(2_000);
  c.loads(2);
  c.loads(1);
  expect(c.told).toEqual(["all", "some", null]);
});

it("count only as far as the map shows them", async () => {
  const c = fakeMap();
  c.fails(1);
  c.look(2, 3);
  await wait(5_000);
  expect(c.told).toEqual([]);
  c.look(1, 2);
  await wait(2_000);
  c.look(2, 3);
  expect(c.told).toEqual(["some", null]);
});

it("are missing as well where the server has none any more", async () => {
  const c = fakeMap();
  c.absent(1); c.absent(2);
  await wait(2_000);
  expect(c.told).toEqual(["all"]);
});

it("go with the basemap they belong to", async () => {
  const c = fakeMap();
  c.fails(1, 2);
  await wait(2_000);
  c.wears({ openmaptiles: { type: "vector" } });
  expect(c.told).toEqual(["all", null]);
  c.fails(1);
  await wait(5_000);
  expect(c.told).toEqual(["all", null]);
});

it("of a published map are its own address, and another server's tiles are none of them", async () => {
  const published = fakeMap(["/api/published/tok/basemaps/satellite/tiles/{z}/{x}/{y}"]);
  published.fails(1, 2);
  const elsewhere = fakeMap(["https://tiles.example/{z}/{x}/{y}.png"]);
  elsewhere.fails(1, 2);
  await wait(2_000);
  expect([published.told, elsewhere.told]).toEqual([["all"], []]);
});

it("are told of no more once the map is gone", async () => {
  const c = fakeMap();
  c.fails(1, 2);
  c.fire("remove");
  await wait(5_000);
  expect(c.told).toEqual([]);
});

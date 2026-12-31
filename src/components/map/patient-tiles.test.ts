import { LayerManager, WebMercatorViewport } from "@deck.gl/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tilesOnMap } from "./clicked-place";
import { ConnectionLost, loadPatiently, PatientMVTLayer } from "./patient-tiles";

let page: EventTarget & { visibilityState: string };
beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  vi.spyOn(Math, "random").mockReturnValue(0);
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", page);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const look = (visibilityState: "visible" | "hidden") => { page.visibilityState = visibilityState; page.dispatchEvent(new Event("visibilitychange")); };
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const MINUTE = 60_000;

/** As the tile loader reports an answer that is not a tile. */
const refused = (status: number, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`Failed to fetch resource (${status})`), { response: new Response("Come back later.", { status, headers }) });

/** Fails with each of these, then loads. */
const loader = (...failures: unknown[]) => {
  const at: number[] = [];
  return { at, load: async () => { at.push(Date.now()); if (failures.length) throw failures.shift(); return "tile"; } };
};
const busy = (times = 1_000) => loader(...Array.from({ length: times }, () => refused(503)));

it("asks for a tile again, later each time and never sooner than the server says", async () => {
  const { at, load } = loader(refused(503), refused(429, { "retry-after": "5" }), new ConnectionLost(null));
  const tile = loadPatiently(load);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await tile).toBe("tile");
  expect(at).toEqual([0, 1_000, 6_000, 10_000]);
});

it("asks once a minute at the most while the server stays busy, and after ten minutes no more", async () => {
  const { at, load } = busy();
  const ended = vi.fn();
  void loadPatiently(load).catch(ended);
  await pass(10 * MINUTE - 1);
  expect(at.slice(0, 7)).toEqual([0, 1_000, 3_000, 7_000, 15_000, 31_000, 63_000]);
  expect(at.length).toBeLessThanOrEqual(16);
  expect(ended).not.toHaveBeenCalled();
  await pass(1);
  expect(ended).toHaveBeenCalledOnce();
  const asked = at.length;
  await pass(60 * MINUTE);
  expect(at).toHaveLength(asked);
  expect(vi.getTimerCount()).toBe(0);
});

it("asks for nothing while nobody looks at the page, and catches up once it is shown", async () => {
  const { at, load } = busy(3);
  const tile = loadPatiently(load);
  await pass(1_500);
  look("hidden");
  await pass(8 * 60 * MINUTE);
  expect(at).toEqual([0, 1_000]);
  look("visible");
  await pass(0);
  const shown = 1_500 + 8 * 60 * MINUTE;
  expect(at.slice(2)).toEqual([shown]);
  // It begins anew: soon again, and with ten minutes ahead of it.
  await pass(1_000);
  expect(await tile).toBe("tile");
  expect(at.slice(2)).toEqual([shown, shown + 1_000]);
});

it("waits for no page once the tile has left the view", async () => {
  const { at, load } = busy(), stop = new AbortController();
  const tile = loadPatiently(load, stop.signal).catch(() => "given up");
  look("hidden");
  await pass(MINUTE);
  stop.abort();
  expect(await tile).toBe("given up");
  look("visible");
  await pass(MINUTE);
  expect(at).toEqual([0]);
});

it.each([
  ["a tile that is not there", refused(404)],
  ["a failure of the server", refused(500)],
  ["public access that is paused", Object.assign(new Error("503"), { response: Response.json({ error: { code: "public_access_paused", message: "Paused." } }, { status: 503 }) })],
  ["a tile that cannot be parsed", new Error("Unimplemented type: 3")],
  ["an error in the parser's own code", new TypeError("Cannot read properties of undefined (reading 'layers')")],
])("does not ask again for %s", async (_what, failure) => {
  const { at, load } = loader(failure);
  await expect(loadPatiently(load)).rejects.toBe(failure);
  expect(at).toEqual([0]);
});

it("gives a tile up that left the view", async () => {
  const failure = refused(503);
  const { at, load } = loader(failure);
  const stop = new AbortController();
  const tile = loadPatiently(load, stop.signal).catch((cause: unknown) => cause);
  await vi.advanceTimersByTimeAsync(300);
  stop.abort();
  expect(await tile).toBe(failure);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(at).toEqual([0]);
});

/** One tile of a real layer, over a server and a parser the test answers for. */
function drawn(answer: (url: string) => Response | Promise<Response>, parse: (bytes: ArrayBuffer) => unknown = () => []) {
  const at: number[] = [], failed: unknown[] = [];
  const onTiles = vi.fn(), onWhole = vi.fn(), onFailed = vi.fn();
  vi.stubGlobal("fetch", async (url: string) => { at.push(Date.now()); return answer(url); });
  const view = (longitude: number, latitude = 10) => new WebMercatorViewport({ width: 200, height: 200, longitude, latitude, zoom: 3 });
  const manager = new LayerManager(null as never, { viewport: view(20) });
  const drawAs = (id: string, from = "tiles", answer: object | null = null) => manager.setLayers([new PatientMVTLayer({
    id, data: `http://app.example/${from}/{z}/{x}/{y}`, minZoom: 2, maxZoom: 2, binary: false,
    loaders: [{ id: "mvt", name: "Test", module: "test", version: "1", extensions: ["mvt"], mimeTypes: ["application/x-protobuf"], options: {}, parse: async (bytes: ArrayBuffer) => parse(bytes) }],
    onTileError: (error: unknown) => { failed.push(error); }, onTiles, onWhole: () => onWhole(from), onFailed: () => onFailed(from), answer,
  } as unknown as ConstructorParameters<typeof PatientMVTLayer>[0])]);
  drawAs("tiles:mvt");
  /** One picture of the map, as the drawing of it goes about it. */
  const frame = async (longitude = 20, latitude?: number) => {
    for (const layer of manager.layers) layer.activateViewport(view(longitude, latitude));
    manager.updateLayers(); await pass(0);
  };
  const onMap = () => tilesOnMap({ _deck: { layerManager: manager } } as never, "tiles").length;
  return { at, failed, frame, onTiles, onWhole, onFailed, drawAs, onMap, end: () => manager.finalize() };
}

it("knows a connection that breaks in the middle of a tile from a parser that fails", async () => {
  let cut = true;
  const c = drawn(() => cut
    ? new Response(new ReadableStream({ pull(stream) { cut = false; stream.error(new TypeError("network error")); } }))
    : new Response("bytes"));
  await pass(1_000);
  expect(c.at).toEqual([0, 1_000]);
  expect(c.failed).toEqual([]);
  c.end();
  const wrong = new TypeError("Cannot read properties of undefined (reading 'layers')");
  const d = drawn(() => new Response("bytes"), () => { throw wrong; });
  await pass(MINUTE);
  expect(d.at).toEqual([1_000]);
  expect(d.failed).toEqual([wrong]);
  d.end();
});

it("asks for a tile it gave up again at the next move of the map, and not before", async () => {
  let there = false;
  const c = drawn(() => there ? new Response("bytes") : new Response("Come back later.", { status: 503 }));
  await c.frame(); await pass(10 * MINUTE);
  expect(c.failed).toHaveLength(1);
  const asked = c.at.length;
  await c.frame(); await pass(60 * MINUTE); await c.frame();
  expect(c.at).toHaveLength(asked);
  there = true;
  await c.frame(20.5);
  expect(c.at).toHaveLength(asked + 1);
  await c.frame(21); await pass(MINUTE);
  expect(c.at).toHaveLength(asked + 1);
  c.end();
});

it("says that a tile has come while a slow one is still on its way, once for each picture of the map", async () => {
  const waiting: (() => void)[] = [];
  const c = drawn(() => new Promise((come) => { waiting.push(() => come(new Response("bytes"))); }));
  // Over the corner where four tiles meet.
  await c.frame(0.5, 0.5);
  expect(waiting.length).toBeGreaterThan(2);
  c.onTiles.mockClear();
  await c.frame(0.5, 0.5);
  expect(c.onTiles, "nothing new").not.toHaveBeenCalled();
  waiting[0](); await pass(0);
  waiting[1](); await pass(0);
  await c.frame(0.5, 0.5);
  expect(c.onTiles, "two in one picture").toHaveBeenCalledOnce();
  expect(c.onMap()).toBe(2);
  await c.frame(0.5, 0.5);
  expect(c.onTiles).toHaveBeenCalledOnce();
  for (const come of waiting.slice(2)) come();
  await pass(0); await c.frame(0.5, 0.5);
  expect(c.onTiles).toHaveBeenCalledTimes(2);
  c.end();
});

it("has its tiles on the map again once another drawing of the layer takes its place, and says so", async () => {
  const c = drawn(() => new Response("bytes"));
  await c.frame(0.5, 0.5); await c.frame(0.5, 0.5);
  const all = c.onMap();
  expect(all).toBeGreaterThan(2);
  for (const id of ["tiles:mvt:windowed", "tiles:mvt"]) {
    c.onTiles.mockClear();
    c.drawAs(id);
    expect(c.onMap(), id).toBe(0);
    await c.frame(0.5, 0.5); await c.frame(0.5, 0.5);
    expect(c.onMap(), id).toBe(all);
    expect(c.onTiles, id).toHaveBeenCalled();
  }
  c.end();
});

it("says that a view is whole once every tile in it is there, for each address anew", async () => {
  const waiting: (() => void)[] = [];
  const c = drawn(() => new Promise((come) => { waiting.push(() => come(new Response("bytes"))); }));
  const arrive = async (some: (() => void)[]) => { for (const come of some) come(); await pass(0); await c.frame(0.5, 0.5); await c.frame(0.5, 0.5); };
  await c.frame(0.5, 0.5);
  await arrive(waiting.splice(1));
  expect(c.onWhole, "one is on its way").not.toHaveBeenCalled();
  await arrive(waiting.splice(0));
  expect(c.onWhole.mock.calls).toEqual([["tiles"]]);
  // The same layer from another address: the old tiles stand in until then.
  c.onWhole.mockClear();
  c.drawAs("tiles:mvt", "newer");
  await c.frame(0.5, 0.5);
  await arrive(waiting.splice(1));
  expect(c.onWhole).not.toHaveBeenCalled();
  await arrive(waiting.splice(0));
  expect(new Set(c.onWhole.mock.calls.flat())).toEqual(new Set(["newer"]));
  c.end();
});

it("does not say so while one of them has failed", async () => {
  let there = false;
  const c = drawn(() => there ? new Response("bytes") : new Response("Come back later.", { status: 503 }));
  await c.frame(); await pass(10 * MINUTE); await c.frame();
  expect(c.failed).toHaveLength(1);
  expect(c.onWhole).not.toHaveBeenCalled();
  there = true;
  await c.frame(20.5); await c.frame(20.5);
  expect(c.onWhole).toHaveBeenCalled();
  c.end();
});

it("says that a tile has failed for good, and asks for it again when its layer was answered anew", async () => {
  let there = false;
  const c = drawn(() => there ? new Response("bytes") : new Response("Gone.", { status: 404 }));
  c.drawAs("tiles:mvt", "tiles", { of: "the first answer" });
  await c.frame(); await c.frame();
  expect(c.onFailed.mock.calls).toEqual([["tiles"]]);
  expect(c.onWhole).not.toHaveBeenCalled();
  // The view stands still, and nothing else about the layer asks again.
  const asked = c.at.length, second = { of: "the second answer" };
  await c.frame(); await pass(60 * MINUTE); await c.frame();
  expect(c.at).toHaveLength(asked);
  c.drawAs("tiles:mvt", "tiles", second);
  await c.frame(); await c.frame();
  expect(c.at).toHaveLength(asked + 1);
  expect(c.onFailed, "it failed again").toHaveBeenCalledTimes(2);
  there = true;
  c.drawAs("tiles:mvt", "tiles", second);
  await c.frame(); await c.frame();
  expect(c.at, "the same answer").toHaveLength(asked + 1);
  c.drawAs("tiles:mvt", "tiles", { of: "the third answer" });
  await c.frame(); await c.frame();
  expect(c.at).toHaveLength(asked + 2);
  expect(c.onWhole.mock.calls).toEqual([["tiles"]]);
  expect(c.onFailed).toHaveBeenCalledTimes(2);
  // What is there is not asked for again.
  c.drawAs("tiles:mvt", "tiles", { of: "the fourth answer" });
  await c.frame(); await c.frame();
  expect(c.at).toHaveLength(asked + 2);
  c.end();
});

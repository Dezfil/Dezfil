import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { SaveWatch } from "../../save-again";
import { armDrawTool, openDraw, closeDraw } from "./draw-mode";
import { ShapeLane } from "./shape-lane";
import { useDrawSession, type DrawSessionApi } from "./use-draw-session";

/**
 * A drawn shape and a server that has no time: the shape stays on the map
 * and is sent again, and the shapes drawn meanwhile go into the same
 * dataset, in their order. Where the server may have taken it, the person
 * is told instead.
 */

const point = (lng: number) => ({ kind: "point", geometry: { type: "Point", coordinates: [lng, 52] } });
const busy = () => new Response("Come back later.", { status: 503 });

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let api: DrawSessionApi;
let answers: (() => Response | Promise<Response>)[];
let sent: string[];
const saves = new SaveWatch();
let shapes: ShapeLane;
const announce = vi.fn(), onSelectionGone = vi.fn(), minted = vi.fn(), refreshTable = vi.fn(async () => {}), reloadSketches = vi.fn(async () => {});

const ask = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const path = String(input);
  sent.push(`${init?.method} ${path}`);
  const answer = answers.shift();
  if (answer) return answer();
  if (init?.method !== "POST") return Response.json({});
  const id = sent.length;
  return Response.json(path.endsWith("/sketches") ? { featureId: `f${id}`, table: `sketch_${id}`, layerId: `layer_${id}`, layerName: "Sketch" } : { featureId: `f${id}` });
});

function Harness() {
  const drawn = useDrawSession({
    request: ask, saves, shapes, mapId: "m1", announce, onLayerMinted: minted, refreshTable, reloadSketches, onSelectionGone,
  });
  useEffect(() => { api = drawn; });
  return null;
}

beforeEach(async () => {
  vi.useFakeTimers({ now: 0 });
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.stubGlobal("fetch", ask);
  answers = []; sent = []; shapes = new ShapeLane();
  [announce, minted, refreshTable, reloadSketches, ask].forEach((mock) => mock.mockClear());
  host = installDomHost();
  const container: HostElement = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => root.render(<Harness />));
  act(() => { openDraw(); armDrawTool("point"); });
});
afterEach(() => {
  act(() => { closeDraw(); root.unmount(); });
  host.uninstall();
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("keeps the shapes a busy server has not taken, and sends them again in their order", async () => {
  answers = [busy, busy];
  await act(async () => { void api.commit(point(1)); void api.commit(point(2)); await vi.advanceTimersByTimeAsync(500); });
  expect(api.waiting).toEqual([point(1), point(2)]);
  expect(saves.snapshot().since).toBe(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(sent).toEqual([...Array(3).fill("POST /api/maps/m1/sketches"), "POST /api/sketches/sketch_3/features"]);
  expect(api.waiting).toEqual([]);
  expect(api.session?.committed.map(({ id }) => id)).toEqual(["f3", "f4"]);
  expect(announce).not.toHaveBeenCalled();
});

it("stores shapes still waiting when the dock closes in the dataset they were drawn for", async () => {
  answers = [busy];
  await act(async () => { void api.commit(point(1)); void api.commit(point(2)); });
  act(() => closeDraw());
  expect(api.waiting).toHaveLength(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(sent.at(-1)).toBe("POST /api/sketches/sketch_2/features");
  expect(minted).toHaveBeenCalledExactlyOnceWith("layer_2");
  expect(api.session).toBeNull();
  // Closing is told once, when all of it is stored.
  expect(announce).toHaveBeenCalledExactlyOnceWith("Sketch saved · 2 shapes · sketch_2");
  // The next opening is a drawing of its own.
  act(() => { openDraw(); armDrawTool("point"); });
  await act(async () => { await api.commit(point(3)); });
  expect(sent.at(-1)).toBe("POST /api/maps/m1/sketches");
});

it("says what it saved when the dock closes, without the shapes that were taken back", async () => {
  await act(async () => { await api.commit(point(1)); await api.commit(point(2)); await api.commit(point(3)); });
  // One is deleted, and its answer comes after the close.
  await act(async () => { void api.deleteFeature({ layerId: "layer_1", table: "sketch_1", featureId: "f2", kind: "point" }); closeDraw(); });
  expect(announce).toHaveBeenCalledExactlyOnceWith("Sketch saved · 2 shapes · sketch_1");
  // Nothing drawn, nothing said.
  await act(async () => { openDraw(); closeDraw(); });
  expect(announce).toHaveBeenCalledOnce();
});

it("says only why, when a shape is refused after the dock closed", async () => {
  await act(async () => { await api.commit(point(1)); });
  answers = [() => Response.json({ error: { code: "invalid", message: "This sketch is full." } }, { status: 422 })];
  await act(async () => { void api.commit(point(2)); closeDraw(); });
  expect(announce).toHaveBeenCalledExactlyOnceWith("This sketch is full.");
  // The next drawing is told as ever.
  await act(async () => { openDraw(); await api.commit(point(3)); closeDraw(); });
  expect(announce).toHaveBeenLastCalledWith("Sketch saved · 1 shape · sketch_3");
});

it.each([
  ["a lost connection", () => { throw new TypeError("Failed to fetch"); }, "The shape could not be saved. Failed to fetch"],
  ["a server that did not answer", () => new Response("Bad gateway", { status: 502 }), "The server did not answer."],
])("never sends a shape twice after %s, and says so", async (_what, answer, words) => {
  answers = [answer];
  await act(async () => { void api.commit(point(1)); await vi.advanceTimersByTimeAsync(60_000); });
  expect(sent).toHaveLength(1);
  expect(api.waiting).toEqual([]);
  expect(announce).toHaveBeenCalledExactlyOnceWith(words);
});

it("stops with the page, and says nothing of a drawing that is left", async () => {
  await act(async () => { await api.commit(point(1)); });
  answers = Array(20).fill(busy);
  await act(async () => { void api.commit(point(2)); });
  act(() => closeDraw());
  act(() => root.render(null));
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(sent).toHaveLength(2);
  expect(announce).not.toHaveBeenCalled();
});

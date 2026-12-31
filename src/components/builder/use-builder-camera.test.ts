import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Viewport } from "@/lib/metadata/maps";
import { HookHarness, hookReact } from "../workflow-canvas/hook-harness";
import { wire, type Wire } from "../workflow-canvas/fetch-wire";
vi.mock("react", () => hookReact);
const opening = vi.hoisted(() => ({ framed: false }));
vi.mock("../map-opening", () => ({ useOpensFramed: () => opening.framed }));
import type { Bounds } from "@/lib/geo-bounds";
import { DocumentSequence } from "../document-sequence";
import type { CameraHandle } from "../map/camera-handle";
import type { PhoneSheet } from "./phone/use-phone-sheet";
import type { LayerRenderData } from "./render-data";
import { useBuilderCamera } from "./use-builder-camera";

let w: Wire, h: HookHarness<ReturnType<typeof useBuilderCamera>>;
beforeEach(() => {
  vi.useFakeTimers(); vi.spyOn(Math, "random").mockReturnValue(0);
  w = wire(); vi.stubGlobal("fetch", w.fetch);
  h = new HookHarness(() => useBuilderCamera("m", { current: null }, (work) => work));
});
afterEach(() => { opening.framed = false; h.unmount(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const at = (lng: number) => ({ lng, lat: 52, zoom: 12 }) as Viewport;
const sent = () => w.calls.map((call) => (call.body as { viewport: Viewport }).viewport.lng);
const turn = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

it("sends the newest position again after a wait, one write at a time", async () => {
  h.value(at(1));
  w.pending("PATCH", "/api/maps/m")[0].refuse(503, "later", "Come back later."); await turn(500);
  h.value(at(2)); h.value(at(3));
  expect(sent()).toEqual([1]);
  await turn(500);
  expect(sent()).toEqual([1, 3]);
  w.pending("PATCH", "/api/maps/m")[0].cut(); await turn(1_999);
  expect(sent()).toEqual([1, 3]);
  await turn(1);
  expect(sent()).toEqual([1, 3, 3]);
  w.pending("PATCH", "/api/maps/m")[0].ok({}); await turn(60_000);
  expect(sent()).toEqual([1, 3, 3]);
  h.value(at(4));
  expect(sent()).toEqual([1, 3, 3, 4]);
});

it("drops a refused position, and stops with the page", async () => {
  h.value(at(1));
  w.pending("PATCH", "/api/maps/m")[0].refuse(400, "invalid_request", "No."); await turn(60_000);
  expect(sent()).toEqual([1]);
  h.value(at(2));
  w.pending("PATCH", "/api/maps/m")[0].cut(); await turn();
  h.unmount(); await turn(60_000);
  expect(sent()).toEqual([1, 2]);
});

/** The builder in a window that changes: what the canvas reports, and where it is put. */
function resizable(width: number, height: number) {
  const page = { clientWidth: width, clientHeight: height };
  vi.stubGlobal("document", { documentElement: page });
  const seen = { current: null as Viewport | null };
  const put: { view: unknown; covered: unknown }[] = [];
  const stageEdges = { left: 372, right: 16 };
  const showView = (view: Viewport, over: unknown) => {
    put.push({ view, covered: over });
    // The canvas takes the page's new size, then stands there, and reports both.
    builder.value(seen.current!);
    builder.value(view);
  };
  const cameraRef = { current: { showView, currentViewport: () => seen.current } as unknown as CameraHandle };
  const rendersRef = { current: { a: { ok: true, tiles: { bounds: [1, 2, 3, 4] } } } as unknown as Record<string, LayerRenderData> };
  const framed: Bounds[] = [], sequence = new DocumentSequence("m");
  const builder = new HookHarness(() =>
    useBuilderCamera("m", seen, (work) => work, { cameraRef, saved: at(0), stageEdges, rendersRef, sequence,
      setFitBounds: (bounds) => { framed.push(bounds); }, sheet: page.clientWidth < 760 ? ({} as PhoneSheet) : null }));
  return {
    seen, put, framed, builder, sequence,
    move: (view: Viewport) => builder.value(view),
    /** The page has its new size before React has drawn for it. */
    resize: (to: number) => { page.clientWidth = to; },
  };
}

it("writes nothing while the map waits for a reload, a position on its way again included", async () => {
  const { move, sequence, builder } = resizable(1440, 900);
  move(at(1));
  w.pending("PATCH", "/api/maps/m")[0].refuse(503, "later", "Come back later."); await turn(500);
  move(at(2));
  sequence.halt();
  move(at(3)); await turn(60_000);
  expect(sent()).toEqual([1]);
  builder.unmount();
});

it("writes nothing on a phone, where the map is looked at and not framed", async () => {
  const { seen, move, builder } = resizable(390, 844);
  move(at(1)); await turn(60_000);
  expect(sent()).toEqual([]);
  expect(seen.current?.lng).toBe(1);
  builder.unmount();
});

it("puts the map's view back when the window grows wide, and writes what is framed there", async () => {
  const { put, move, resize, builder } = resizable(390, 844);
  move(at(1));
  resize(1280);
  // The canvas reports its new size before and after the page is drawn wide.
  move(at(1));
  builder.render();
  expect(put).toEqual([{ view: { ...at(0), pitch: 0, bearing: 0 }, covered: { top: 62, right: 16, bottom: 14, left: 372 } }]);
  move(at(1e-12)); move({ ...at(0), zoom: 12 - 1e-9 }); await turn(60_000);
  expect(sent()).toEqual([]);
  move(at(2)); await turn();
  expect(sent()).toEqual([2]);
  builder.unmount();
});

it("puts back what was framed on this page last, not what the page began with", async () => {
  const { put, move, resize, builder } = resizable(1280, 800);
  move(at(5)); w.pending("PATCH", "/api/maps/m")[0].ok({}); await turn();
  resize(390); builder.render(); move(at(1));
  resize(1280); builder.render(); await turn(60_000);
  expect(put.map(({ view }) => (view as Viewport).lng)).toEqual([5]);
  expect(sent()).toEqual([5]);
  builder.unmount();
});

it("frames the data of a map with no view of its own, as a wide window does when it opens", async () => {
  opening.framed = true;
  const { put, framed, move, resize, builder } = resizable(390, 844);
  move(at(1));
  resize(1280); builder.render(); await turn();
  // It stays where it was and goes on from there: the world is not shown again.
  expect(put.map(({ view }) => (view as Viewport).lng)).toEqual([1]);
  expect(framed).toEqual([[[1, 2], [3, 4]]]);
  expect(sent()).toEqual([]);
  move(at(2)); await turn();
  expect(sent()).toEqual([2]);
  // The next time that framing is its view.
  resize(390); builder.render(); resize(1280); builder.render();
  expect(put.map(({ view }) => (view as Viewport).lng)).toEqual([1, 2]);
  expect(framed.length).toBe(1);
  builder.unmount();
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Viewport } from "@/lib/metadata/maps";
import { HookHarness, hookReact } from "../workflow-canvas/hook-harness";
import { wire, type Wire } from "../workflow-canvas/fetch-wire";
vi.mock("react", () => hookReact);
import { useBuilderCamera } from "./use-builder-camera";

let w: Wire, h: HookHarness<ReturnType<typeof useBuilderCamera>>;
beforeEach(() => {
  vi.useFakeTimers(); vi.spyOn(Math, "random").mockReturnValue(0);
  w = wire(); vi.stubGlobal("fetch", w.fetch);
  h = new HookHarness(() => useBuilderCamera("m", { current: null }, (work) => work));
});
afterEach(() => { h.unmount(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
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

it("writes nothing on a phone, where the map is looked at and not framed", async () => {
  const page = { clientWidth: 390, clientHeight: 844 };
  vi.stubGlobal("document", { documentElement: page });
  const seen = { current: null as Viewport | null };
  const phone = new HookHarness(() => useBuilderCamera("m", seen, (work) => work));
  phone.value(at(1)); await turn(60_000);
  expect(sent()).toEqual([]);
  expect(seen.current?.lng).toBe(1);
  page.clientWidth = 1280;
  phone.value(at(2)); await turn();
  expect(sent()).toEqual([2]);
  phone.unmount();
});

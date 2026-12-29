import { afterEach, expect, it, vi } from "vitest";
import { hookReact, HookHarness } from "../workflow-canvas/hook-harness";
import { wire } from "../workflow-canvas/fetch-wire";
import type { MapWithLayers } from "@/lib/metadata/maps";
vi.mock("react", () => hookReact);
vi.mock("../server-wait", async original => ({ ...await original<typeof import("../server-wait")>(), pause: async () => {} }));
import { useBuilderMutations } from "./use-builder-mutations";

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals(); });
function setup() {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  const initial = { id: "m", name: "Map", basemap: "light", basemapLayers: null, layers: [], widgets: [], editRevision: "seen" } as unknown as MapWithLayers;
  let map = initial;
  const h = new HookHarness(() => useBuilderMutations({ mapId: "m", map, setMap: next => { map = (typeof next === "function" ? next(map) : next)!; }, rendersRef: { current: {} }, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} }));
  cleanups.push(() => h.unmount());
  h.value.serverMapRef.current = initial; h.value.sequence.accept(initial);
  return { w, h, initial, shown: () => map };
}

it.each(["cut", "truncated", "bodyFailure"] as const)("reconciles a %s map response and chains queued intent without replaying the lost write", async failure => {
  const c = setup();
  const saved = c.h.value.patchMap({ basemap: "dark" });
  const next = c.h.value.patchMap({ name: "Queued name" });
  c.w.pending("PATCH", "/api/maps/m")[0][failure](); await c.w.settle();
  expect(c.w.pending("GET", "/api/maps/m")).toHaveLength(1);
  expect(c.w.calls.filter(call => call.method === "PATCH")).toHaveLength(1);
  c.w.pending("GET", "/api/maps/m")[0].ok({ ...c.initial, basemap: "dark", editRevision: "accepted", updatedAt: "now", lastChangedAt: "now" });
  expect(await saved).toBe(true); await c.w.settle();
  expect(c.h.value.sequence.revision).toBe("accepted");
  expect(c.h.value.serverMapRef.current?.basemap).toBe("dark");
  expect(c.shown()).toMatchObject({ basemap: "dark", name: "Queued name" });
  const following = c.w.pending("PATCH", "/api/maps/m")[0];
  expect(following.body).toEqual({ name: "Queued name" });
  expect(following.headers.get("X-Edit-Revision")).toBe("accepted");
  expect(c.h.render().failures.map).toBeUndefined();
  following.ok({ ...c.initial, basemap: "dark", name: "Queued name", editRevision: "renamed" });
  await next;
  expect(c.h.render().failures.map).toBeUndefined();
});

it.each(["different edit", "matching field with another edit"])("never writes over another change found after a lost response: a %s", async found => {
  const c = setup();
  const saved = c.h.value.patchMap({ basemap: "dark" });
  c.w.pending("PATCH", "/api/maps/m")[0].cut(); await c.w.settle();
  const theirs = { ...c.initial, name: "Someone else's name", basemap: found === "different edit" ? "light" : "dark", editRevision: "foreign" };
  c.w.pending("GET", "/api/maps/m")[0].ok(theirs); await c.w.settle();
  // The save goes out as it was, on the revision it was made on, and the
  // server refuses it.
  const again = c.w.pending("PATCH", "/api/maps/m")[0];
  expect([again.headers.get("X-Edit-Revision"), again.body]).toEqual(["seen", { basemap: "dark" }]);
  again.refuse(409, "stale_revision", "This item has changed. Reload it before trying again."); await c.w.settle();
  c.w.pending("GET", "/api/maps/m")[0].ok(theirs);
  expect(await saved).toBe(false);
  expect(c.h.value.sequence.stale).toBe(true);
  expect(c.shown().basemap).toBe("dark");
  expect(c.h.value.serverMapRef.current?.basemap).toBe("light");
  expect(c.h.value.sequence.revision).toBe("seen");
  // The halted map says so itself, on its own card.
  expect(c.h.render().failures.map).toBeUndefined();
});

it("keeps the draft and old basis after a stale refusal, once a read shows another change", async () => {
  const c = setup();
  const saved = c.h.value.patchMap({ basemap: "dark" });
  c.w.pending("PATCH", "/api/maps/m")[0].refuse(409, "stale_revision", "This item has changed. Reload it before trying again.");
  await c.w.settle();
  c.w.pending("GET", "/api/maps/m")[0].ok({ ...c.initial, name: "Theirs", editRevision: "foreign" });
  expect(await saved).toBe(false);
  expect(c.shown().basemap).toBe("dark");
  expect(c.h.value.serverMapRef.current?.basemap).toBe("light");
  expect(c.h.value.sequence.revision).toBe("seen");
  expect(c.w.calls).toHaveLength(2);
});

it("sends a lost group toggle again before the group edit queued behind it, and both stay drawn", async () => {
  const c = setup();
  const toggle = (group: string, visible: boolean) => c.h.value.patchMap(current => ({
    basemapLayers: { ...current?.basemapLayers, [group]: visible },
  }));
  const lost = toggle("labels", false);
  const queued = toggle("roads", false);
  c.w.pending("PATCH", "/api/maps/m")[0].cut(); await c.w.settle();
  c.w.pending("GET", "/api/maps/m")[0].ok(c.initial); await c.w.settle();
  expect(c.shown().basemapLayers).toEqual({ labels: false, roads: false });
  expect(c.h.render().failures.map).toBeUndefined();
  const labels = c.w.pending("PATCH", "/api/maps/m");
  expect(labels).toHaveLength(1);
  expect(labels[0].headers.get("X-Edit-Revision")).toBe("seen");
  expect(labels[0].body).toEqual({ basemapLayers: { labels: false } });
  labels[0].ok({ ...c.initial, basemapLayers: { labels: false }, editRevision: "labels" });
  expect(await lost).toBe(true); await c.w.settle();
  const roads = c.w.pending("PATCH", "/api/maps/m")[0];
  expect(roads.headers.get("X-Edit-Revision")).toBe("labels");
  expect(roads.body).toEqual({ basemapLayers: { labels: false, roads: false } });
  roads.ok({ ...c.initial, basemapLayers: { labels: false, roads: false }, editRevision: "roads" });
  expect(await queued).toBe(true);
  expect(c.shown().basemapLayers).toEqual({ labels: false, roads: false });
  expect(c.h.value.sequence.revision).toBe("roads");
});

it.each([429, 502, 503, 504])("keeps a map edit drawn while the server answers %i, and stores it once", async status => {
  const c = setup();
  const saved = c.h.value.patchMap({ basemap: "dark" });
  for (let tries = 0; tries < 3; tries++) {
    c.w.pending("PATCH", "/api/maps/m")[0].refuse(status, "later", "Come back later."); await c.w.settle();
    expect(c.shown().basemap).toBe("dark");
    expect(c.h.render().failures.map).toBeUndefined();
    expect(c.h.value.sequence.saves.snapshot().since).not.toBeNull();
    c.w.pending("GET", "/api/maps/m")[0].ok(c.initial); await c.w.settle();
  }
  c.w.pending("PATCH", "/api/maps/m")[0].ok({ ...c.initial, basemap: "dark", editRevision: "dark" });
  expect(await saved).toBe(true);
  expect(c.h.value.sequence.revision).toBe("dark");
  expect(c.h.value.sequence.saves.snapshot()).toEqual({ out: false, since: null, late: true });
});

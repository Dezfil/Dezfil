import { afterEach, expect, it, vi } from "vitest";
import { HookHarness, hookReact } from "../../workflow-canvas/hook-harness";
import { wire } from "../../workflow-canvas/fetch-wire";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { aLayer, aMap } from "../../testing/a-map";
vi.mock("react", () => hookReact);
import { useBuilderMutations } from "../use-builder-mutations";
import { mapChanges } from "./map-changes";

afterEach(() => vi.unstubAllGlobals());

/** The builder's own saves over a wire the test answers. */
function builder() {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  const cells = { type: "hexbin" as const, cellKm: 1, aggregate: { fn: "count" as const } };
  const initial = { ...aMap({ layers: [aLayer({ viz: cells }), aLayer({ id: "gaps", name: "Lane gaps" })] }), editRevision: "seen" } as MapWithLayers;
  let map = initial;
  const h = new HookHarness(() => useBuilderMutations({ mapId: "map", map, setMap: (next) => { map = typeof next === "function" ? next(map)! : next!; },
    rendersRef: { current: {} }, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} }));
  h.value.serverMapRef.current = initial;
  h.value.authoritativeLayersRef.current = Object.fromEntries(initial.layers.map((layer) => [layer.id, layer]));
  h.value.sequence.accept(initial);
  const lost = () => mapChanges({ saved: h.render().savedMap, held: map, typed: h.value.legendLive, open: null }).map((c) => `${c.name}: ${c.facts.join(" ")}`);
  return { w, h, cells, lost, shown: (id: string) => map.layers.find((layer) => layer.id === id)!.visible };
}
const STALE = [409, "stale_revision", "This item has changed. Reload it before trying again."] as const;

it("lists what was changed after the refusal too, and starts each gesture from what the page holds", async () => {
  const { w, h, cells, lost } = builder();
  const refused = h.value.patchLayer("collisions", { viz: { ...cells, aggregate: { fn: "sum", attribute: "n" } } });
  await w.settle();
  w.pending("PATCH", "/api/layers/collisions")[0].refuse(...STALE);
  await w.settle();
  w.pending("GET", "/api/maps/map")[0]?.ok({ ...aMap(), editRevision: "theirs" });
  expect(await refused).toBeNull();
  expect(h.value.sequence.stale).toBe(true);
  // The halted map says so itself: no failed save beside it.
  expect(h.render().failures).toEqual({});
  // A gesture that follows takes the earlier unsaved change with it.
  expect(h.value.heldLayer("collisions")!.viz).toMatchObject({ aggregate: { fn: "sum" } });
  await h.value.patchLayer("collisions", { viz: { ...h.value.heldLayer("collisions")!.viz, cellKm: 2 } });
  await h.render().patchMap({ name: "Berlin crashes" });
  expect(w.pending("PATCH", "/api/layers/collisions")).toHaveLength(0);
  expect(lost()).toEqual(["Collisions: style: Cell size 1 km to 2 km, cells show count to sum of n.", "Map name: Renamed to “Berlin crashes”."]);
  h.unmount();
});

it("keeps each failed save on the page under its own layer, and takes back one while the other stands", async () => {
  const { w, h, shown } = builder();
  const first = h.value.patchLayer("collisions", { visible: false }), second = h.value.patchLayer("gaps", { visible: false });
  await w.settle();
  expect([shown("collisions"), shown("gaps")]).toEqual([false, false]);
  w.pending("PATCH", "/api/layers/collisions")[0].refuse(400, "invalid_request", "No."); await first; await w.settle();
  w.pending("PATCH", "/api/layers/gaps")[0].refuse(500, "internal", "boom"); await w.settle();
  // It broke over the save, so it is asked whether it stored it.
  w.pending("GET", "/api/maps/map")[0].ok({ ...h.value.serverMapRef.current }); await second;
  expect(h.render().kept!.lanes).toEqual([
    { lane: "layer:collisions", layerId: "collisions", count: 1, reason: "No.", nth: 1, trying: false },
    { lane: "layer:gaps", layerId: "gaps", count: 1, reason: null, nth: 2, trying: false },
  ]);
  expect([shown("collisions"), shown("gaps")]).toEqual([false, false]);
  h.value.dismissKept("layer:gaps");
  expect(h.render().kept!.lanes.map(({ lane }) => lane)).toEqual(["layer:collisions"]);
  expect([shown("collisions"), shown("gaps")]).toEqual([false, true]);
  h.unmount();
});

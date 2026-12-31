import { afterEach, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { AggregatedViz, LayerViz } from "@/lib/viz";
import { aLayer, aMap } from "../testing/a-map";
import { wire } from "../workflow-canvas/fetch-wire";
import { HookHarness, hookReact } from "../workflow-canvas/hook-harness";
vi.mock("react", () => hookReact);
import { useAggregationCommit } from "./use-aggregation-commit";
import { useBuilderMutations } from "./use-builder-mutations";

/** The cell size is changed on the layer as the page holds it: the change of
 * its type may still be on its way to the server. */
afterEach(() => vi.unstubAllGlobals());

const LAYER = "/api/layers/collisions";
const grid = (cellKm: number): AggregatedViz => ({ type: "grid", cellKm, aggregate: { fn: "count" } });

function builder(viz: LayerViz) {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  const layer = aLayer({ viz });
  let map = { ...aMap({ layers: [layer] }), editRevision: "seen" } as MapWithLayers;
  const h = new HookHarness(() => {
    const editor = useBuilderMutations({ mapId: "map", map, setMap: (next) => { map = typeof next === "function" ? next(map)! : next!; },
      rendersRef: { current: {} }, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
    return { ...editor, ...useAggregationCommit({ ...editor, preview() {}, end() {}, settle() {} }) };
  });
  h.value.applyMapResponse(map, false, Infinity);
  h.render();
  const stored = async (as: LayerViz, editRevision: string) => {
    w.pending("PATCH", LAYER)[0].ok({ ...layer, viz: as, editRevision });
    await w.settle();
    h.render();
  };
  return { w, h, stored, shown: () => (map.layers[0].viz as AggregatedViz) };
}

it("saves a cell size typed while the type is still being saved, after it", async () => {
  const { w, h, stored, shown } = builder({ type: "points" });
  const typed = h.value.patchLayer("collisions", { viz: grid(5) });
  await w.settle(); h.render();
  const sized = h.value.commitAggregationViz("collisions", grid(2));
  await w.settle(); h.render();
  expect(shown().cellKm).toBe(2);
  await stored(grid(5), "typed");
  expect(await typed).not.toBeNull();
  expect(w.pending("PATCH", LAYER)[0].body).toEqual({ viz: grid(2) });
  await stored(grid(2), "sized");
  expect(await sized).toBe(true);
  expect(shown()).toMatchObject(grid(2));
  h.unmount();
});

it("goes back to the stored size where another one is still on its way", async () => {
  const { w, h, stored, shown } = builder(grid(5));
  const away = h.value.commitAggregationViz("collisions", grid(2));
  await w.settle(); h.render();
  const back = h.value.commitAggregationViz("collisions", grid(5));
  await w.settle();
  await stored(grid(2), "away");
  await away;
  await stored(grid(5), "back");
  expect(await back).toBe(true);
  expect(shown().cellKm).toBe(5);
  h.unmount();
});

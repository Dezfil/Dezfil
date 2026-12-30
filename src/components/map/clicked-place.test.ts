import { describe, expect, it } from "vitest";
import type { PickingInfo } from "@deck.gl/core";
import type { LayerViz } from "@/lib/viz";
import { followPlace, isPlace, placeOf, showsPlace, tilesOnMap, type DrawnTile, type Shape } from "./clicked-place";
import type { RenderedLayer } from "./MapCanvas";

/**
 * Which feature a pop-up is about: read from the click, told again on the
 * map, and followed through new data.
 */

type Fields = Record<string, unknown>;
const point = (at: number[], properties: Fields | null = {}) => ({ type: "Feature", geometry: { type: "Point", coordinates: at } as Shape, properties });
const square = (x: number, properties: Fields = {}) => ({ type: "Feature", geometry: { type: "Polygon", coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 0]]] } as Shape, properties });
const layer = (features: unknown[] | null, over: Partial<RenderedLayer> = {}) =>
  ({ id: "L", name: "L", visible: true, geojson: features && { type: "FeatureCollection", features }, ...over }) as RenderedLayer;
const pick = (object: unknown, index: number, more: object = {}) => ({ object, index, ...more }) as unknown as PickingInfo;

describe("the clicked place", () => {
  it("is the feature under the pointer, with its geometry", () => {
    const features = [square(0, { name: "a" }), square(2, { name: "b" })];
    expect(placeOf(pick(features[1], 1), layer(features))).toMatchObject({ owner: "L", drawnAs: "points", index: 1, properties: { name: "b" }, shape: features[1].geometry });
  });

  it("is found again for icons, arcs and single points between clusters, whose rows are their own", () => {
    const features = [square(0, { name: "an area no icon stands for" }), point([1, 1], { name: "a" }), point([2, 2], { name: "b" })];
    // The third feature is the second icon.
    const icon = { position: [2, 2], properties: features[2].properties };
    const place = placeOf(pick(icon, 1), layer(features, { viz: { type: "icon", glyph: "marker" } as LayerViz }));
    expect(place).toMatchObject({ drawnAs: "icon", index: 2, shape: { type: "Point", coordinates: [2, 2] } });
  });

  it("in tiles is its number and the clicked part", () => {
    const part = { ...square(0.2, { name: "a" }), id: 7 };
    const tile = { index: { x: 1, y: 2, z: 3 }, content: [part] };
    const tiled = layer(null, { tiles: { url: "/t/1" } });
    const place = placeOf(pick({ ...part, geometry: { type: "Polygon", coordinates: "on the ground" } }, 0, { tile }), tiled);
    expect(place).toMatchObject({ source: "/t/1", index: 0, shape: null, tile: { number: 7, clicked: { x: 1, y: 2, z: 3, shape: part.geometry } } });
    expect(placeOf(pick({ properties: {} }, 0, { tile: { ...tile, content: [square(0.2)] } }), tiled).tile).toMatchObject({ number: null });
  });
});

describe("the tiles on the map", () => {
  const shown: DrawnTile & { isVisible: boolean } = { index: { x: 1, y: 2, z: 3 }, content: [], isVisible: true };
  const overlay = (...layers: object[]) => ({ _deck: { layerManager: { getLayers: () => layers } } }) as never;

  it("are those of the layer's present drawing, by whichever name, that are seen and there", () => {
    const tiles = [shown, { ...shown, isVisible: false }, { index: { x: 2, y: 2, z: 3 }, content: null, isVisible: true }];
    const others = { id: "M:mvt", state: { tileset: { tiles: [{ ...shown }] } } };
    for (const id of ["L:mvt", "L:mvt:windowed"]) {
      const now = { id, state: { tileset: { tiles } } };
      expect(tilesOnMap(overlay(others, { id: "L:mvt-1-2-3", state: {} }, now), "L")).toEqual([shown]);
    }
  });

  it("are none before the map or the layer is there", () => {
    expect(tilesOnMap(null, "L")).toEqual([]);
    expect(tilesOnMap({} as never, "L")).toEqual([]);
    expect(tilesOnMap(overlay({ id: "L:mvt", state: undefined }), "L")).toEqual([]);
  });
});

describe("the pointer on the clicked place", () => {
  it("is told by the feature, not by its row", () => {
    const features = [point([1, 1], { name: "a" }), point([1, 1], { name: "a" })];
    const place = placeOf(pick(features[0], 0), layer(features));
    expect(isPlace(pick(features[0], 0), { id: "L" }, place)).toBe(true);
    expect(isPlace(pick(features[1], 1), { id: "L" }, place)).toBe(false);
    // Between clusters its row changes with every zoom.
    expect(isPlace(pick({ clusterId: null, properties: features[0].properties }, 9), { id: "L" }, place)).toBe(true);
    expect(isPlace(pick(features[0], 0), { id: "M" }, place)).toBe(false);
    expect(isPlace(pick(undefined, -1), undefined, place)).toBe(false);
  });

  it("in tiles is told by the place's number, or in old ones by the clicked part", () => {
    const tiled = layer(null, { tiles: { url: "/t/1" } });
    const tile = (x: number, content: unknown[] = [square(0)]) => ({ tile: { index: { x, y: 0, z: 1 }, content } });
    const numbered = placeOf(pick({ id: 7, properties: {} }, 0, tile(0)), tiled);
    expect(isPlace(pick({ id: 7, properties: {} }, 4, tile(1)), { id: "L" }, numbered)).toBe(true);
    expect(isPlace(pick({ id: 8, properties: {} }, 0, tile(0)), { id: "L" }, numbered)).toBe(false);
    const old = placeOf(pick({ properties: {} }, 0, tile(0)), tiled);
    expect([tile(0), tile(1)].map((at) => isPlace(pick({ properties: {} }, 0, at), { id: "L" }, old))).toEqual([true, false]);
  });
});

describe("a place through a change of its layer", () => {
  const features = [square(0, { name: "a", people: 1 }), square(2, { name: "b", people: 2 }), square(4, { name: "c", people: 3 })];
  const before = layer(features);
  const place = placeOf(pick(features[1], 1), before);

  it("is untouched while the data is the same, or there is none to read", () => {
    expect(followPlace(place, { ...before, name: "New name" } as RenderedLayer)).toBe(place);
    expect(followPlace(place, layer(null))).toBe(place);
    const estimate = layer([square(9)], { popup: [] });
    expect(followPlace(place, estimate), "an estimate under a slider").toBe(place);
    expect([before, estimate, layer(null)].map((one) => showsPlace(one, place))).toEqual([true, false, false]);
  });

  it.each<[string, RenderedLayer | undefined]>([
    ["its layer has left the map", undefined],
    ["its layer is hidden", { ...before, visible: false }],
    ["its layer is drawn as another kind", { ...before, viz: { type: "heatmap" } as LayerViz }],
    ["a filter drops it", layer([features[0], features[2]])],
    ["it became tiles", layer(null, { tiles: { url: "/t/1" } })],
    ["the data is empty", layer([])],
  ])("is gone when %s", (_case, after) => {
    expect(followPlace(place, after)).toBeNull();
  });

  it("is the same shape at the same spot, wherever it stands in the data now", () => {
    const after = layer([square(4), square(2 + 1e-11, { name: "b", people: 20, rate: 0.5 })]);
    expect(followPlace(place, after)).toMatchObject({ source: after.geojson, index: 1, properties: { people: 20, rate: 0.5 } });
    // Followed once, it is followed again from there.
    const again = layer([square(2, { people: 21 })]);
    expect(followPlace(followPlace(place, after)!, again)).toMatchObject({ index: 0, properties: { people: 21 } });
  });

  it("among several at one spot is the one with the same values, else the one in the same row", () => {
    const at = [1, 1];
    const all = [point(at, { name: "a", floor: 1 }), point(at, { name: "b", floor: 2 }), point(at, { name: "c", floor: 3 })];
    const second = placeOf(pick(all[1], 1), layer(all));
    expect(followPlace(second, layer([point(at, { name: "b", floor: 2 }), point(at, { name: "x", floor: 2 })]))).toMatchObject({ index: 0 });
    expect(followPlace(second, layer([point(at, { name: "p" }), point(at, { name: "q" }), point(at, { name: "r" })]))).toMatchObject({ index: 1 });
    expect(followPlace(second, layer([point([5, 5], { name: "b", floor: 2 }), point([5, 5]), point(at, { name: "r" })]))).toMatchObject({ index: 2 });
  });

  it("among several at one spot is the one with its identity, whatever became of its values", () => {
    const at = [1, 1];
    const drawn = (id: string, name: string) => point(at, { feature_id: id, name, kind: "point" });
    const all = [drawn("f1", "a"), drawn("f2", "b")];
    const place = placeOf(pick(all[1], 1), layer(all));
    expect(followPlace(place, layer([drawn("f2", "z"), drawn("f3", "b")]))).toMatchObject({ index: 0, properties: { name: "z" } });
  });

  it("is gone when the shape with its identity lies elsewhere now", () => {
    const drawn = [point([1, 1], { feature_id: "f1" }), point([2, 2], { feature_id: "f2" })];
    const second = placeOf(pick(drawn[1], 1), layer(drawn));
    expect(followPlace(second, layer([drawn[0], point([3, 3], { feature_id: "f2" })]))).toBeNull();
  });

  it("in tiles goes with them: new tiles hold other parts and numbers", () => {
    const tiled = (url: string | null) => layer(null, { tiles: url === null ? null : { url } });
    const inTile = placeOf(pick({ id: 7, properties: {} }, 0, { tile: { index: { x: 0, y: 0, z: 1 }, content: [square(0)] } }), tiled("/t/1"));
    expect(followPlace(inTile, tiled("/t/1"))).toBe(inTile);
    expect(followPlace(inTile, tiled(null)), "the new tiles are being made").toBe(inTile);
    expect(followPlace(inTile, tiled("/t/2"))).toBeNull();
    expect(followPlace(inTile, layer([square(0)]))).toBeNull();
  });
});

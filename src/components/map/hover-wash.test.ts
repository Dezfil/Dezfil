import { describe, expect, it, vi } from "vitest";
import { WebMercatorViewport, type Layer, type PickingInfo } from "@deck.gl/core";
import { GeoJsonLayer, IconLayer } from "@deck.gl/layers";
import type { MapLibreOverlay } from "@deck.gl/maplibre";
// Deck's own picker, which the package does not hand out.
import DeckPicker from "../../../node_modules/@deck.gl/core/dist/lib/deck-picker.js";
import { defaultStyle } from "@/lib/style/defaults";
import { endHover, HOVER_WASH, JUST_OFF_THE_MAP, washKeeper } from "./hover-wash";
import { createTiledLayer } from "./tiled-layer";

/**
 * The green wash under the pointer, on deck's own layers and its own picker:
 * what they do with a place whose wash is taken off, and with a pointer that
 * leaves. What a graphics card then paints only a browser shows.
 */

interface Picker {
  lastPickedInfo: { index: number; layerId: string | null; info: unknown };
  pickObject: (options: object) => unknown;
}

describe("a pointer that leaves the map", () => {
  const view = new WebMercatorViewport({ width: 800, height: 600, longitude: 13, latitude: 52, zoom: 10 });
  /** What deck does with a pointer at a point, a place having been under it
   * before: as its own `_pick` calls its picker, on a screen of this density. */
  function pointed(at: { x: number; y: number }, density: number) {
    const washed = vi.fn();
    const layer = { id: "L", props: { id: "L", pickable: true, operation: "draw" }, parent: null, getPickingInfo: ({ info }: { info: object }) => info, updateAutoHighlight: washed };
    const canvasContext = {
      cssToDeviceRatio: () => density,
      // As luma works it out: the last device pixel of this CSS pixel's own.
      cssToDevicePixels: ([x, y]: [number, number]) => {
        const across = Math.round(x * density);
        return { x: across, y: Math.round(y * density), width: Math.max(Math.round((x + 1) * density) - 1 - across + 1, 1), height: density };
      },
    };
    const picker = new DeckPicker({ getDefaultCanvasContext: () => canvasContext } as never) as unknown as Picker;
    const read = vi.fn(() => ({ pickedColors: new Uint8Array(4), pickedObjects: [] }));
    Object.assign(picker, { _resizeBuffer: () => {}, _drawAndSampleSync: read, _drawAndSample: read, pickingFBO: { width: 800 * density, height: 600 * density } });
    picker.lastPickedInfo = { index: 3, layerId: "L", info: null };
    picker.pickObject({
      layers: [layer], views: {}, viewports: [view].filter((one) => one.containsPixel(at)), canvasContext, onViewportActive: () => {}, effects: [],
      ...at, radius: 0, depth: 1, mode: "hover", unproject3D: false,
    });
    return { washed, last: picker.lastPickedInfo.layerId, read };
  }

  it("keeps deck's wash with deck's own answer to it", () => {
    // What the overlay asks for a pointer that left. Should deck answer it one
    // day, the point just off the map is no longer needed.
    const { washed, last } = pointed({ x: -1, y: -1 }, 2);
    expect([washed.mock.calls.length, last]).toEqual([0, "L"]);
  });

  it.each([1, 1.25, 1.5, 2, 3])("ends it with the point just off the map, on a screen of density %d", (density) => {
    const { washed, last, read } = pointed(JUST_OFF_THE_MAP, density);
    expect(washed).toHaveBeenCalledOnce();
    expect(washed.mock.calls[0][0]).toMatchObject({ picked: false, color: null, index: -1 });
    expect(last).toBeNull();
    // Nothing of the map is read: what lies in its corner is not under it.
    expect(read).not.toHaveBeenCalled();
  });

  it("is told to deck as a pointer there", () => {
    const pointed = vi.fn();
    endHover({ _deck: { _onPointerMove: pointed } } as unknown as MapLibreOverlay);
    expect(pointed).toHaveBeenCalledWith({ type: "pointermove", offsetCenter: { x: -0.99, y: 0 } });
    expect(() => endHover(null)).not.toThrow();
  });
});

describe("the wash on the clicked place", () => {
  const color = new Uint8Array([6, 0, 0]);
  const pick = (layer: unknown, index: number, more: object = {}) =>
    ({ layer, index, picked: true, color, object: { properties: {} }, x: 0, y: 0, pixelRatio: 1, ...more }) as unknown as PickingInfo;
  /** A layer that says which place it is told to wash. */
  const layer = (id = "L") => ({ id, updateAutoHighlight: vi.fn() });
  const told = (one: ReturnType<typeof layer>) => one.updateAutoHighlight.mock.calls.map(([info]) => (info.picked ? "on" : "off"));

  it("is taken off once, however long the pointer moves there", () => {
    const L = layer();
    const wash = washKeeper();
    for (let i = 0; i < 3; i++) wash.under(pick(L, 5), true);
    expect(told(L)).toEqual(["off"]);
    expect(L.updateAutoHighlight.mock.calls[0][0]).toMatchObject({ color: null, object: null, index: 5 });
  });

  it("is taken off again when the pointer comes back, and in the next tile of the place", () => {
    const L = layer();
    const wash = washKeeper();
    const tile = (x: number) => ({ object: { id: 12, properties: {} }, tile: { index: { x, y: 0, z: 4 } } });
    wash.under(pick(L, 5), true);
    wash.under(pick(L, 6), false);
    wash.under(pick(L, 5), true);
    wash.under(pick(L, 2, tile(1)), true);
    wash.under(pick(L, 8, tile(2)), true);
    expect(told(L)).toEqual(["off", "off", "off", "off"]);
  });

  it("is laid again on the same place once the pop-up has closed under a resting pointer", () => {
    const L = layer();
    const wash = washKeeper();
    wash.under(pick(L, 5), true);
    wash.under(pick(L, 5), false);
    wash.under(pick(L, 5), false);
    expect(told(L)).toEqual(["off", "on"]);
  });

  it("is none of its business on every other place", () => {
    const L = layer();
    const wash = washKeeper();
    wash.under(pick(L, 1), false);
    wash.under(pick(null, -1, { object: undefined, picked: false }), false);
    wash.under(pick(L, 2), false);
    expect(told(L)).toEqual([]);
  });

  /** The place a deck layer's shader is told to wash; undefined untold. */
  const shaderOf = (one: Layer) => {
    const set = vi.fn();
    Object.assign(one, { setShaderModuleProps: set, setNeedsRedraw: () => {} });
    return () => set.mock.lastCall?.[0].picking.highlightedObjectColor as Uint8Array | null | undefined;
  };

  it("leaves a layer's shader with no place to wash", () => {
    const icons = new IconLayer({ id: "L:icon", data: [], pickable: true, ...HOVER_WASH } as unknown as ConstructorParameters<typeof IconLayer>[0]);
    const washed = shaderOf(icons);
    const info = pick(icons, 5);
    icons.updateAutoHighlight(info);
    expect(washed()).toBe(color);
    washKeeper().under(info, true);
    expect(washed()).toBeNull();
  });

  it.each([["polygons", "L-polygons-fill"], ["points", "L-points-circle"]])("reaches the %s under a layer of features", (featureType, id) => {
    const parts = ["L-polygons-fill", "L-polygons-stroke", "L-points-circle"].map((part) => new IconLayer({ id: part, data: [], pickable: true, ...HOVER_WASH } as unknown as ConstructorParameters<typeof IconLayer>[0]));
    const washed = parts.map(shaderOf);
    const features = new GeoJsonLayer({ id: "L", data: { type: "FeatureCollection", features: [] }, pickable: true, ...HOVER_WASH } as unknown as ConstructorParameters<typeof GeoJsonLayer>[0]);
    Object.assign(features, { getSubLayers: () => parts });
    const info = pick(features, 5, { featureType });
    features.updateAutoHighlight(info);
    expect(washed[parts.findIndex((part) => part.id === id)]()).toBe(color);
    washKeeper().under(info, true);
    for (const at of washed) expect(at() ?? null).toBeNull();
  });

  it("in tiles goes by the place's number, in every tile it lies in", () => {
    const tiles = createTiledLayer({ id: "L", style: defaultStyle("POLYGON"), tiles: { url: "/t/{z}/{x}/{y}" } }, { interactive: true, markScale: 1, labelTone: "light" }) as unknown as Layer & { getSubLayerPropsByTile(tile: object): unknown };
    Object.assign(tiles, { state: { hoveredFeatureId: null, hoveredFeatureLayerName: null }, setState(next: object) { Object.assign(this.state, next); } });
    const washedRow = (content: unknown) => (tiles.getSubLayerPropsByTile({ content }) as { highlightedObjectIndex: number }).highlightedObjectIndex;
    const place = (id?: number) => ({ type: "Feature", ...(id === undefined ? null : { id }), properties: { layerName: "features" }, geometry: null });
    const info = pick(tiles, 1, { object: place(12) });
    tiles.updateAutoHighlight(info);
    expect([washedRow([place(3), place(12)]), washedRow([place(12)]), washedRow([place(3)])]).toEqual([1, 0, -1]);
    washKeeper().under(info, true);
    expect(washedRow([place(3), place(12)])).toBe(-1);
    // Tiles made before places had numbers are not washed at all.
    tiles.updateAutoHighlight(pick(tiles, 0, { object: place() }));
    expect(washedRow([place()])).toBe(-1);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import type { Layer as DeckLayer } from "@deck.gl/core";
import { HookHarness, hookReact } from "../workflow-canvas/hook-harness";
vi.mock("react", () => hookReact);
import type { LiveDim } from "@/lib/live-filters";
import { defaultStyle } from "@/lib/style/defaults";
import type { LayerViz } from "@/lib/viz";
import type { PinnedPopup } from "./canvas-pointer";
import type { RenderedLayer } from "./MapCanvas";
import { usePlaceMark } from "./use-place-mark";

/**
 * The mark over the canvas's own layers, through what happens on the map
 * while a pop-up is open.
 */

const geojson = { type: "FeatureCollection", features: [] };
const base: RenderedLayer = { id: "L", name: "L", visible: true, geojson, style: defaultStyle("POLYGON") };
const own = [{ id: "L" }] as unknown as DeckLayer[];
const unmounts: (() => void)[] = [];
afterEach(() => unmounts.splice(0).forEach((unmount) => unmount()));

function pinnedOn(place: Partial<PinnedPopup["place"]> = {}): PinnedPopup {
  return {
    lng: 0, lat: 0, x: 0, y: 0, card: { layer: "L", title: "a", rows: [] },
    place: { owner: "L", drawnAs: "points", source: geojson, index: 0, properties: { year: 2000 }, shape: { type: "Point", coordinates: [1, 1] }, ...place },
  };
}

function canvas(layer = base) {
  const setProps = vi.fn<(props: { layers: DeckLayer[] }) => void>();
  const pointed = vi.fn();
  /** The deck layers on the map now, which hold its tiles. */
  const onMap: { current: object[] } = { current: [] };
  const overlay = { current: { setProps, _deck: { _onPointerMove: pointed, layerManager: { getLayers: () => onMap.current } } } as never };
  const deckLayers = { current: own };
  const layers = { current: [layer] };
  const filters: { current: Record<string, LiveDim[]> } = { current: {} };
  const ranges: { current: Record<string, [number, number][]> } = { current: {} };
  const pinnedRef: { current: PinnedPopup | null } = { current: null };
  const markScaleRef = { current: 1 };
  const h = new HookHarness(() => usePlaceMark({
    overlayRef: overlay, deckLayersRef: deckLayers, layersRef: layers, liveFiltersRef: filters, liveRangesRef: ranges,
    pinned: pinnedRef.current, pinnedRef, markScaleRef, tone: "light",
  }));
  unmounts.push(() => h.unmount());
  const last = () => (setProps.mock.lastCall?.[0].layers ?? []) as unknown as { id: string; props: { data: unknown; visible: boolean } }[];
  return {
    h, setProps, pointed, deckLayers, layers, filters, ranges, last, onMap,
    marks: () => last().filter(({ id }) => id.startsWith("clicked-place")),
    pin: (pinned: PinnedPopup | null) => { pinnedRef.current = pinned; h.render(); },
  };
}

describe("the mark over the canvas's layers", () => {
  it("is there while a pop-up is open, last of all, and is none of the canvas's own", () => {
    const c = canvas();
    c.h.value.draw(own);
    expect(c.last()).toEqual(own);
    c.pin(pinnedOn());
    expect(c.last().map(({ id }) => id)).toEqual(["L", "clicked-place-ring-light", "clicked-place-ring-dark"]);
    // A picture of the map and its readiness count these.
    expect(c.deckLayers.current).toBe(own);
    c.pin(null);
    expect(c.last()).toEqual(own);
  });

  it("does not draw again while the map moves under the card, or without one", () => {
    const c = canvas();
    expect(c.setProps).not.toHaveBeenCalled();
    const pinned = pinnedOn();
    c.pin(pinned);
    const drawn = c.setProps.mock.calls.length;
    c.pin({ ...pinned, x: 40, y: 30 });
    expect(c.setProps).toHaveBeenCalledTimes(drawn);
  });

  it("hides with its place under a slider and comes back, without being worked out again", () => {
    const c = canvas();
    c.filters.current = { L: [{ field: "year", kind: "range", range: [1990, 2010] }] };
    c.pin(pinnedOn({ shape: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } }));
    const [before] = c.marks();
    c.ranges.current = { L: [[2005, 2010]] };
    c.h.value.draw(own);
    expect(c.marks().map(({ props }) => props.visible)).toEqual([false, false]);
    c.ranges.current = { L: [[1995, 2010]] };
    c.h.value.draw(own);
    expect(c.marks().map(({ props }) => props.visible)).toEqual([true, true]);
    expect(c.marks()[0].props.data).toBe(before.props.data);
  });

  it("fits the layer's look as it is now", () => {
    const c = canvas();
    c.pin(pinnedOn());
    const radius = () => (c.marks()[0].props.data as { radius: number }[])[0].radius;
    const before = radius();
    c.layers.current = [{ ...base, style: { ...base.style, pointRadius: base.style.pointRadius + 10 } }];
    c.h.value.draw(own);
    expect(radius()).toBe(before + 10);
  });

  it("goes when a cluster takes the point in, and comes back with it", () => {
    const viz = { type: "cluster", radiusPx: 40, color: "fixed", showCounts: false } as LayerViz;
    const c = canvas({ ...base, viz });
    const pinned = pinnedOn({ drawnAs: "cluster" });
    const bubbles = (...data: object[]) => [{ id: "L:cluster", props: { data } }] as unknown as DeckLayer[];
    c.h.value.draw(bubbles({ clusterId: null, properties: pinned.place.properties }));
    c.pin(pinned);
    expect(c.marks()).toHaveLength(2);
    c.h.value.draw(bubbles({ clusterId: 4, properties: {} }));
    expect(c.marks()).toHaveLength(0);
    c.h.value.draw(bubbles({ clusterId: 4, properties: {} }, { clusterId: null, properties: pinned.place.properties }));
    expect(c.marks()).toHaveLength(2);
  });

  it("goes while a slider draws estimates, where the place may be another, and comes back with the answer", () => {
    const c = canvas();
    const pinned = pinnedOn();
    c.pin(pinned);
    expect(c.marks()).toHaveLength(2);
    // The card stays for now, about the place in the answer before.
    c.layers.current = [{ ...base, popup: [], geojson: { ...geojson } }];
    c.h.value.draw(own);
    expect(c.marks()).toHaveLength(0);
    c.layers.current = [base];
    c.h.value.draw(own);
    expect(c.marks()).toHaveLength(2);
  });

  describe("in tiles", () => {
    const part = (x: number) => ({ index: { x, y: 0, z: 1 }, isVisible: true, content: [{ id: 7, geometry: { type: "Polygon", coordinates: [[[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.2]]] } }] });
    const inTiles = pinnedOn({ source: "/t/1", shape: null, tile: { number: 7, clicked: { x: 0, y: 0, z: 1, shape: part(0).content[0].geometry } } });
    const drawing = (id: string, ...tiles: object[]) => ({ id, state: { tileset: { tiles } } });
    const tiled = () => {
      const c = canvas({ ...base, geojson: null, tiles: { url: "/t/1" } });
      return { ...c, parts: () => (c.marks()[0]?.props.data as unknown[] | undefined)?.length ?? 0, come: (id = "L") => { c.h.value.onTiles(id); c.h.render(); } };
    };

    it("grows as the tiles of its layer come", () => {
      const c = tiled();
      c.onMap.current = [drawing("L:mvt", part(0))];
      c.pin(inTiles);
      expect(c.parts()).toBe(1);
      c.onMap.current = [drawing("L:mvt", part(0), part(1))];
      c.come("another layer");
      expect(c.parts()).toBe(1);
      c.come();
      expect(c.parts()).toBe(2);
    });

    it("comes back when a filter gives its layer another drawing, and when it is cleared again", () => {
      const c = tiled();
      const clicked = drawing("L:mvt", part(0));
      c.onMap.current = [clicked];
      c.pin(inTiles);
      for (const id of ["L:mvt:windowed", "L:mvt"]) {
        // Deck empties the drawing that went, and the new one begins without a tile.
        clicked.state.tileset.tiles = [];
        c.onMap.current = [drawing(id)];
        c.come();
        expect(c.parts(), id).toBe(0);
        c.onMap.current = [drawing(id, part(0), part(1))];
        c.come();
        expect(c.parts(), id).toBe(2);
      }
    });
  });

  it("takes the pointer's wash off the map when new data moves the place to another row", () => {
    const c = canvas();
    const pinned = pinnedOn();
    c.pin(pinned);
    c.pin(pinnedOn({ index: 4 }));
    expect(c.pointed, "another place clicked in the same data").not.toHaveBeenCalled();
    c.pin({ ...pinned, place: { ...pinned.place, source: { ...geojson }, index: 0 } });
    expect(c.pointed).toHaveBeenCalledOnce();
  });
});

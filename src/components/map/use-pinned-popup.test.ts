import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PickingInfo } from "@deck.gl/core";
import type * as maplibregl from "maplibre-gl";
import { HookHarness, hookReact } from "../workflow-canvas/hook-harness";
vi.mock("react", () => hookReact);
import { armDrawTool, closeDraw, drawState, openDraw, resetDraw, setDrawSelection } from "../builder/draw/draw-mode";
import { builderCanvasPick } from "../builder/draw/canvas-pick";
import { armPick, disarmPick, offerLayer } from "../builder/drawer/pick-mode";
import { coverBuilder } from "../map-preview/under-preview";
import { pointerHandlers, type FeaturePickHandler } from "./canvas-pointer";
import type { RenderedLayer } from "./MapCanvas";
import { usePinnedPopup } from "./use-pinned-popup";

/**
 * A feature's pop-up pinned on the map, what it does while the layers change
 * under it, and what ends it: Escape, with the builder's draw mode on the
 * page too, the feature it describes leaving the map, and a drawn shape
 * selected after it. The card is
 * pinned the way the canvas pins it, by a click through the pointer
 * handlers; the window delivers a key to its capture listeners first and
 * to its bubbling ones only if none stopped it, as a browser does.
 */

type Listener = (event: unknown) => void;
let capture: Set<Listener>;
let bubble: Set<Listener>;
const unmounts: (() => void)[] = [];

beforeEach(() => {
  capture = new Set();
  bubble = new Set();
  const phase = (options?: boolean | AddEventListenerOptions) => (options === true || (typeof options === "object" && options.capture) ? capture : bubble);
  vi.stubGlobal("window", {
    addEventListener: (type: string, fn: Listener, options?: boolean | AddEventListenerOptions) => { if (type === "keydown") phase(options).add(fn); },
    removeEventListener: (type: string, fn: Listener, options?: boolean | AddEventListenerOptions) => { if (type === "keydown") phase(options).delete(fn); },
  });
  // The Tools picker listens on the document for its own Escape, and the draw
  // mode asks it for an open menu. None is open here.
  vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null });
});
afterEach(() => {
  unmounts.splice(0).forEach((unmount) => unmount());
  resetDraw();
  disarmPick();
  vi.unstubAllGlobals();
});

/** A key pressed with nothing in particular focused. */
function press(key: string) {
  let stopped = false;
  let prevented = false;
  const event = {
    key, target: null, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false,
    get defaultPrevented() { return prevented; },
    preventDefault() { prevented = true; },
    stopPropagation() { stopped = true; },
  };
  for (const fn of [...capture]) fn(event);
  if (!stopped) for (const fn of [...bubble]) fn(event);
  return prevented;
}

const feature = (id: string, kind = "point", at = id.charCodeAt(0)) => ({ type: "Feature", geometry: { type: "Point", coordinates: [at, 52] }, properties: { feature_id: id, kind, name: `Shape ${id}` } });
const layer = (id: string, features: unknown[], extra: Partial<RenderedLayer> = {}): RenderedLayer =>
  ({ id, name: `Layer ${id}`, style: {}, visible: true, popup: null, tooltip: null, geojson: { type: "FeatureCollection", features }, ...extra }) as unknown as RenderedLayer;

function canvas(initial: RenderedLayer[], pick?: FeaturePickHandler) {
  let layers = initial;
  const h = new HookHarness(() => usePinnedPopup(layers));
  unmounts.push(() => h.unmount());
  const handlers = pointerHandlers({
    instance: {
      getCanvas: () => ({ style: { cursor: "" } }),
      getContainer: () => ({ clientWidth: 800, clientHeight: 600 }),
      easeTo: vi.fn(),
      getZoom: () => 4,
    } as unknown as maplibregl.Map,
    interactive: true,
    isDragging: () => false,
    pinnedRef: h.value.pinnedRef,
    layersRef: { get current() { return layers; } },
    markScaleRef: { current: 1 },
    onFeaturePickRef: { current: pick },
    setHover: () => {},
    setPinned: (value) => { h.value.setPinned(value); h.render(); },
  });
  /** A click on the feature at this index of the layer's data. */
  const click = (layerId: string, index: number) => {
    const data = layers.find((l) => l.id === layerId)!.geojson as { features: { properties: Record<string, unknown> }[] };
    handlers.onClick({ object: data.features[index], layer: { id: layerId, updateAutoHighlight: () => {} }, index, x: 100, y: 100, coordinate: [13.4, 52.5] } as unknown as PickingInfo);
  };
  const draw = (next: RenderedLayer[]) => { layers = next; h.render(); };
  return { h, click, draw, pinned: () => h.render().pinned };
}

describe("Escape with the draw dock open", () => {
  it("closes the pinned pop-up first when draw has nothing of its own in progress, and the dock on the next press", () => {
    const c = canvas([layer("L", [feature("a")])]);
    openDraw();
    c.click("L", 0);
    expect(c.pinned()).not.toBeNull();
    press("Escape");
    expect(c.pinned(), "the pop-up stayed pinned under the draw dock").toBeNull();
    expect(drawState().open, "the press that closed the pop-up also closed the dock").toBe(true);
    press("Escape");
    expect(drawState().open).toBe(false);
  });

  it("disarms an armed tool before it closes the pinned pop-up", () => {
    const c = canvas([layer("L", [feature("a")])]);
    openDraw();
    c.click("L", 0);
    armDrawTool("polygon");
    press("Escape");
    expect(drawState().tool).toBeNull();
    expect(c.pinned()).not.toBeNull();
    press("Escape");
    expect(c.pinned(), "the pop-up stayed pinned under the draw dock").toBeNull();
    expect(drawState().open).toBe(true);
  });

  it("clears a drawn shape's selection before it closes the pinned pop-up", () => {
    const c = canvas([layer("L", [feature("a")])]);
    closeDraw();
    c.click("L", 0);
    setDrawSelection({ layerId: "S", table: "sketch", tableId: "t", featureId: "s1", kind: "polygon" });
    press("Escape");
    expect(drawState().selected).toBeNull();
    expect(c.pinned()).not.toBeNull();
    press("Escape");
    expect(c.pinned()).toBeNull();
  });

  it("still closes the dock on Escape when no pop-up is pinned", () => {
    canvas([layer("L", [feature("a")])]);
    openDraw();
    press("Escape");
    expect(drawState().open).toBe(false);
  });
});

describe("the feature the pinned pop-up describes", () => {
  it("closes the pop-up when that drawn shape leaves its layer's data", () => {
    const c = canvas([layer("L", [feature("a"), feature("b")])]);
    c.click("L", 1);
    expect(c.pinned()).not.toBeNull();
    c.draw([layer("L", [feature("a")])]);
    expect(c.pinned(), "the pop-up outlived the shape it describes").toBeNull();
  });

  it("closes the pop-up when that drawn shape was moved elsewhere", () => {
    const c = canvas([layer("L", [feature("a"), feature("b")])]);
    c.click("L", 1);
    c.draw([layer("L", [feature("a"), feature("b", "point", 7)])]);
    expect(c.pinned(), "the pop-up stayed at a place the shape has left").toBeNull();
  });

  it("closes the pop-up when its layer leaves the map", () => {
    const c = canvas([layer("L", [feature("a")]), layer("M", [feature("m")])]);
    c.click("L", 0);
    c.draw([layer("M", [feature("m")])]);
    expect(c.pinned(), "the pop-up outlived its layer").toBeNull();
  });

  it("keeps the pop-up while the shape is still drawn, whatever else changed", () => {
    const c = canvas([layer("L", [feature("a"), feature("b")])]);
    c.click("L", 1);
    c.draw([layer("L", [feature("b"), feature("c")])]);
    expect(c.pinned()).not.toBeNull();
    // Between answers a layer has no data to read: nothing is known gone.
    c.draw([layer("L", [], { geojson: null })]);
    expect(c.pinned()).not.toBeNull();
  });

  const plain = (name: string, at: number, more: object = {}) => ({ type: "Feature", geometry: { type: "Point", coordinates: [at, 52] }, properties: { name, ...more } });

  it("follows a place with no identity of its own through new data, to its new values", () => {
    const c = canvas([layer("L", [plain("x", 1), plain("y", 2, { people: 10 })])]);
    c.click("L", 1);
    expect(c.pinned()?.card).toEqual({ layer: "Layer L", title: "y", rows: [["people", "People", "10"]] });
    c.draw([layer("L", [plain("Y", 2, { people: 397000 })])]);
    expect(c.pinned()?.card).toEqual({ layer: "Layer L", title: "Y", rows: [["people", "People", "397,000"]] });
    expect(c.pinned()?.place.index).toBe(0);
  });

  it("closes when nothing lies at the place any more", () => {
    const c = canvas([layer("L", [plain("x", 1), plain("y", 2)])]);
    c.click("L", 1);
    c.draw([layer("L", [plain("x", 1), plain("y", 3)])]);
    expect(c.pinned(), "the pop-up outlived its place").toBeNull();
  });

  it("closes when its layer is hidden or drawn as another kind", () => {
    const data = [plain("x", 1)];
    for (const change of [{ visible: false }, { viz: { type: "cluster" } }] as Partial<RenderedLayer>[]) {
      const c = canvas([layer("L", data)]);
      c.click("L", 0);
      c.draw([layer("L", data, change)]);
      expect(c.pinned(), JSON.stringify(change)).toBeNull();
    }
  });

  it("stays the same object through a change of the layer's look, and takes a new name for it", () => {
    const first = layer("L", [plain("x", 1)]);
    const c = canvas([first]);
    c.click("L", 0);
    const before = c.pinned();
    c.draw([{ ...first, style: { opacity: 0.5 } as RenderedLayer["style"] }]);
    expect(c.pinned()).toBe(before);
    c.draw([{ ...first, name: "Wells" }]);
    expect(c.pinned()?.card.layer).toBe("Wells");
    expect(c.pinned()?.place).toBe(before?.place);
  });

  it("keeps its words while a slider draws estimates, and has the new ones once the answer is there", () => {
    const c = canvas([layer("L", [plain("x", 1, { people: 10 })])]);
    c.click("L", 0);
    const before = c.pinned();
    c.draw([layer("L", [plain("", 1, { people: 7 })], { popup: [] })]);
    expect(c.pinned()).toBe(before);
    c.draw([layer("L", [plain("x", 1, { people: 8 })])]);
    expect(c.pinned()?.card.rows).toEqual([["people", "People", "8"]]);
  });
});

describe("a click the builder takes before the pop-up", () => {
  /** The builder's answer to a feature click: the armed Tools picker's
   * pick first, then a drawn shape's selection; these layers' sketch
   * tables by layer. */
  const builder = (sketches: Record<string, { table: string; tableId: string }>): FeaturePickHandler => (layerId, feature) =>
    builderCanvasPick(layerId, feature, (id) => offerLayer({ id, name: id, sql: `SELECT * FROM ${id}` }), (id) => sketches[id]);
  const layers = () => [layer("L", [feature("a")]), layer("S", [feature("s1", "polygon")])];

  it("closes a pinned pop-up when a drawn shape is selected", () => {
    const c = canvas(layers(), builder({ S: { table: "sketch_1", tableId: "t1" } }));
    c.click("L", 0);
    expect(c.pinned()).not.toBeNull();
    c.click("S", 0);
    expect(drawState().selected).toEqual({ layerId: "S", table: "sketch_1", tableId: "t1", featureId: "s1", kind: "polygon" });
    expect(c.pinned(), "the pop-up stayed pinned over the shape selected after it").toBeNull();
  });

  it("says that a drawn shape belongs to another map or layer, to somebody who selects shapes alone", () => {
    const said: string[] = [];
    const pick = () => builderCanvasPick("copy", { featureId: "s1", kind: "polygon" }, () => false, () => undefined, (words) => said.push(words));
    openDraw();
    expect([pick(), said]).toEqual([false, []]);
    armDrawTool("select");
    expect([pick(), said]).toEqual([false, ["This shape was drawn in another map or layer. Change it there."]]);
    expect(drawState().selected).toBeNull();
    resetDraw();
  });

  it("leaves a pinned pop-up standing when the Tools picker takes the click, a drawn shape's included", () => {
    const c = canvas(layers(), builder({ S: { table: "sketch_1", tableId: "t1" } }));
    c.click("L", 0);
    const tried: string[] = [];
    armPick({ label: "Input", tryLayer: (picked) => { tried.push(picked.id); return null; } });
    c.click("S", 0);
    expect(tried).toEqual(["S"]);
    expect(drawState().selected).toBeNull();
    expect(c.pinned()).not.toBeNull();
  });
});

describe("a pop-up on the builder's map while a preview lies over it", () => {
  it("stays, as draw mode does, while one on the preview closes and keeps the press to itself", () => {
    const builder = canvas([layer("L", [feature("a")])]);
    builder.click("L", 0);
    openDraw();
    armDrawTool("point");
    const uncover = coverBuilder();
    unmounts.push(uncover);
    const preview = canvas([layer("P", [feature("b")])]);
    preview.click("P", 0);
    // The preview reads that the press was taken, and stays.
    expect(press("Escape")).toBe(true);
    expect([builder.pinned() !== null, preview.pinned(), drawState().tool]).toEqual([true, null, "point"]);
    // The next one nobody takes, so the preview closes.
    expect(press("Escape")).toBe(false);
    uncover();
    expect(press("Escape")).toBe(true);
    expect(drawState().tool).toBeNull();
  });
});

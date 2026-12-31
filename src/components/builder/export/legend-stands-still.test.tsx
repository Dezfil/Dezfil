import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SizeStep } from "@/lib/export/image-definition";
import { ELEMENT_STEP_SCALE, elementScale } from "@/lib/export/space";
import type { LayerStyle } from "@/lib/style/style";
import type { MapWidget } from "@/lib/widgets";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { buildCompositionMapInputs } from "./composition-map-inputs";
import { ExportComposition } from "./ExportComposition";

/**
 * A legend at the lower right of an image stands on the widgets' column or
 * alone in its corner, whichever has the room. In the column it takes its
 * share from the widgets above it, and what they lose must not read as room
 * in the corner: the legend would go back and forth for ever, and an image
 * would show whichever place it had at that moment.
 *
 * The host has no layout, so the boxes that decide are given here as the
 * stylesheet draws them: 12 pixels from the frame, 10 between the cards, each
 * part times its own size step.
 */

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("../../map/legend-fit", () => ({ fitLegendWidth: () => null, LEGEND_MIN_WIDTH: 180, LEGEND_MAX_WIDTH: 240 }));

const WIDTH = 960, HEIGHT = 540;
const STYLE: LayerStyle = { fill: { type: "constant", color: { r: 18, g: 147, b: 154, a: 1 } }, fillOpacity: 0.72,
  stroke: { r: 12, g: 16, b: 24, a: 1 }, strokeOpacity: 0.85, strokeWidth: 0, pointRadius: 3, opacity: 1 };
const note = { id: "n", type: "note", layerId: null, title: "About", field: null, agg: "count", aggField: null, unit: null, note: "Counted in 2025.", format: null, visible: true } as MapWidget;

type Box = { getBoundingClientRect?: () => object; offsetWidth?: number; offsetHeight?: number; scrollHeight?: number };
const proto = HostElement.prototype as unknown as Box;
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
let frames: (() => void)[], observers: Set<() => void>;
/** How high all the widgets and the legend are, before any size step. */
let widgetsHigh = 0, legendHigh = 0;

const railScale = () => Number(host.document.querySelectorAll("div").find((one) => one.style.getPropertyValue("--rail-scale"))!.style.getPropertyValue("--rail-scale"));
const docked = () => host.document.querySelector("[data-export-composition]")!.getAttribute("data-legend-placement") === "docked";
/** The column as the stylesheet lays it out: a legend in it stays whole. */
const stackHigh = () => {
  const most = HEIGHT / railScale() - 24;
  return Math.min(widgetsHigh, docked() ? most - legendHigh - 10 : Infinity);
};
function boxOf(element: HostElement) {
  if (element.hasAttribute("data-widget-stack")) { const top = 12 * railScale(); return { top, bottom: top + stackHigh() * railScale(), width: 224 * railScale() }; }
  const legendScale = Number(element.style.getPropertyValue("--legend-scale"));
  if (legendScale) { const bottom = HEIGHT - 12; return { top: bottom - legendHigh * legendScale, bottom, width: 200 * legendScale }; }
  return { top: 0, bottom: HEIGHT, width: element.hasAttribute("data-widget-rail") ? 224 * railScale() : WIDTH };
}

beforeEach(() => {
  frames = [];
  observers = new Set();
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("getComputedStyle", () => ({ rowGap: "10px", gap: "10px" }));
  vi.stubGlobal("ResizeObserver", class {
    constructor(private heard: () => void) {}
    observe() { observers.add(this.heard); }
    unobserve() {}
    disconnect() { observers.delete(this.heard); }
  });
  proto.getBoundingClientRect = function (this: HostElement) {
    const { top, bottom, width } = boxOf(this);
    return { top, bottom, left: 0, right: width, width, height: bottom - top };
  } as never;
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get(this: HostElement) { return this.hasAttribute("data-widget-stack") || this.hasAttribute("data-widget-rail") ? 224 : WIDTH; } });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get(this: HostElement) { return this.hasAttribute("data-widget-stack") ? stackHigh() : HEIGHT; } });
  Object.defineProperty(proto, "scrollHeight", { configurable: true, get(this: HostElement) { return this.hasAttribute("data-widget-stack") ? widgetsHigh : HEIGHT; } });
  host = installDomHost();
  root = createRoot(host.document.body as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
  delete proto.getBoundingClientRect; delete proto.offsetWidth; delete proto.offsetHeight; delete proto.scrollHeight;
});

/** Draws the image and lets twenty frames go by, as a browser would: what was
 * resized is measured again. The places the legend had, one after the other. */
function placesOf({ legend, widgets, preview }: { legend: SizeStep; widgets?: SizeStep; preview: boolean }): string[] {
  const ready = vi.fn();
  act(() => root.render(
    <ExportComposition width={WIDTH} height={HEIGHT} outputWidth={1920} interactive={preview} onLegendPlacementReadiness={ready}
      credit={{ corner: "bottom-left", size: "m" }} title={null}
      map={buildCompositionMapInputs({ definitionBasemapLayers: undefined, storedBasemapLayers: null, basemapKey: "light", appearance: "light",
        basemapUrl: "https://tiles.example.test/style.json", basemapKind: "vector", customBasemap: false, labelTone: "light", fallbackColor: "#e9ecef",
        layers: [], liveFilters: null, camera: { lng: 13.4, lat: 52.5, zoom: 11, pitch: 0, bearing: 0 } })}
      legend={{ visible: true, corner: "bottom-right", size: legend }} legendLayers={[{ id: "stops", name: "Stops", style: STYLE, visible: true }]}
      widgets={[note]} {...(widgets ? { widgetSize: widgets } : {})} values={{ widgets: [], layers: [] } as never}
      valuesState={{ status: "current", error: null }} selections={[]} failures={[]} attribution={[]} />,
  ));
  const places: string[] = [];
  let high = stackHigh();
  for (let frame = 0; frame < 20; frame += 1) {
    act(() => { for (const run of frames.splice(0)) run(); });
    if (!ready.mock.lastCall?.[0]) continue;
    const place = docked() ? "in the column" : "in its corner";
    if (places.at(-1) !== place) places.push(place);
    if (stackHigh() !== high) { high = stackHigh(); act(() => { for (const heard of [...observers]) heard(); }); }
  }
  return places;
}

const STEPS = Object.keys(ELEMENT_STEP_SCALE) as SizeStep[];
describe.each([["the preview", true], ["the server's picture", false]])("a legend at the lower right, in %s", (_, preview) => {
  // Left out, as a program may, the widgets are of the middle size.
  const pairs = STEPS.flatMap((legend) => [undefined, ...STEPS].map((widgets) => ({ legend, widgets })));

  it.each(pairs)("stays in the column when the widgets need the corner: legend $legend, widgets $widgets", ({ legend, widgets }) => {
    widgetsHigh = 900;
    legendHigh = 160;
    expect(placesOf({ legend, widgets, preview })).toEqual(["in the column"]);
  });

  it.each(pairs)("stands in its corner when there is room under the widgets: legend $legend, widgets $widgets", ({ legend, widgets }) => {
    widgetsHigh = 150;
    legendHigh = 160;
    expect(placesOf({ legend, widgets, preview })).toEqual(["in its corner"]);
  });

  it("goes by the widgets' own height where the legend's share of the column is less than its corner", () => {
    const rail = elementScale(WIDTH, HEIGHT, "m"), own = elementScale(WIDTH, HEIGHT, "s");
    legendHigh = 160;
    // The gap over the legend is as high as the one between the cards.
    const room = (HEIGHT - 12 - legendHigh * own - 12 * rail) / rail - 10;
    widgetsHigh = Math.floor(room);
    expect(placesOf({ legend: "s", widgets: "m", preview })).toEqual(["in its corner"]);
    act(() => root.render(null));
    widgetsHigh = Math.ceil(room) + 1;
    expect(placesOf({ legend: "s", widgets: "m", preview })).toEqual(["in the column"]);
  });
});

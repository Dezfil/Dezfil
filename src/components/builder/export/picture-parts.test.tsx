import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Corner } from "@/lib/corners";
import type { LayerStyle } from "@/lib/style/style";
import type { MapWidget } from "@/lib/widgets";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import { buildCompositionMapInputs } from "./composition-map-inputs";
import { ExportComposition } from "./ExportComposition";
import styles from "./ExportComposition.module.css";

/**
 * How the parts of an exported image lie on each other. The preview, the file
 * the browser makes and the picture the server makes all draw this one tree:
 * what comes later in it is painted over what comes before, so the credit,
 * which the basemap's licence asks for, is the last part of all.
 */

// The map surface needs a browser and plays no part in the order of the parts.
vi.mock("next/dynamic", () => ({ default: () => () => null }));
// Nor does the legend's width, which a browser measures.
vi.mock("../../map/legend-fit", () => ({ fitLegendWidth: () => null, LEGEND_MIN_WIDTH: 180, LEGEND_MAX_WIDTH: 240 }));

const STYLE: LayerStyle = { fill: { type: "constant", color: { r: 18, g: 147, b: 154, a: 1 } }, fillOpacity: 0.72,
  stroke: { r: 12, g: 16, b: 24, a: 1 }, strokeOpacity: 0.85, strokeWidth: 0, pointRadius: 3, opacity: 1 };
const histogram = { id: "h", type: "histogram", layerId: "stops", title: "Daily riders", field: "riders", agg: "count", aggField: null, unit: null, note: null, format: null, visible: true } as MapWidget;

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  host = installDomHost();
  root = createRoot(host.document.body as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

const draw = (corner: Corner, widgets: MapWidget[] = [histogram], size: "xs" | "s" | "m" | "l" = "s") => {
  act(() => root.render(
    <ExportComposition width={800} height={600} outputWidth={1600}
      credit={{ corner: "bottom-right", size: "s" }} title={{ text: "Survey", size: "s" }}
      map={buildCompositionMapInputs({ definitionBasemapLayers: undefined, storedBasemapLayers: null, basemapKey: "light", appearance: "light",
        basemapUrl: "https://tiles.example.test/style.json", basemapKind: "vector", customBasemap: false, labelTone: "light", fallbackColor: "#e9ecef",
        layers: [], liveFilters: null, camera: { lng: 13.4, lat: 52.5, zoom: 11, pitch: 0, bearing: 0 } })}
      legend={{ visible: true, corner, size }} legendLayers={[{ id: "stops", name: "Stops", style: STYLE, visible: true }]}
      widgets={widgets} values={{ widgets: [{ id: "h", type: "histogram", domain: { min: 0, max: 90 }, bins: [3, 8, 5] }], layers: [] } as never}
      valuesState={{ status: "current", error: null }} selections={[{ widgetId: "h", kind: "range", min: 10, max: 40 } as never]}
      failures={["Roads could not be drawn."]} attribution={[{ label: "© OpenMapTiles", href: "https://openmaptiles.org" }]} />,
  ));
  return host.document.querySelector(`.${styles.chromeLayer}`) as HostElement;
};
const holds = (part: HostElement, selector: string) => part.matches(selector) || part.querySelector(selector) !== null;

describe("the parts of an exported image", () => {
  it.each(["top-left", "bottom-left", "top-right", "bottom-right"] as const)("paints the credit last, over a legend at the %s", (corner) => {
    const chrome = draw(corner);
    const parts = chrome.children;
    expect(chrome.querySelector("[data-map-legend]"), "the legend is one of the parts").not.toBeNull();
    expect(holds(parts.at(-1)!, `.${styles.credit}`)).toBe(true);
  });

  it("paints the widgets under the title and the title under the legend", () => {
    const parts = draw("bottom-left").children;
    const at = (selector: string) => parts.findIndex((part) => holds(part, selector));
    expect(at("[data-widget-rail]")).toBeGreaterThan(-1);
    expect(at(`.${styles.titleChip}`)).toBeGreaterThan(at("[data-widget-rail]"));
    expect(at("[data-map-legend]")).toBeGreaterThan(at(`.${styles.titleChip}`));
  });

  it("stands a legend of a right corner at the head or the foot of the widgets' column", () => {
    const order = (corner: Corner) => (draw(corner).querySelector("[data-widget-rail]") as HostElement).children.map((part) => (part.hasAttribute("data-widget-stack") ? "widgets" : "legend"));
    expect(order("top-right")).toEqual(["legend", "widgets"]);
    expect(order("bottom-right")).toEqual(["widgets", "legend"]);
  });

  it("draws a legend that stands with the widgets at its own size, in their width", () => {
    const zoom = (size: "xs" | "s" | "m" | "l") => {
      const legend = draw("top-right", undefined, size).querySelector("[data-export-docked-legend]")!;
      expect(legend.querySelector("[data-docked]"), "as wide as the widgets").not.toBeNull();
      return Number(legend.style.zoom);
    };
    // The widgets are drawn at M here.
    expect(zoom("m")).toBeCloseTo(1, 5);
    expect(zoom("s")).toBeCloseTo(0.8, 5);
    expect(zoom("l")).toBeCloseTo(1.3, 5);
    expect(zoom("xs")).toBeLessThan(zoom("s"));
  });

  it("shows the range of a histogram without the handles that change it", () => {
    const chrome = draw("bottom-left");
    expect(chrome.querySelectorAll("[data-out]").length).toBeGreaterThan(0);
    expect(chrome.querySelectorAll('[role="slider"]')).toEqual([]);
  });
});

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { defaultStyle } from "@/lib/style/defaults";
import { OPEN_END_MS } from "@/lib/time";
import { POINTS_VIZ } from "@/lib/viz";
import type { LayerRenderData } from "../builder/render-data";
import type { TimelineBarState } from "../builder/use-timeline";
import type { MapPresentationState } from "../builder/use-map-presentation";
import { installDomHost } from "../testing/dom-host";
import { answersHere } from "./load-reader";
import { ReaderStage } from "./MapReader";

/**
 * A map opened signed in, or on a template's page, whose reader moves its
 * timeline: the cards ask for the numbers of the window the map shows, a
 * selection made then leaves the window where it is, and nothing is saved.
 */

// The presentation needs WebGL: a stand-in keeps what it is handed.
const shown = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("../builder/MapPresentation", () => ({ MapPresentation: (props: unknown) => { shown.props = props; return null; } }));
vi.mock("next/navigation", () => ({ usePathname: () => "/maps/map-1", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light", toggle: () => {} }) }));
const props = () => shown.props as { stage: MapPresentationState; timeline: TimelineBarState; map: MapWithLayers };

const EXTENT: [number, number] = [Date.UTC(2024, 0, 1), Date.UTC(2024, 11, 31)];
const MARCH = Date.UTC(2024, 2, 1), JUNE = Date.UTC(2024, 5, 1);
const layer = {
  id: "trips", mapId: "map-1", name: "Trips", sql: "SELECT * FROM trips", style: defaultStyle("POINT"), visible: true, tooltip: null,
  popup: null, publishedFields: null, inLegend: true, viz: POINTS_VIZ, legendTitle: null, legendLabels: null, legendAttrs: null, ordinal: 0,
  filters: [{ field: "seen_at", kind: "timerange", min: "2024-02-01T00:00:00", max: null }],
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
} as Layer;
const map = {
  id: "map-1", name: "Trips", viewport: { lng: 13.4, lat: 52.5, zoom: 10 }, basemap: null, customBasemap: null, basemapLayers: null,
  note: null, legendCorner: null, legendOrder: null, timeline: { layerId: "trips", field: "seen_at", speed: 1 },
  widgets: [{ id: "kinds", type: "category", layerId: "trips", title: "Kinds", field: "kind", agg: "count", aggField: null, unit: null,
    note: null, format: null, visible: true }],
  widgetsPublished: false, publishToken: null, publishedAt: null, published: false, createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z", layers: [layer],
} as MapWithLayers;
const renders = { trips: { layerId: "trips", ok: true, mode: "inline", geojson: { type: "FeatureCollection", features: [] } } as unknown as LayerRenderData };

let calls: { url: string; method: string; body: unknown }[];
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  host = installDomHost();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(url.includes("/fields/")
      ? { kind: "time", min: "2024-01-01T00:00:00", max: "2024-12-31T00:00:00", bins: [1, 2] }
      : { widgets: [{ id: "kinds", type: "category", categories: [] }], layers: [] });
  });
  const page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const rest = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });
const step = async (work: () => unknown) => { await act(async () => { await work(); }); await rest(); };
const asked = () => calls.filter((c) => c.url === "/api/maps/map-1/widget-values").map((c) => c.body);
const range = (dims = props().stage.canvasDims.trips) => dims.find((d) => d.field === "seen_at")?.range;

describe.each([["a map", false], ["a template's page", true]])("the timeline of %s", (_name, besidePanel) => {
  beforeEach(() => step(() => root.render(
    <ReaderStage mapId="map-1" map={map} projectId={null} answers={answersHere(renders)} besidePanel={besidePanel} basemapUrl="https://tiles.test/style.json"
      basemapOverrideUrl={null} basemapOverrideAttribution={[]} basemaps={BASEMAPS} />)));

  it("is named by its layer and the words of its column, which it asks about by name", () => {
    expect(props().timeline.title).toBe("Trips · Seen at");
    expect(calls.map((c) => c.url)).toContain("/api/layers/trips/fields/seen_at");
  });

  it("asks for the stored window's numbers as ever while nobody moves it", () => {
    expect(asked()).toEqual([{ selections: [] }]);
    expect(range()).toEqual([Date.UTC(2024, 1, 1), OPEN_END_MS]);
  });

  it("asks once for the numbers of the window it is left at, which the map then holds", async () => {
    await step(() => props().timeline.onSettle([MARCH, JUNE]));
    expect(asked().slice(1)).toEqual([{ selections: [], timeline: { min: "2024-03-01T00:00:00.000", max: "2024-06-01T00:00:00.000" } }]);
    expect(range()).toEqual([MARCH, JUNE]);
    expect(props().timeline.window).toEqual([MARCH, JUNE]);
  });

  it("keeps the window when a category is chosen after it, and asks under both", async () => {
    await step(() => props().timeline.onSettle([MARCH, EXTENT[1]]));
    await step(() => props().stage.dash.toggleCategory("kinds", "a"));
    expect(range()).toEqual([MARCH, OPEN_END_MS]);
    expect(asked().at(-1)).toEqual({
      selections: [{ widgetId: "kinds", kind: "exclude", values: ["a"] }], timeline: { min: "2024-03-01T00:00:00.000", max: null },
    });
  });

  it("asks as at the opening once the window is back where it was, and saves nothing on the way", async () => {
    await step(() => props().timeline.onSettle([MARCH, JUNE]));
    await step(() => props().timeline.onSettle([Date.UTC(2024, 1, 1), EXTENT[1]]));
    expect(asked().at(-1)).toEqual({ selections: [] });
    expect(props().map).toBe(map);
    expect(calls.filter((c) => c.method !== "GET" && !c.url.endsWith("/widget-values"))).toEqual([]);
  });
});

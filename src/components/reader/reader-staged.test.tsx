import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bounds } from "@/lib/geo-bounds";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { defaultStyle } from "@/lib/style/defaults";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import { POINTS_VIZ } from "@/lib/viz";
import { SAID_AFTER_MS } from "../builder/use-first-drawing";
import type { MapPresentationState } from "../builder/use-map-presentation";
import type { CameraHandle } from "../map/camera-handle";
import { MapOpeningProvider } from "../map-opening";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { wire, type Wire } from "../workflow-canvas/fetch-wire";
import { MapReader } from "./MapReader";

/**
 * A map somebody may only look at, as it opens: it stands as soon as the map
 * itself is read, and each layer is on it once its own answer is there. What
 * is still coming is said, a layer that failed is that layer's state alone,
 * and the map is framed once, when the last one has come.
 */

// The presentation needs WebGL: a stand-in keeps what it is handed.
const shown = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("../builder/MapPresentation", () => ({
  MapPresentation: (props: { lead: React.ReactNode }) => { shown.props = props; return <div data-stage>{props.lead}</div>; },
}));
vi.mock("../map/map-code", () => ({ loadMapCode: async () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/maps/map-1", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light", toggle: () => {} }) }));
const props = () => shown.props as { stage: MapPresentationState; fitBounds: Bounds | null; map: MapWithLayers } | null;
const drawn = () => props()!.stage.stagedLayers.filter((l) => l.geojson).map((l) => l.id);

const layer = (id: string, name: string, visible = true) => ({
  id, mapId: "map-1", name, sql: `SELECT * FROM ${id}`, style: defaultStyle("POINT"), visible, tooltip: null,
  popup: null, publishedFields: null, inLegend: true, viz: POINTS_VIZ, legendTitle: null, legendLabels: null, legendAttrs: null, ordinal: 0,
  filters: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
}) as Layer;
const map = (layers: Layer[]) => ({
  id: "map-1", name: "Wells", viewport: { lng: 0, lat: 20, zoom: 1.3 }, basemap: null, customBasemap: null, basemapLayers: null,
  note: null, legendCorner: null, legendOrder: null, timeline: null, widgets: [], widgetsPublished: false, publishToken: null,
  publishedAt: null, published: false, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", layers,
}) as MapWithLayers;
const at = (layerId: string, lng: number, lat: number) => ({
  layerId, ok: true, mode: "inline", featureCount: 1, geometryType: "POINT",
  geojson: { type: "FeatureCollection", features: [[lng, lat], [lng + 1, lat + 1]].map((coordinates) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates } })) },
});

let w: Wire;
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement;
beforeEach(() => {
  shown.props = null;
  w = wire();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  host = installDomHost();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("fetch", w.fetch);
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); });
const render = (id: string) => w.pending("GET", `/api/layers/${id}/render`)[0];
async function open(layers: Layer[], framed = false, moved = () => false) {
  await act(async () => root.render(
    <MapOpeningProvider framed={framed}>
      <MapReader mapId="map-1" basemapUrl="https://tiles.test/style.json" basemapOverrideUrl={null} basemapOverrideAttribution={[]} basemaps={BASEMAPS} />
    </MapOpeningProvider>));
  await flush();
  w.pending("GET", "/api/maps/map-1")[0].ok(map(layers));
  await flush();
  await act(async () => props()?.stage.onCameraHandle({ moved } as unknown as CameraHandle));
}

describe("a map that opens to be looked at", () => {
  it("stands before any layer has answered, and shows each one as it comes", async () => {
    await open([layer("wells", "Wells"), layer("pumps", "Pumps")]);
    expect(props()!.map.name).toBe("Wells");
    expect(props()!.stage.legendLayers.map((l) => l.name).sort()).toEqual(["Pumps", "Wells"]);
    expect(drawn()).toEqual([]);
    render("pumps").ok(at("pumps", 20, 40));
    await flush();
    expect(drawn()).toEqual(["pumps"]);
    render("wells").ok(at("wells", 10, 50));
    await flush();
    expect(drawn()).toEqual(["wells", "pumps"]);
    expect(w.calls.map((c) => c.path).sort()).toEqual(["/api/layers/pumps/render", "/api/layers/wells/render", "/api/maps/map-1"]);
  });

  it("says that layers are loading until the last one that shows is there", async () => {
    await open([layer("wells", "Wells"), layer("pumps", "Pumps"), layer("drafts", "Drafts", false)]);
    expect(props()!.stage.layersLoading, "a layer that is there at once says nothing").toBe(false);
    await act(async () => { vi.advanceTimersByTime(SAID_AFTER_MS + 10); });
    expect(props()!.stage.layersLoading).toBe(true);
    render("pumps").ok(at("pumps", 20, 40));
    await flush();
    expect(props()!.stage.layersLoading).toBe(true);
    render("wells").ok(at("wells", 10, 50));
    await flush();
    await act(async () => { vi.advanceTimersByTime(SAID_AFTER_MS + 10); });
    expect(props()!.stage.layersLoading, "the one still out is hidden").toBe(false);
  });

  it("says of a layer that failed that it did, and of none that is still coming", async () => {
    await open([layer("wells", "Wells"), layer("pumps", "Pumps")]);
    expect(page.querySelectorAll("[data-reader-layer-failed]")).toHaveLength(0);
    render("wells").ok({ layerId: "wells", ok: false, error: { code: "sql_error", message: "Binder Error" } });
    await flush();
    expect(page.querySelectorAll("[data-reader-layer-failed]").map((n) => n.getAttribute("data-reader-layer-failed"))).toEqual(["wells"]);
    render("pumps").ok(at("pumps", 20, 40));
    await flush();
    expect(drawn()).toEqual(["pumps"]);
  });
});

describe("its frame, where the map has no view of its own", () => {
  it("is made once, around everything, as the last layer comes", async () => {
    await open([layer("wells", "Wells"), layer("pumps", "Pumps")], true);
    render("pumps").ok(at("pumps", 20, 40));
    await flush();
    expect(props()!.fitBounds, "one is still coming").toBeNull();
    render("wells").ok(at("wells", 10, 50));
    await flush();
    expect(props()!.fitBounds).toEqual([[10, 40], [21, 51]]);
  });

  it("waits for no layer that failed", async () => {
    await open([layer("wells", "Wells"), layer("pumps", "Pumps")], true);
    render("pumps").ok(at("pumps", 20, 40));
    render("wells").ok({ layerId: "wells", ok: false, error: { code: "sql_error", message: "Binder Error" } });
    await flush();
    expect(props()!.fitBounds).toEqual([[20, 40], [21, 41]]);
  });

  it("is not made once the reader has moved the map", async () => {
    await open([layer("wells", "Wells")], true, () => true);
    render("wells").ok(at("wells", 10, 50));
    await flush();
    expect(drawn()).toEqual(["wells"]);
    expect(props()!.fitBounds).toBeNull();
  });

  it("is not made on a map with a view of its own", async () => {
    await open([layer("wells", "Wells")]);
    render("wells").ok(at("wells", 10, 50));
    await flush();
    expect(props()!.fitBounds).toBeNull();
  });
});

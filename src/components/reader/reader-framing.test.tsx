import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { Bounds } from "@/lib/geo-bounds";
import { defaultStyle } from "@/lib/style/defaults";
import { POINTS_VIZ } from "@/lib/viz";
import type { LayerRenderData } from "../builder/render-data";
import type { MapPresentationState } from "../builder/use-map-presentation";
import type { CameraHandle } from "../map/camera-handle";
import { MapOpeningProvider } from "../map-opening";
import { installDomHost } from "../testing/dom-host";
import { answersHere } from "./load-reader";
import { ReaderStage } from "./MapReader";

/**
 * A map with no view of its own, opened by a reader while the tiles of its
 * layers are still being made: nothing says yet where its data lies. It is framed
 * once the tiles are there, unless the reader has moved it by then.
 */

// The presentation needs WebGL: a stand-in keeps what it is handed.
const shown = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("../builder/MapPresentation", () => ({ MapPresentation: (props: unknown) => { shown.props = props; return null; } }));
vi.mock("next/navigation", () => ({ usePathname: () => "/maps/map-1", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light", toggle: () => {} }) }));
const props = () => shown.props as { stage: MapPresentationState; fitBounds: Bounds | null };

const layer = {
  id: "wells", mapId: "map-1", name: "Wells", sql: "SELECT * FROM wells", style: defaultStyle("POINT"), visible: true, tooltip: null,
  popup: null, publishedFields: null, inLegend: true, viz: POINTS_VIZ, legendTitle: null, legendLabels: null, legendAttrs: null, ordinal: 0,
  filters: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
} as Layer;
const map = {
  id: "map-1", name: "Wells", viewport: { lng: 0, lat: 20, zoom: 1.3 }, basemap: null, customBasemap: null, basemapLayers: null,
  note: null, legendCorner: null, legendOrder: null, timeline: null, widgets: [], widgetsPublished: false, publishToken: null,
  publishedAt: null, published: false, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", layers: [layer],
} as MapWithLayers;
const answer = (tiles: object, layerId = "wells") => ({ layerId, ok: true, mode: "tiled", geojson: null, tiles }) as unknown as LayerRenderData;

let made: Set<string>;
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  made = new Set();
  host = installDomHost();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("fetch", async (url: string) => {
    const id = url.split("/")[3];
    return Response.json(answer(made.has(id) ? { state: "ready", url: "/t/{z}/{x}/{y}", bounds: id === "wells" ? [10, 50, 12, 51] : [20, 40, 22, 41] } : { state: "building" }, id));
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

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function open(framed: boolean, moved: boolean, ids = ["wells"]) {
  await act(async () => root.render(
    <MapOpeningProvider framed={framed}>
      <ReaderStage mapId="map-1" map={{ ...map, layers: ids.map((id) => ({ ...layer, id })) }} projectId={null} answers={answersHere(Object.fromEntries(ids.map((id) => [id, answer({ state: "building" }, id)])))} basemapUrl="https://tiles.test/style.json"
        basemapOverrideUrl={null} basemapOverrideAttribution={[]} basemaps={BASEMAPS} />
    </MapOpeningProvider>));
  await act(async () => props().stage.onCameraHandle({ moved: () => moved } as unknown as CameraHandle));
  await wait(3000);
  expect(props().fitBounds, "nothing says yet where the data lies").toBeNull();
  made.add("wells");
  await wait(9000);
}

it("frames the map once its tiles are there", async () => {
  await open(true, false);
  expect(props().fitBounds).toEqual([[10, 50], [12, 51]]);
});

it("waits for the last of several layers, and frames the map to all of them", async () => {
  await open(true, false, ["wells", "pumps"]);
  expect(props().fitBounds, "one is still being made").toBeNull();
  made.add("pumps");
  await wait(9000);
  expect(props().fitBounds).toEqual([[10, 40], [22, 51]]);
});

it("leaves it where the reader has moved it meanwhile", async () => {
  await open(true, true);
  expect(props().fitBounds).toBeNull();
});

it("leaves a map with a view of its own at it", async () => {
  await open(false, false);
  expect(props().fitBounds).toBeNull();
});

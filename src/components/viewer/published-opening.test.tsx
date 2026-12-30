import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import { fitCamera, fitView, paddingAround } from "@/lib/fit-camera";
import type { Bounds } from "@/lib/geo-bounds";
import type { PublishedView as ViewData } from "@/lib/publish/publish-service";
import { defaultStyle } from "@/lib/style/defaults";
import type { CameraHandle, CameraViewport } from "../map/camera-handle";
import { HostElement, installDomHost } from "../testing/dom-host";
import { wire } from "../workflow-canvas/fetch-wire";
import { PublishedView } from "./PublishedView";
import { linkAddresses } from "./view-addresses";

/**
 * Where a published page opens. The author's view stands: nothing moves the
 * map to its data, neither as it opens nor when the page reads itself again
 * while tiles prepare. A map with no view of its own is framed to its data.
 * On a small page the author's zoom would show far too little, so what the
 * author's view held is fitted clear of the name and the card.
 */

// The canvas needs WebGL: a stand-in keeps what it is told, and holds a camera a reader can move.
type Told = { initialViewport: CameraViewport; fitBounds: Bounds | null; onZoomHandle: (handle: CameraHandle | null) => void };
const map = vi.hoisted(() => ({ told: null as unknown, at: null as unknown, shown: [] as unknown[] }));
vi.mock("next/dynamic", () => ({ default: () => function Canvas(props: Told) {
  map.told = props;
  useEffect(() => {
    map.at = props.initialViewport;
    props.onZoomHandle({
      currentViewport: () => map.at, showView: (view: CameraViewport) => { map.at = view; map.shown.push(view); }, liveRanges: () => ({}),
    } as unknown as CameraHandle);
    return () => props.onZoomHandle(null);
    // Mounted once, as the canvas is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
} }));
const told = () => map.told as Told;
const at = () => map.at as CameraViewport;

const SAVED: CameraViewport = { lng: 139.7, lat: 35.7, zoom: 9.5, pitch: 30, bearing: -20 };
const POINTS: Bounds = [[100, -10], [120, 10]];
const view = (tiles: "building" | "ready" = "ready"): ViewData => ({
  name: "Quakes", viewport: SAVED, theme: "dark",
  basemapUrl: BASEMAPS[0].url, basemapForTheme: null, basemapKey: BASEMAPS[0].key, customBasemap: null, basemapPinned: false,
  basemapKind: "vector", basemapAttribution: BUILT_IN_ATTRIBUTION, basemapLayers: null, note: null, legendCorner: null,
  legendOrder: null, timeline: null, widgets: [],
  layers: [
    { id: "L", render: { layerId: "L", ok: true, mode: "inline", geometryType: "POINT",
      geojson: { type: "FeatureCollection", features: POINTS.map((coordinates) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates } })) } } },
    { id: "T", render: { layerId: "T", ok: true, mode: "tiled", geometryType: "POINT",
      tiles: tiles === "ready" ? { state: tiles, url: "/api/published/tok/tiles/T/{z}/{x}/{y}", bounds: [100, -10, 120, 10] } : { state: tiles } } },
  ].map((layer) => ({ name: layer.id, style: defaultStyle("POINT"), visible: true, tooltip: null, popup: null, inLegend: false,
    viz: { type: "points" }, legendTitle: null, legendLabels: null, legendAttrs: null, liveFilters: [], ...layer })),
  viewerControls: { tilt: true, fit: true, coords: true, theme: true, basemap: true },
} as unknown as ViewData);

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  for (const name of ["getBoundingClientRect", "offsetHeight", "clientWidth", "clientHeight"]) Reflect.deleteProperty(HostElement.prototype, name);
  Object.assign(map, { told: null, at: null, shown: [] });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const drain = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
};

type Size = { width: number; height: number };
const WIDE: Size = { width: 1440, height: 900 };
const UPRIGHT: Size = { width: 390, height: 844 };
const SIDE: Size = { width: 844, height: 390 };

async function open({ framed, size = WIDE, embedded = false, first = view() }: { framed?: boolean; size?: Size; embedded?: boolean; first?: ViewData }) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const host = installDomHost();
  // Every part ends 56 pixels down the page, which itself is as large as the screen.
  const measure = (now: Size) => Object.assign(HostElement.prototype, {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 56, width: now.width, height: now.height }), offsetHeight: 20,
    clientWidth: now.width, clientHeight: now.height,
  });
  measure(size);
  Object.assign(host.window, { setInterval, clearInterval, setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("HTMLElement", HostElement);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const page = host.document.createElement("div");
  page.setAttribute("data-published-view", ""); page.setAttribute("data-view-theme", "dark");
  host.document.body.appendChild(page);
  const root = createRoot(page as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const step = (work: () => void) => act(async () => { work(); await drain(); });
  const answer = (body: ViewData) => step(() => w.calls.filter((c) => c.path === "/api/published/tok").at(-1)!.ok(body));
  await step(() => root.render(<PublishedView addresses={linkAddresses("tok")} basemapUrl={BASEMAPS[0].url} basemaps={BASEMAPS} framed={framed} embedded={embedded} />));
  await answer(first);
  return {
    answer,
    wait: (ms: number) => step(() => { vi.advanceTimersByTime(ms); }),
    turn: (to: Size) => step(() => { measure(to); host.window.dispatchEvent({ type: "resize" }); }),
    fit: () => step(() => page.querySelectorAll("[aria-label]").find((el) => el.getAttribute("aria-label") === "Fit to data")!.click()),
  };
}

/** What covers an upright phone and one on its side here: the name's 56
 * pixels, and the credit's 20 at 10 from the foot. This map has no card. */
const COVERED = { top: 56, right: 0, bottom: 30, left: 0 };
const held = (size: Size) => fitView(SAVED, size, paddingAround(COVERED, size), SAVED)!;

describe("a published map its author framed", () => {
  it.each([false, true])("opens at the author's view and stays there (in an embed: %s)", async (embedded) => {
    await open({ embedded });
    expect(told().initialViewport).toEqual(SAVED);
    expect(told().fitBounds).toBeNull();
    expect(at()).toEqual(SAVED);
  });

  it("is not moved by a read of the page while its tiles prepare", async () => {
    const page = await open({ first: view("building") });
    await page.wait(5000);
    await page.answer(view());
    expect(told().fitBounds).toBeNull();
    expect(map.shown).toEqual([]);
  });

  it("is framed to its data when the reader asks for that", async () => {
    const page = await open({});
    await page.fit();
    expect(told().fitBounds).toEqual(POINTS);
  });

  it("shows a phone what the author's view held, clear of the parts over the map", async () => {
    await open({ size: UPRIGHT });
    expect(told().fitBounds).toBeNull();
    expect(at()).toEqual(held(UPRIGHT));
    expect(at().zoom).toBeLessThan(SAVED.zoom - 1.5);
    expect([at().pitch, at().bearing]).toEqual([SAVED.pitch, SAVED.bearing]);
  });

  it("shows an embed the same way in a column of 700, where the plain link keeps the author's view", async () => {
    const column: Size = { width: 700, height: 480 };
    await open({ size: column, embedded: true });
    expect(at()).toEqual(held(column));
    expect(at().zoom).toBeLessThan(SAVED.zoom - 0.5);
    expect(told().fitBounds).toBeNull();
  });

  it.each([["the plain link in it", { size: { width: 700, height: 480 } }], ["an embed 900 wide", { size: { width: 900, height: 480 }, embedded: true }]])("opens %s at the author's view", async (_, page) => {
    await open(page);
    expect(at()).toEqual(SAVED);
    expect(map.shown).toEqual([]);
  });

  it("shows it anew on a phone that is turned, and leaves a map the reader has moved", async () => {
    const page = await open({ size: UPRIGHT });
    await page.turn(SIDE);
    expect(at()).toEqual(held(SIDE));
    const moved = map.at = { ...at(), lng: at().lng + 3 };
    await page.turn(UPRIGHT);
    expect(at()).toEqual(moved);
    expect(told().fitBounds).toBeNull();
  });

  it("fits a turned phone to the data once the reader has asked for the data", async () => {
    const page = await open({ size: UPRIGHT });
    await page.fit();
    const first = told().fitBounds!;
    map.at = fitCamera(first, UPRIGHT, paddingAround(COVERED, UPRIGHT), at());
    await page.turn(SIDE);
    expect(told().fitBounds).toEqual(first);
    expect(told().fitBounds).not.toBe(first);
  });
});

describe("a published map nobody has framed", () => {
  it.each([WIDE, UPRIGHT])("opens framed to its data (%o)", async (size) => {
    await open({ framed: true, size });
    expect(told().fitBounds).toEqual(POINTS);
    expect(map.shown).toEqual([]);
  });

  it("is framed once, not again by a read of the page", async () => {
    const page = await open({ framed: true, first: view("building") });
    const first = told().fitBounds;
    expect(first).toEqual(POINTS);
    await page.wait(5000);
    await page.answer(view());
    expect(told().fitBounds).toBe(first);
  });
});

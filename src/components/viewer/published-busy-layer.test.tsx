import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import type { PublishedView as ViewData } from "@/lib/publish/publish-service";
import type { LayerRenderData } from "@/lib/layer-render";
import { defaultStyle } from "@/lib/style/defaults";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import { HostElement, installDomHost } from "../testing/dom-host";
import { wire } from "../workflow-canvas/fetch-wire";
import { PublishedView } from "./PublishedView";
import { linkAddresses } from "./view-addresses";

/**
 * A published map whose layer was refused for want of memory. The server may
 * have had too much to do in that moment, so the page reads the map again by
 * itself, three times and later each time. A layer that is too large for the
 * instance is refused each time, and then the page leaves it to its reader.
 */

// The canvas needs WebGL: a stand-in draws nothing.
vi.mock("next/dynamic", () => ({ default: () => function Canvas() { return null; } }));

const drawn: LayerRenderData = { layerId: "L", ok: true, mode: "inline", geometryType: "POINT", geojson: { type: "FeatureCollection", features: [] } };
const refused = (code: string): LayerRenderData => ({ layerId: "L", ok: false, error: { code, message: "No." } });
const viewWith = (render: LayerRenderData): ViewData => ({
  name: "Harbour", viewport: { lng: 0, lat: 40, zoom: 1.3, pitch: 0, bearing: 0 }, theme: "dark",
  basemapUrl: BASEMAPS[0].url, basemapForTheme: null, basemapKey: BASEMAPS[0].key, customBasemap: null, basemapPinned: false,
  basemapKind: "vector", basemapAttribution: BUILT_IN_ATTRIBUTION, basemapLayers: null, note: null, legendCorner: null,
  legendOrder: null, timeline: null, widgets: [],
  layers: [{
    id: "L", name: "Ports", style: defaultStyle("POINT"), visible: true, tooltip: null, popup: null, inLegend: false,
    viz: { type: "points" }, legendTitle: null, legendLabels: null, legendAttrs: null, render, liveFilters: [],
  }],
  viewerControls: { tilt: true, fit: true, coords: true, theme: true, basemap: true },
} as unknown as ViewData);

const cleanups: (() => void)[] = [];
beforeEach(() => { vi.spyOn(Math, "random").mockReturnValue(0); });
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});
const drain = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };

async function open(first: LayerRenderData) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const host = installDomHost();
  Object.assign(host.window, { setInterval, clearInterval, setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("HTMLElement", HostElement);
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const page = host.document.createElement("div");
  page.setAttribute("data-published-view", ""); page.setAttribute("data-view-theme", "dark");
  host.document.body.appendChild(page);
  const root = createRoot(page as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const step = (work: () => void) => act(async () => { work(); await drain(); });
  const reads = () => w.calls.filter((c) => c.method === "GET" && c.path === "/api/published/tok");
  await step(() => root.render(<PublishedView addresses={linkAddresses("tok")} basemapUrl={BASEMAPS[0].url} basemaps={BASEMAPS} />));
  const answer = (render: LayerRenderData) => step(() => reads().at(-1)!.ok(viewWith(render)));
  await answer(first);
  return {
    answer, reads: () => reads().length,
    wait: (ms: number) => step(() => { vi.advanceTimersByTime(ms); }),
    fail: () => step(() => reads().at(-1)!.refuse(500, "internal", "The server failed.")),
    missing: () => page.textContent?.includes("“Ports” unavailable") ?? false,
  };
}
const BUSY = "query_memory_exceeded";

describe("a published map with a layer refused for want of memory", () => {
  it("is read again by itself, and drawn whole once the server has the memory", async () => {
    const page = await open(refused(BUSY));
    expect(page.missing()).toBe(true);
    await page.wait(3999);
    expect(page.reads()).toBe(1);
    await page.wait(1);
    expect(page.reads()).toBe(2);
    await page.answer(drawn);
    expect(page.missing()).toBe(false);
    await page.wait(120_000);
    expect(page.reads()).toBe(2);
  });

  it("is not read for ever where the layer stays refused, a failed read among them", async () => {
    const page = await open(refused(BUSY));
    await page.wait(4000);
    await page.fail();
    expect(page.missing()).toBe(true);
    await page.wait(8000);
    await page.answer(refused(BUSY));
    await page.wait(16_000);
    await page.answer(refused(BUSY));
    expect(page.reads()).toBe(4);
    await page.wait(600_000);
    expect(page.reads()).toBe(4);
    expect(page.missing()).toBe(true);
  });

  it("is left alone where the refusal is another", async () => {
    const page = await open(refused("sql_error"));
    await page.wait(600_000);
    expect(page.reads()).toBe(1);
  });
});

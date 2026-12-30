import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import type { LiveDim } from "@/lib/live-filters";
import type { PublishedView as ViewData } from "@/lib/publish/publish-service";
import { defaultStyle } from "@/lib/style/defaults";
import { OPEN_END_MS } from "@/lib/time";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import { wire } from "../workflow-canvas/fetch-wire";
import { PublishedView } from "./PublishedView";
import { linkAddresses } from "./view-addresses";

/**
 * A published page whose reader moves the docked timeline: the cards ask for
 * the numbers of the window the map shows, once it has come to rest, and a
 * page nobody touched reads the ones the map opens with, which the browser may
 * keep. The timeline runs over a hundred days, so one press of an arrow key
 * moves an end by a day.
 */

// The canvas needs WebGL: a stand-in keeps what it is told to draw.
const drawn = vi.hoisted(() => ({ filters: {} as Record<string, LiveDim[]> }));
vi.mock("next/dynamic", () => ({ default: () => function Canvas({ liveFilters }: { liveFilters: Record<string, LiveDim[]> }) {
  drawn.filters = liveFilters;
  return null;
} }));

const DAY = 86_400_000;
const START = Date.UTC(2024, 0, 1);
const seen = { min: null as string | null, max: null as string | null };
const view = (stored: typeof seen): ViewData => ({
  name: "Harbour", viewport: { lng: 0, lat: 40, zoom: 1.3, pitch: 0, bearing: 0 }, theme: "dark",
  basemapUrl: BASEMAPS[0].url, basemapForTheme: null, basemapKey: BASEMAPS[0].key, customBasemap: null, basemapPinned: false,
  basemapKind: "vector", basemapAttribution: BUILT_IN_ATTRIBUTION, basemapLayers: null, note: null, legendCorner: null,
  legendOrder: null,
  timeline: { layerId: "L", field: "seenAt", speed: 1, window: stored,
    extent: { min: "2024-01-01 00:00:00", max: "2024-04-10 00:00:00" }, bins: [1, 2, 3] },
  widgets: [{ id: "count", type: "formula", layerId: "L", title: "Ships", field: null, agg: "count", aggField: null,
    unit: null, note: null, format: null, visible: true }],
  layers: [{
    id: "L", name: "Ports", style: defaultStyle("POINT"), visible: true, tooltip: null, popup: null, inLegend: false,
    viz: { type: "points" }, legendTitle: null, legendLabels: null, legendAttrs: null,
    render: { layerId: "L", ok: true, mode: "inline", geometryType: "POINT", geojson: { type: "FeatureCollection", features: [] } },
    liveFilters: [],
  }],
  viewerControls: { tilt: true, fit: true, coords: true, theme: true, basemap: true },
} as unknown as ViewData);
const count = (value: number) => ({ widgets: [{ id: "count", type: "formula", value, baseline: value }], layers: [] });

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const drain = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
};

async function open(stored = seen) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const host = installDomHost();
  Object.assign(host.window, { setInterval, clearInterval, setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("HTMLElement", HostElement);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  let frame: ((now: number) => void) | null = null;
  vi.stubGlobal("requestAnimationFrame", (tick: (now: number) => void) => { frame = tick; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => { frame = null; });
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const page = host.document.createElement("div");
  page.setAttribute("data-published-view", ""); page.setAttribute("data-view-theme", "dark");
  host.document.body.appendChild(page);
  const root = createRoot(page as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const step = (work: () => void) => act(async () => { work(); await drain(); });
  await step(() => root.render(<PublishedView addresses={linkAddresses("tok")} basemapUrl={BASEMAPS[0].url} basemaps={BASEMAPS} />));
  await step(() => w.calls[0].ok(view(stored)));
  const labelled = (label: string) => page.querySelectorAll("[aria-label]").find((el) => el.getAttribute("aria-label") === label)!;
  const asked = () => w.calls.filter((c) => c.path === "/api/published/tok/widget-values");
  await step(() => { vi.advanceTimersByTime(200); });
  return {
    asked,
    answer: (at: number, value: number) => step(() => asked()[at].ok(count(value))),
    refuse: (at: number, status: number) => step(() => asked()[at].refuse(status, "rate_limited", "Later.")),
    press: (key: string, end = "Window start") =>
      step(() => { labelled(end).dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key })); }),
    click: (label: string) => step(() => labelled(label).click()),
    play: async (frames: number) => { for (let i = 0; i < frames; i++) await step(() => { vi.advanceTimersByTime(100); frame?.(performance.now()); }); },
    wait: (ms: number) => step(() => { vi.advanceTimersByTime(ms); }),
    text: () => page.textContent ?? "",
  };
}

describe("a published card and the reader's window", () => {
  it.each([seen, { min: "2024-02-01", max: "2024-03-01T12:00:00" }])("reads the opening numbers while nobody moves the timeline (%o)", async (stored) => {
    const page = await open(stored);
    expect(page.asked().map((c) => [c.method, c.body])).toEqual([["GET", null]]);
  });

  it("has the words of the timeline's column over the strip", async () => {
    expect((await open()).text()).toContain("Seen at");
  });

  it("asks once for a burst of moves, for the window the map then shows", async () => {
    const page = await open();
    await page.answer(0, 100);
    for (let i = 0; i < 3; i++) await page.press("ArrowRight");
    await page.wait(599);
    expect(page.asked()).toHaveLength(1);
    await page.wait(1);
    await page.wait(200);
    expect(page.asked().slice(1).map((c) => [c.method, c.body])).toEqual([
      ["POST", { selections: [], timeline: { min: "2024-01-04T00:00:00.000", max: null } }],
    ]);
    expect(drawn.filters.L).toEqual([{ field: "seenAt", kind: "timerange", range: [START + 3 * DAY, OPEN_END_MS] }]);
    await page.answer(1, 97);
    expect(page.text()).toContain("97");
  });

  it("asks nothing while it plays, and once when it is paused", async () => {
    const page = await open();
    await page.click("Play");
    await page.play(30);
    expect(page.asked()).toHaveLength(1);
    await page.click("Pause");
    await page.wait(200);
    expect(page.asked()).toHaveLength(2);
    const { timeline } = page.asked()[1].body as { timeline: { min: string; max: string } };
    const [min, max] = drawn.filters.L[0].range;
    expect([timeline.min, timeline.max]).toEqual([min, max].map((ms) => new Date(ms).toISOString().slice(0, 23)));
    expect(min).toBeGreaterThan(START);
    expect(Math.round((max - min) / DAY)).toBe(5);
  });

  it("keeps the newer numbers when an older answer comes late", async () => {
    const page = await open();
    await page.answer(0, 100);
    await page.press("ArrowRight");
    await page.wait(600); await page.wait(200);
    await page.press("ArrowRight");
    await page.wait(600); await page.wait(200);
    expect(page.asked()).toHaveLength(3);
    await page.answer(2, 42);
    await page.answer(1, 77);
    expect(page.text()).toContain("42");
    expect(page.text()).not.toContain("77");
  });

  it("asks no more for the opening numbers once the reader has chosen others", async () => {
    const page = await open();
    await page.refuse(0, 429);
    await page.press("ArrowRight");
    await page.wait(600); await page.wait(200);
    await page.answer(1, 97);
    // The first read would have come back several times by now.
    for (let i = 0; i < 6; i++) await page.wait(10_000);
    expect(page.asked().map((c) => c.method)).toEqual(["GET", "POST"]);
    expect(page.text()).toContain("97");
  });

  it("asks as at the opening again once the window is back where it was", async () => {
    const page = await open();
    await page.press("ArrowRight");
    await page.wait(600); await page.wait(200);
    await page.press("ArrowLeft");
    await page.wait(600); await page.wait(200);
    expect(page.asked().map((c) => c.method)).toEqual(["GET", "POST", "GET"]);
  });
});

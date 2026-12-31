import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import type { LayerRenderData } from "@/lib/layer-render";
import { defaultStyle } from "@/lib/style/defaults";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import { HostElement, installDomHost } from "../testing/dom-host";
import { wire } from "../workflow-canvas/fetch-wire";
import { PublishedView, type ViewData } from "./PublishedView";
import { linkAddresses, previewAddresses } from "./view-addresses";
import layout from "./PublishedView.module.css";
import small from "./small/SmallLayout.module.css";

/**
 * What a preview adds to the page: a card beside the map's name, and before
 * there is a map or where there is none. A published page has nothing there,
 * and is made of the same elements as before there was a preview.
 */
const canvas = vi.hoisted(() => ({ fitBounds: null as unknown }));
vi.mock("next/dynamic", () => ({ default: () => function Canvas(props: { fitBounds: unknown }) { canvas.fitBounds = props.fitBounds; return null; } }));

const VIEWPORT = { lng: 0, lat: 40, zoom: 1.3, pitch: 0, bearing: 0 };
const refused: LayerRenderData = { layerId: "", ok: false, error: { code: "sql_error", message: "No." } };
const drawn: LayerRenderData = { layerId: "", ok: true, mode: "inline", geometryType: "POINT", geojson: { type: "FeatureCollection",
  features: [[1, 2], [3, 4]].map((coordinates) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates } })) } };
const view = (unavailableLayers?: string[]) => ({
  name: "Harbour", viewport: VIEWPORT, theme: "dark",
  basemapUrl: BASEMAPS[0].url, basemapForTheme: null, basemapKey: BASEMAPS[0].key, customBasemap: null, basemapPinned: false,
  basemapKind: "vector", basemapAttribution: BUILT_IN_ATTRIBUTION, basemapLayers: null, note: null, legendCorner: null,
  legendOrder: null, timeline: null, widgets: [],
  layers: [["P", "Ports", refused], ["B", "Berths", refused], ["Q", "Quays", drawn]].map(([id, name, render]) => ({
    id, name, style: defaultStyle("POINT"), visible: true, tooltip: null, popup: null, inLegend: false,
    viz: { type: "points" }, legendTitle: null, legendLabels: null, legendAttrs: null, render, liveFilters: [],
  })),
  viewerControls: { tilt: true, fit: true, coords: true, basemap: true },
  ...(unavailableLayers && { unavailableLayers }),
} as unknown as ViewData);

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  for (const name of ["getBoundingClientRect", "offsetHeight", "clientWidth", "clientHeight"]) Reflect.deleteProperty(HostElement.prototype, name);
  vi.unstubAllGlobals();
});
const drain = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };

async function open(props: Partial<ComponentProps<typeof PublishedView>> = {}, size = { width: 1440, height: 900 }) {
  const host = installDomHost();
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 56, ...size }), offsetHeight: 20, clientWidth: size.width, clientHeight: size.height });
  Object.assign(host.window, { setInterval, clearInterval, setTimeout, clearTimeout, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("HTMLElement", HostElement);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const page = host.document.createElement("div");
  host.document.body.appendChild(page);
  const root = createRoot(page as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const step = (work: () => void) => act(async () => { work(); await drain(); });
  await step(() => root.render(<PublishedView addresses={linkAddresses("tok")} basemapUrl={BASEMAPS[0].url} basemaps={BASEMAPS} {...props} />));
  return { page, calls: w.calls, answer: (body: ViewData) => step(() => w.calls.at(-1)!.ok(body)), refuse: (status: number) => step(() => w.calls.at(-1)!.refuse(status, "x", "No.")) };
}
const card = (seen: ViewData | null) => <p data-card>{seen ? `sees ${seen.name}` : "sees nothing yet"}</p>;
const said = (page: HostElement) => page.querySelector("[data-card]")?.textContent;
const failed = (page: HostElement) => page.querySelectorAll("[data-layer-failed]").flatMap((el) => el.getAttribute("data-layer-failed")!.split(" "));

describe("the card of a preview", () => {
  it("stands beside the name on a wide page, and is told of the map", async () => {
    const { page, answer } = await open({ card });
    expect(said(page)).toBe("sees nothing yet");
    await answer(view());
    const row = page.querySelector(`.${layout.titleRow}`)!;
    expect(row.childNodes.map((el) => (el as HostElement).localName)).toEqual(["header", "p"]);
    expect(said(page)).toBe("sees Harbour");
  });

  it("stands under the name on a phone, over the map's buttons", async () => {
    const { page, answer } = await open({ card }, { width: 390, height: 844 });
    await answer(view());
    const top = page.querySelector(`.${small.top}`)!;
    expect((top.firstChild as HostElement).childNodes.map((el) => (el as HostElement).localName)).toEqual(["header", "p"]);
    expect((top.lastChild as HostElement).className).toBe(small.under);
  });

  it("stays where the map is not found, with what the preview says there, and where it cannot be read", async () => {
    const missing = await open({ card, gone: <p>Nothing here</p> });
    await missing.refuse(404);
    expect(missing.page.textContent).toBe("Nothing here" + "sees nothing yet");
    cleanups.splice(0).forEach((cleanup) => cleanup());
    const broken = await open({ card });
    await broken.refuse(500);
    expect(broken.page.textContent).toBe("This map didn’t load" + "Something went wrong on the server. Try again in a moment." + "Try again" + "sees nothing yet");
  });
});

describe("a published page", () => {
  it("has the name alone at its corner, and no part of a preview", async () => {
    const { page, answer } = await open();
    await answer(view());
    const name = page.querySelector(`.${layout.titleBar}`)!;
    expect((name.parentNode as HostElement).className).toBe(`${layout.corner} ${layout.cornerTopLeft}`);
    expect(page.querySelector(`.${layout.titleRow}`)).toBeNull();
  });

  it("names every layer it cannot draw, and a preview those its card does not", async () => {
    const published = await open();
    await published.answer(view());
    expect(failed(published.page)).toEqual(["P", "B"]);
    cleanups.splice(0).forEach((cleanup) => cleanup());
    const preview = await open({ card });
    await preview.answer(view(["P"]));
    expect(failed(preview.page)).toEqual(["B"]);
  });
});

it("asks a preview's own addresses and no published one, and opens it by the rule for the view that came", async () => {
  const { calls, answer } = await open({ card, addresses: previewAddresses("m1", "light", view().viewerControls), framed: (at) => at.zoom === VIEWPORT.zoom });
  expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", previewAddresses("m1", "light", view().viewerControls).view]]);
  expect(calls[0].path).toMatch(/^\/api\/maps\/m1\/preview\?theme=light&/);
  await answer(view());
  expect(canvas.fitBounds).toEqual([[1, 2], [3, 4]]);
  // Once the map is there the page asks for nothing else: it has no cards.
  expect(calls).toHaveLength(1);
});

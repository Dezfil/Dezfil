import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import type { PublishedView as ViewData } from "@/lib/publish/publish-service";
import { HostElement, installDomHost } from "../testing/dom-host";
import { wire } from "../workflow-canvas/fetch-wire";
import { PublishedView } from "./PublishedView";
import { linkAddresses } from "./view-addresses";

/**
 * A reader has no account and no side menu, so the credit is where a
 * published map leads to whoever runs the instance: on the wide page, on a
 * phone and in an embed, and nowhere while the instance names no page.
 */

vi.mock("next/dynamic", () => ({ default: () => () => null }));

const PAGE = "https://maps.example/imprint";
const VIEW = {
  name: "Harbour", viewport: { lng: 0, lat: 40, zoom: 1.3, pitch: 0, bearing: 0 }, theme: "dark",
  basemapUrl: BASEMAPS[0].url, basemapForTheme: null, basemapKey: BASEMAPS[0].key, customBasemap: null, basemapPinned: false,
  basemapKind: "vector", basemapAttribution: BUILT_IN_ATTRIBUTION,
  basemapLayers: null, note: null, legendCorner: null, legendOrder: null, timeline: null, layers: [], widgets: [],
  viewerControls: { tilt: true, fit: true, coords: true, theme: true, basemap: true },
} as unknown as ViewData;

// The host has no layout of its own: every part is as large as this.
const box = { left: 0, top: 0, right: 200, bottom: 56, width: 200, height: 56 };
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => box, offsetHeight: 20 });
});
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup());
  vi.unstubAllGlobals();
  for (const name of ["getBoundingClientRect", "offsetHeight"]) Reflect.deleteProperty(HostElement.prototype, name);
});

/** The served page once its map has arrived, on a window of one kind. */
async function open(props: { operatorPage?: string | null; embedded?: boolean }, small: boolean) {
  const host = installDomHost();
  Object.assign(host.window, { setInterval, clearInterval, setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  Object.assign(host.document.documentElement, small ? { clientWidth: 390, clientHeight: 844 } : { clientWidth: 1440, clientHeight: 900 });
  vi.stubGlobal("HTMLElement", HostElement);
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const page = host.document.createElement("div");
  page.setAttribute("data-published-view", "");
  host.document.body.appendChild(page);
  const root = createRoot(page as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const flush = (work: () => void) => act(async () => { work(); await w.settle(); });
  await flush(() => root.render(<PublishedView addresses={linkAddresses("tok")} basemapUrl={BASEMAPS[0].url} basemaps={BASEMAPS} {...props} />));
  await flush(() => w.pending("GET", "/api/published/tok")[0].ok(VIEW));
  const [credit] = host.document.querySelectorAll("footer");
  return { small: host.document.querySelectorAll("[data-viewer-small]").length > 0, credit, links: credit.querySelectorAll("a") };
}

describe("the way from a published map to whoever runs the instance", () => {
  for (const small of [false, true]) for (const embedded of [false, true]) {
    const where = `${small ? "phone" : "wide page"}${embedded ? ", embedded" : ""}`;
    it(`stands in the credit, after the map's makers (${where})`, async () => {
      const served = await open({ operatorPage: PAGE, embedded }, small);
      expect(served.small).toBe(small);
      const link = served.links.at(-1)!;
      expect([link.textContent, link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")])
        .toEqual(["Contact and privacy", PAGE, "_blank", "noreferrer"]);
      expect(served.credit.textContent).toMatch(/made with DezfilContact and privacy$/);
    });
    it(`is not there while the instance names no page (${where})`, async () => {
      const served = await open({ embedded }, small);
      expect(served.credit.textContent).toMatch(/made with Dezfil$/);
    });
  }
});

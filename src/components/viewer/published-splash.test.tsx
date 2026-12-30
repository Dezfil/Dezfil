import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostElement, installDomHost } from "../testing/dom-host";
import { wire } from "../workflow-canvas/fetch-wire";
import { BANDS, MARK_D } from "../logo-mark-geometry";
import { PublishedView, type ViewData } from "./PublishedView";
import { linkAddresses, previewAddresses, type ViewAddresses } from "./view-addresses";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import { defaultStyle } from "@/lib/style/defaults";
import { BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * The published reader before it has a map: while the view loads, the
 * icon shimmers beside "Loading map…" with no spin of its own; an address
 * that resolves to nothing shows the still icon above "Map not found". A map
 * that did not load says why, and is read again when the reader asks.
 */

vi.mock("next/dynamic", () => ({ default: () => function Canvas() { return null; } }));

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
});

const drain = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
};

async function open(addresses: ViewAddresses = linkAddresses("tok")) {
  const host = installDomHost();
  Object.assign(host.window, {
    setInterval, clearInterval, setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  vi.stubGlobal("HTMLElement", HostElement);
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const page = host.document.createElement("div");
  host.document.body.appendChild(page);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const root = createRoot(page as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  await act(async () => { root.render(<PublishedView addresses={addresses} basemapUrl={BASEMAPS[0].url} basemaps={BASEMAPS} />); await drain(); });
  const step = (work: () => void) => act(async () => { work(); await drain(); });
  return {
    page, step, focused: () => host.document.activeElement,
    read: () => w.calls.at(-1)!, reads: () => w.calls.length,
    button: () => page.querySelectorAll("button").find((el) => el.textContent === "Try again") ?? null,
    said: () => page.querySelector('[role="alert"]')?.textContent ?? null,
  };
}
const view = {
  name: "Harbour", viewport: { lng: 0, lat: 40, zoom: 1.3, pitch: 0, bearing: 0 }, theme: "dark",
  basemapUrl: BASEMAPS[0].url, basemapForTheme: null, basemapKey: BASEMAPS[0].key, customBasemap: null, basemapPinned: false,
  basemapKind: "vector", basemapAttribution: BUILT_IN_ATTRIBUTION, basemapLayers: null, note: null, legendCorner: null, legendOrder: null, timeline: null, widgets: [],
  layers: [{
    id: "L", name: "Ports", style: defaultStyle("POINT"), visible: true, tooltip: null, popup: null, inLegend: false, viz: { type: "points" },
    legendTitle: null, legendLabels: null, legendAttrs: null, liveFilters: [], render: { layerId: "L", ok: false, error: { code: "query_timeout", message: "No." } },
  }],
  viewerControls: { tilt: true, fit: true, coords: true, theme: true, basemap: true },
} as unknown as ViewData;

describe("the published reader's splash", () => {
  it("shimmers the icon beside the loading line, unwrapped", async () => {
    const { page } = await open();
    expect(page.textContent).toContain("Loading map…");
    const mark = page.querySelector("svg") as HostElement;
    expect(mark.getAttribute("aria-label")).toBe("Loading");
    expect(mark.querySelectorAll("path").map((p) => p.getAttribute("d"))).toEqual([...BANDS]);
    // The icon sits straight in the splash: nothing turns it.
    expect((mark.parentElement as HostElement).className).toMatch(/splash/);
  });

  it("shows the still icon on an address that resolves to nothing", async () => {
    const { page, read, step } = await open();
    await step(() => read().refuse(404, "not_found", "Not found."));
    expect(page.querySelector("h1")?.textContent).toBe("Map not found");
    const mark = page.querySelector("svg") as HostElement;
    expect(mark.getAttribute("aria-label")).toBe("Dezfil");
    expect(mark.querySelectorAll("path").map((p) => p.getAttribute("d"))).toEqual([MARK_D]);
  });
});

const FAULT = "Something went wrong on the server. Try again in a moment.";

describe("a map that did not load", () => {
  it("says what happened, offers another try, and tells nothing of the server", async () => {
    const { page, read, step, said, button } = await open();
    await step(() => read().refuse(500, "storage_full", "Set DEZFIL_DATA_DIR."));
    expect(page.querySelector("h1")?.textContent).toBe("This map didn’t load");
    expect(said()).toBe(`This map didn’t load${FAULT}`);
    expect(page.textContent).toBe(`This map didn’t load${FAULT}Try again`);
    expect(button()).not.toBeNull();
  });

  it("is read again when the reader asks, and keeps their place on the page", async () => {
    const { page, read, reads, step, said, button, focused } = await open();
    await step(() => read().refuse(500, "internal", "No."));
    const press = () => step(() => { button()!.focus(); button()!.click(); });
    await press();
    expect([reads(), page.textContent, button()]).toEqual([2, "Loading map…", null]);
    const place = focused();
    expect(place?.isConnected).toBe(true);
    // The same failure is said anew, and the button is the next stop.
    await step(() => read().refuse(500, "internal", "No."));
    expect([said(), focused()]).toEqual([`This map didn’t load${FAULT}`, place]);
    await press();
    await step(() => read().ok(view));
    expect(focused()?.textContent).toBe("Harbour");
    expect(page.textContent).not.toContain("This map didn’t load");
  });

  it("does not take the page once a map is there", async () => {
    const { page, read, step } = await open();
    await step(() => read().ok(view));
    await step(() => page.querySelector("[data-layer-retry]")!.click());
    await step(() => read().refuse(500, "internal", "No."));
    expect(page.querySelector("h1")?.textContent).toBe("Harbour");
  });

  it.each([
    ["paused", 503, "public_access_paused", "Map unavailable", "Try again later."],
    ["gone", 404, "not_found", "Map not found", "The link may be old, or the map is no longer shared. Ask whoever sent it to you for a new link."],
  ])("is the page a new visitor sees when a read says that it is %s, a map there or not", async (_, status, code, title, line) => {
    for (const opened of [false, true]) {
      const { page, read, reads, step, button } = await open();
      if (opened) {
        await step(() => read().ok(view));
        await step(() => page.querySelector("[data-layer-retry]")!.click());
      }
      await step(() => read().refuse(status, code, "Public access to this instance is paused."));
      expect(page.querySelector("h1")?.textContent).toBe(title);
      expect(page.textContent).toContain(line);
      expect(button()).toBeNull();
      expect(reads()).toBe(opened ? 2 : 1);
      cleanups.splice(0).forEach((cleanup) => cleanup());
    }
  });

  it("asks who previews to sign in again", async () => {
    const { page, read, step, button } = await open(previewAddresses("m1", "light", view.viewerControls));
    await step(() => read().refuse(401, "authentication_required", "Sign in with a valid session or account token to continue."));
    expect(page.textContent).toBe("This map didn’t load" + "Sign in again to preview this map." + "Try again");
    expect(button()).not.toBeNull();
  });
});

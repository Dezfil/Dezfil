import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import type { ViewerControls } from "@/lib/metadata/maps";
import { FINE_POINTER_QUERY } from "@/lib/pointer";
import type { PublishedView as ViewData } from "@/lib/publish/publish-service";
import { defaultStyle } from "@/lib/style/defaults";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import { closePrivateState, openPrivateState } from "../auth/private-state";
import { BuilderStageControls } from "../builder/BuilderStageControls";
import { SaveWatch } from "../save-again";
import { HostElement, installDomHost } from "../testing/dom-host";
import { PublishedView } from "../viewer/PublishedView";
import { linkAddresses } from "../viewer/view-addresses";
import { wire } from "../workflow-canvas/fetch-wire";
import { MapTooltip } from "./MapPopup";
import { TooltipsShown, useTooltipChoice } from "./tooltips";

/**
 * The button that hides a map's tooltips and brings them back: in the app
 * for every map, kept in the browser; on a published page as its author has
 * it open, until the reader says otherwise.
 */

// The canvas needs WebGL. Its place is taken by the one part this is about:
// the tooltip, with the pointer always over something.
vi.mock("next/dynamic", () => ({ default: () => function Canvas() {
  return <MapTooltip hover={{ x: 0, y: 0, entries: [["name", "Name", "Mitte"]] }} />;
} }));

const HIDDEN = "dezfil:map-tooltips-hidden";
let host: ReturnType<typeof installDomHost>;
let page: HostElement;
let root: ReturnType<typeof createRoot>;
let stored: Map<string, string>;
let mouse: boolean;
beforeEach(() => {
  mouse = true; stored = new Map();
  host = installDomHost();
  Object.assign(host.document.documentElement, { clientWidth: 1440, clientHeight: 900 });
  Object.assign(HostElement.prototype, {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 56, width: 1440, height: 900 }), offsetHeight: 20, clientWidth: 1440, clientHeight: 900,
  });
  Object.assign(host.window, { setInterval, clearInterval, setTimeout, clearTimeout,
    matchMedia: (query: string) => ({ matches: mouse && query === FINE_POINTER_QUERY, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } });
  vi.stubGlobal("HTMLElement", HostElement);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  closePrivateState();
  openPrivateState("");
  for (const name of ["getBoundingClientRect", "offsetHeight", "clientWidth", "clientHeight"]) Reflect.deleteProperty(HostElement.prototype, name);
  host.uninstall();
  vi.unstubAllGlobals();
});
const step = (work: () => void) => act(async () => { work(); for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve)); });
const show = (node: ReactNode) => step(() => root.render(node));
const named = (name: string) => page.querySelector(`[aria-label="${name}"]`);
const buttons = () => page.querySelectorAll("button").map((button) => button.getAttribute("aria-label"));
const tooltip = () => page.textContent.includes("Mitte");
const picture = (name: string) => named(name)!.querySelectorAll("path").map((path) => path.getAttribute("d"));
const press = (name: string) => step(() => named(name)!.click());

describe("in the builder", () => {
  const draw = { mode: { open: false, tool: null, selected: null }, session: { session: null, waiting: [] }, selectedRing: null };
  function Builder() {
    const [shown] = useTooltipChoice();
    return (
      <>
        <TooltipsShown value={shown}><MapTooltip hover={{ x: 0, y: 0, entries: [["name", "Name", "Mitte"]] }} /></TooltipsShown>
        <BuilderStageControls cameraRef={{ current: null }} bearing={0} pitch={0} onFitAll={() => {}} mapFull={false}
          onMapFull={() => {}} drawCamera={null} draw={draw as never} saving={false} saves={new SaveWatch()} notice={null} />
      </>
    );
  }

  it("stands under Fit to data, and hides and shows the tooltips", async () => {
    await show(<Builder />);
    expect(buttons().indexOf("Hide tooltips")).toBe(buttons().indexOf("Fit to data") + 1);
    const plain = picture("Hide tooltips");
    expect(tooltip()).toBe(true);
    await press("Hide tooltips");
    expect([tooltip(), named("Hide tooltips")]).toEqual([false, null]);
    expect(picture("Show tooltips")).not.toEqual(plain);
    await press("Show tooltips");
    expect(tooltip()).toBe(true);
    expect(picture("Hide tooltips")).toEqual(plain);
  });

  it("is as it was left when another map opens", async () => {
    await show(<Builder />);
    await press("Hide tooltips");
    expect([...stored]).toEqual([[HIDDEN, "true"]]);
    await show(<Builder key="another map" />);
    expect([tooltip(), named("Show tooltips") !== null]).toEqual([false, true]);
  });

  it("works while the page is open where the browser stores nothing", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("The quota has been exceeded."); } });
    await show(<Builder />);
    await press("Hide tooltips");
    expect([tooltip(), named("Show tooltips") !== null]).toEqual([false, true]);
    await press("Show tooltips");
    expect([tooltip(), named("Hide tooltips") !== null]).toEqual([true, true]);
  });

  it("is not there without a pointer that can rest on something", async () => {
    mouse = false;
    await show(<Builder />);
    expect(named("Fit to data")).not.toBeNull();
    expect(buttons().filter((name) => /tooltips/.test(name ?? ""))).toEqual([]);
  });
});

describe("on a published page", () => {
  const open = async (controls?: Partial<ViewerControls>, embedded = false) => {
    const w = wire(); vi.stubGlobal("fetch", w.fetch);
    await show(<PublishedView addresses={linkAddresses("tok")} basemapUrl={BASEMAPS[0].url} basemaps={BASEMAPS} embedded={embedded} />);
    await step(() => w.calls.filter((call) => call.path === "/api/published/tok").at(-1)!.ok({
      name: "Quakes", viewport: { lng: 0, lat: 0, zoom: 2, pitch: 0, bearing: 0 }, theme: "dark",
      basemapUrl: BASEMAPS[0].url, basemapForTheme: null, basemapKey: BASEMAPS[0].key, customBasemap: null, basemapPinned: false,
      basemapKind: "vector", basemapAttribution: BUILT_IN_ATTRIBUTION, basemapLayers: null, note: null, legendCorner: null,
      legendOrder: null, timeline: null, widgets: [],
      layers: [{ id: "L", name: "L", style: defaultStyle("POINT"), visible: true, tooltip: null, popup: null, inLegend: false,
        viz: { type: "points" }, legendTitle: null, legendLabels: null, legendAttrs: null, liveFilters: [],
        render: { layerId: "L", ok: true, mode: "inline", geometryType: "POINT", geojson: { type: "FeatureCollection", features: [] } } }],
      viewerControls: controls && { tilt: true, fit: true, basemap: true, coords: true, ...controls },
    } as unknown as ViewData));
  };
  const seen = () => ({ tooltip: tooltip(), button: buttons().find((name) => /tooltips/.test(name ?? "")) ?? null });

  it.each<[string, Partial<ViewerControls> | undefined, object]>([
    ["a page from before there was a choice", undefined, { tooltip: true, button: "Hide tooltips" }],
    ["a map published before there was a choice", {}, { tooltip: true, button: "Hide tooltips" }],
    ["tooltips off", { tooltips: false, tooltipButton: true }, { tooltip: false, button: "Show tooltips" }],
    ["no button", { tooltips: true, tooltipButton: false }, { tooltip: true, button: null }],
    ["tooltips off and no button", { tooltips: false, tooltipButton: false }, { tooltip: false, button: null }],
  ])("opens %s as it says", async (_, controls, there) => {
    await open(controls);
    expect(seen()).toEqual(there);
  });

  it.each([false, true])("does what the reader says, and keeps nothing of it (in an embed: %s)", async (embedded) => {
    await open({ tooltips: false, tooltipButton: true }, embedded);
    expect(buttons().indexOf("Show tooltips")).toBe(buttons().indexOf("Fit to data") + 1);
    await press("Show tooltips");
    expect(seen()).toEqual({ tooltip: true, button: "Hide tooltips" });
    await press("Hide tooltips");
    expect(seen()).toEqual({ tooltip: false, button: "Show tooltips" });
    expect([...stored.keys()].filter((key) => /tooltip/.test(key))).toEqual([]);
  });

  it("does not go by what its author chose for the app", async () => {
    stored.set(HIDDEN, "true");
    await open({});
    expect(seen()).toEqual({ tooltip: true, button: "Hide tooltips" });
  });
});

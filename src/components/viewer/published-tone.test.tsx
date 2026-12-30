import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_ATTRIBUTION, type BasemapKey, type BasemapStyle } from "@/lib/basemap";
import type { PublishedView as ViewData } from "@/lib/publish/publish-service";
import { HostElement, installDomHost } from "../testing/dom-host";
import { wire } from "../workflow-canvas/fetch-wire";
import { PublishedView } from "./PublishedView";
import { linkAddresses } from "./view-addresses";
import { BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * One way to go dark. A published page opens in the mode its author chose, on
 * whatever basemap; the reader has no switch for it. From the first pick in
 * the basemaps on, the cards take the tone of what is picked. What an
 * instance hides from the picker cannot be picked, and where there is no
 * picker nothing changes the tone.
 */

// The canvas needs WebGL: a stand-in records the style it is handed and
// draws nothing. Everything else is the shipped reader, over the few
// browser members it asks the window for (a coarse pointer, timers).
const canvas = vi.hoisted(() => ({ basemapUrl: null as string | null, basemapKind: null as string | null }));
vi.mock("next/dynamic", () => ({
  default: () => function Canvas(props: { basemapUrl: string; basemapKind: string }) {
    canvas.basemapUrl = props.basemapUrl; canvas.basemapKind = props.basemapKind;
    return null;
  },
}));

const url = (key: BasemapKey) => STYLES.find(b => b.key === key)!.url;
const SATELLITE: BasemapStyle = { key: "satellite", label: "Satellite", kind: "imagery", url: "/api/basemaps/satellite/style.json",
  attribution: [{ label: "Imagery fixture" }] };
const STYLES: BasemapStyle[] = [...BASEMAPS, SATELLITE];
/** The page's drawing list, each style marked offered or not. */
const choices = (hidden: BasemapKey[]) => STYLES.map(b => ({ ...b, offered: !hidden.includes(b.key) }));
const CUSTOM = { url: "https://charts.example/harbour/style.json", name: "Harbour chart", attribution: [{ label: "© Fixture Charts" }] };

type Mode = "light" | "dark";
/** A published view on `key` (null = Auto), as the server assembles it. */
function viewOn(key: BasemapKey | null, theme: Mode = "dark", opts: { custom?: boolean } = {}): ViewData {
  const custom = opts.custom ? CUSTOM : null;
  return {
    name: "Harbour", viewport: { lng: 0, lat: 40, zoom: 1.3, pitch: 0, bearing: 0 }, theme,
    basemapUrl: custom ? custom.url : key ? url(key) : url(theme),
    basemapForTheme: key === null && !custom ? { light: url("light"), dark: url("dark") } : null,
    basemapKey: key, customBasemap: custom, basemapPinned: false,
    basemapKind: key === "satellite" && !custom ? "imagery" : "vector",
    basemapAttribution: custom ? custom.attribution : key === "satellite" ? SATELLITE.attribution : BUILT_IN_ATTRIBUTION,
    basemapLayers: null, note: null, legendCorner: null, legendOrder: null, timeline: null, layers: [], widgets: [],
    viewerControls: { tilt: true, fit: true, coords: true, theme: true, basemap: true },
  } as unknown as ViewData;
}

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.useRealTimers(); vi.unstubAllGlobals(); canvas.basemapUrl = null; canvas.basemapKind = null; });

/** Runs what an answer sets going, with no clock: one case fakes it. */
const drain = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };

type Page = { basemapUrl: string | null; basemaps: BasemapStyle[]; embedded?: boolean };
/** The reader over `view`, the page's drawing list hiding `hidden`. */
async function open(view: ViewData, hidden: BasemapKey[] = [], page: Page = { basemapUrl: url("dark"), basemaps: choices(hidden) }) {
  const host = installDomHost();
  Object.assign(host.window, { setInterval, clearInterval, setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("HTMLElement", HostElement);
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const wrapper = host.document.createElement("div");
  wrapper.setAttribute("data-published-view", ""); wrapper.setAttribute("data-view-theme", view.theme);
  host.document.body.appendChild(wrapper);
  const root = createRoot(wrapper as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const flush = (work: () => void) => act(async () => { work(); await drain(); });
  await flush(() => root.render(<PublishedView addresses={linkAddresses("tok")} {...page} />));
  await flush(() => w.pending("GET", "/api/published/tok")[0].ok(view));
  const buttons = () => host.document.querySelectorAll("button");
  const switcher = () => buttons().find((b) => b.getAttribute("aria-label") === "Basemap");
  const cards = () => buttons().filter((b) => b.getAttribute("aria-pressed") !== null && b.textContent !== "");
  return {
    /** The tone of the cards, and the style under them. */
    now: () => [wrapper.getAttribute("data-view-theme"), canvas.basemapUrl],
    controls: () => buttons().map((b) => b.getAttribute("aria-label")),
    /** Opens the basemap switcher and picks the card labelled `label`. */
    pick: async (label: string) => {
      await flush(() => switcher()!.click());
      await flush(() => cards().find((b) => b.textContent === label)!.click());
    },
    /** What the open switcher shows: its cards, the marked one, its words. */
    look: async () => {
      await flush(() => switcher()!.click());
      const words = wrapper.querySelectorAll("p").map((p) => p.textContent);
      const shown = { cards: cards().map((b) => b.textContent), marked: cards().filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent), words };
      await flush(() => switcher()!.click());
      return shown;
    },
    again: async (next: ViewData) => {
      await flush(() => { vi.advanceTimersByTime(5000); });
      await flush(() => w.pending("GET", "/api/published/tok")[0].ok(next));
    },
  };
}

const MODES: Mode[] = ["light", "dark"];

describe("the tone of a published page", () => {
  it.each(MODES)("on Auto published in %s: Dark is all dark, Light all light, and Auto as it opened", async (mode) => {
    const reader = await open(viewOn(null, mode));
    expect(reader.now()).toEqual([mode, url(mode)]);
    await reader.pick("Dark");
    expect(reader.now()).toEqual(["dark", url("dark")]);
    await reader.pick("Light");
    expect(reader.now()).toEqual(["light", url("light")]);
    await reader.pick("Auto");
    expect(reader.now()).toEqual([mode, url(mode)]);
  });

  it.each([
    ["Dark", "dark", "light", "dark"], ["Dark", "dark", "dark", "dark"],
    ["Light", "light", "light", "light"], ["Light", "light", "dark", "light"],
    ["Streets", "streets", "light", "light"], ["Streets", "streets", "dark", "light"],
    ["Satellite", "satellite", "light", "light"], ["Satellite", "satellite", "dark", "dark"],
  ] as [string, BasemapKey, Mode, Mode][])("on %s (%s) published in %s opens so, and is %s once that marked card is picked", async (label, key, mode, tone) => {
    const reader = await open(viewOn(key, mode));
    expect(reader.now()).toEqual([mode, url(key)]);
    expect((await reader.look()).marked).toEqual([label]);
    await reader.pick(label);
    expect(reader.now()).toEqual([tone, url(key)]);
    expect(canvas.basemapKind).toBe(key === "satellite" ? "imagery" : "vector");
  });

  it.each(MODES)("on the instance's own style behind Auto, published in %s, follows Dark and Light and comes back with Auto", async (mode) => {
    const OWN = "https://tiles.internal/style.json";
    const reader = await open({ ...viewOn(null, mode), basemapUrl: OWN, basemapForTheme: null, basemapPinned: true }, [], { basemapUrl: OWN, basemaps: choices([]) });
    expect(reader.now()).toEqual([mode, OWN]);
    expect((await reader.look()).words).toContain("Auto uses this instance’s own style.");
    await reader.pick(mode === "dark" ? "Light" : "Dark");
    const other = mode === "dark" ? "light" : "dark";
    expect(reader.now()).toEqual([other, url(other)]);
    await reader.pick("Auto");
    expect(reader.now()).toEqual([mode, OWN]);
  });

  it.each(MODES)("on the map's own style, published in %s, stays until the first pick, which has no way back", async (mode) => {
    const reader = await open(viewOn("dark", mode, { custom: true }));
    expect(reader.now()).toEqual([mode, CUSTOM.url]);
    expect((await reader.look()).marked).toEqual([]);
    await reader.pick("Dark");
    expect(reader.now()).toEqual(["dark", url("dark")]);
    await reader.pick("Auto");
    expect(reader.now()).toEqual([mode, url(mode)]);
  });

  it("moves with the pick on a map whose author had taken the earlier switch away", async () => {
    const view = viewOn("streets", "dark");
    const reader = await open({ ...view, viewerControls: { ...view.viewerControls, theme: false } } as ViewData);
    await reader.pick("Light");
    expect(reader.now()).toEqual(["light", url("light")]);
  });

  it("takes what its author chooses meanwhile, until a pick has a tone of its own", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const making = (mode: Mode): ViewData => ({ ...viewOn("satellite", mode), layers: [{ id: "T", name: "T", visible: true, inLegend: false, viz: { type: "points" },
      liveFilters: [], render: { layerId: "T", ok: true, mode: "tiled", geometryType: "POINT", tiles: { state: "building" } } }] } as unknown as ViewData);
    const reader = await open(making("dark"));
    await reader.pick("Satellite");
    expect(reader.now()).toEqual(["dark", url("satellite")]);
    await reader.again(making("light"));
    expect(reader.now()).toEqual(["light", url("satellite")]);
    await reader.pick("Dark");
    await reader.again(making("light"));
    expect(reader.now()).toEqual(["dark", url("dark")]);
  });
});

describe("what a reader has to change the tone with", () => {
  it("is the basemaps alone: no button switches the page between light and dark", async () => {
    const reader = await open(viewOn(null));
    expect(reader.controls()).toContain("Basemap");
    expect(reader.controls().filter((name) => /theme|light|dark/i.test(name ?? ""))).toEqual([]);
  });

  it.each([
    ["its author took the picker away", { ...viewOn(null, "light"), viewerControls: { tilt: true, fit: true, coords: true, basemap: false } } as unknown as ViewData, {}],
    ["it is an embed", viewOn(null, "light"), { embedded: true }],
  ])("is nothing where %s", async (_, view, more) => {
    const reader = await open(view, [], { basemapUrl: url("dark"), basemaps: choices([]), ...more });
    expect(reader.now()).toEqual(["light", url("light")]);
    expect(reader.controls().filter((name) => /basemap|theme|light|dark/i.test(name ?? ""))).toEqual([]);
  });

  it("has no way to dark where the instance hides Dark, on a map published in Light", async () => {
    const reader = await open(viewOn("dark", "light"), ["dark"]);
    expect(reader.now()).toEqual(["light", url("dark")]);
    const { cards, marked } = await reader.look();
    expect([cards, marked]).toEqual([["Auto", "Light", "Streets", "Satellite"], []]);
    for (const label of cards) {
      await reader.pick(label!);
      expect(reader.now()[0], label!).toBe("light");
    }
  });
});

/**
 * On an instance whose host for the built-in styles the server cannot use,
 * the page is handed those styles with no address. A map on one is drawn on
 * the plain background, whatever card the reader picks:
 * it never moves to the deployment's own style.
 */
describe("a publication on a built-in style with no address", () => {
  const OWN = "https://tiles.internal/style.json";
  const page = (own: string | null) => ({ basemapUrl: own, basemaps: choices([]).map((b) => (b.kind === "vector" ? { ...b, url: null } : b)) });
  const without = (view: ViewData): ViewData => ({ ...view, basemapUrl: null, basemapForTheme: view.basemapForTheme && { light: null, dark: null } });

  it.each([null, OWN])("hands the canvas no address for an explicit style in either tone (the deployment's own style: %s)", async (own) => {
    const reader = await open({ ...without(viewOn("dark")), basemapPinned: own !== null }, [], page(own));
    expect(canvas).toMatchObject({ basemapUrl: null, basemapKind: "vector" });
    await reader.pick("Light");
    expect(reader.now()).toEqual(["light", null]);
    await reader.pick("Streets");
    expect(canvas.basemapUrl).toBeNull();
  });

  it("hands it none on Auto, whose pair is empty on both sides", async () => {
    const reader = await open(without(viewOn(null)), [], page(null));
    expect(canvas.basemapUrl).toBeNull();
    await reader.pick("Auto");
    expect(reader.now()).toEqual(["dark", null]);
  });

  it("still draws the deployment's own style on Auto, and a map's own style", async () => {
    const reader = await open({ ...viewOn(null), basemapUrl: OWN, basemapForTheme: null, basemapPinned: true }, [], page(OWN));
    expect(canvas.basemapUrl).toBe(OWN);
    await reader.pick("Dark");
    expect(canvas.basemapUrl).toBeNull();
    cleanups.splice(0).forEach((cleanup) => cleanup());
    await open(viewOn("dark", "dark", { custom: true }), [], page(null));
    expect(canvas.basemapUrl).toBe(CUSTOM.url);
  });
});

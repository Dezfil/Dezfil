import { act, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import type { LayerRenderData } from "@/lib/layer-render";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { defaultStyle } from "@/lib/style/defaults";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import type { MapWidget } from "@/lib/widgets";
import { DocumentSequence } from "../document-sequence";
import { underPreview } from "../map-preview/under-preview";
import { SignedIn } from "../sharing/signed-in";
import { aLayer } from "../testing/a-map";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import type { ViewData } from "../viewer/PublishedView";
import { wire } from "../workflow-canvas/fetch-wire";
import { BuilderPreview } from "./BuilderPreview";
import { PublishControl } from "./publish/PublishControl";
import { NOTHING_UNSAVED, type UnsavedOnMap } from "./unsaved/marks";
import { useMapStates } from "./unsaved/use-map-states";
import { useBuilderMutations } from "./use-builder-mutations";

/**
 * [Preview] in the Publish panel, the page it opens over the builder, and the
 * ways back. The builder stays mounted and stands as it was left.
 */

vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
const canvas = vi.hoisted(() => ({ breaks: false }));
vi.mock("next/dynamic", () => ({ default: () => function Canvas() { if (canvas.breaks) throw new Error("No WebGL."); return null; } }));
const paused = vi.hoisted(() => ({ now: false }));
vi.mock("../published-pause", () => ({ usePublishedPause: () => (paused.now ? { by: null } : null), PauseSentence: () => null }));

const LENA = { name: "Lena Vogel", sqlName: "lena_vogel" };
const JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };
const VIEWPORT = { lng: 0, lat: 40, zoom: 1.3, pitch: 0, bearing: 0 };
const map = (over: Partial<MapWithLayers> = {}) => ({
  id: "m", name: "Harbour", viewport: VIEWPORT, layers: [aLayer()], widgets: [], updatedAt: "2026-09-02T00:00:00Z", owner: LENA,
  published: false, publishToken: null, publishedAt: null, legendOrder: null, timeline: null, ...over,
}) as unknown as MapWithLayers;

const drawn: LayerRenderData = { layerId: "", ok: true, mode: "inline", geometryType: "POINT", geojson: { type: "FeatureCollection", features: [] } };
const refused: LayerRenderData = { layerId: "", ok: false, error: { code: "dataset_not_found", message: "No." } };
const view = (unavailableLayers: string[] = []) => ({
  name: "Harbour", viewport: VIEWPORT, theme: "light",
  basemapUrl: BASEMAPS[0].url, basemapForTheme: null, basemapKey: BASEMAPS[0].key, customBasemap: null, basemapPinned: false,
  basemapKind: "vector", basemapAttribution: BUILT_IN_ATTRIBUTION, basemapLayers: null, note: null, legendCorner: null,
  legendOrder: null, timeline: null, widgets: [],
  layers: [["P", "Ports"], ["Q", "Quays"]].map(([id, name]) => ({
    id, name, style: defaultStyle("POINT"), visible: true, tooltip: null, popup: null, inLegend: false,
    viz: { type: "points" }, legendTitle: null, legendLabels: null, legendAttrs: null, liveFilters: [], render: unavailableLayers.includes(id) ? refused : drawn,
  })),
  viewerControls: { tilt: true, fit: true, coords: true, basemap: true },
  unavailableLayers,
} as unknown as ViewData);
const NOTE = { id: "n", type: "note", title: "Half", body: "", visible: true } as unknown as MapWidget;

type Mutations = ReturnType<typeof useBuilderMutations>;
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  paused.now = canvas.breaks = false;
  vi.unstubAllGlobals();
});
const drain = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, 2));
};

/** The preview's question, which names every choice there is. */
const asksWith = (theme: string, off: object = {}) => `GET /api/maps/m/preview?${[["theme", theme],
  ...Object.entries({ ...view().viewerControls, ...off }).map(([name, on]) => [`viewerControls[${name}]`, String(on)])].map((pair) => pair.join("=")).join("&")}`;

/** The builder's own saves in the place of a stand-in for them, so that a
 * failure counts here however they keep it. */
function Saves({ stored, tell, children }: { stored: MapWithLayers; tell: (saves: Mutations) => void; children: (held: MapWithLayers, saves: Mutations, unsaved: UnsavedOnMap) => ReactNode }) {
  const [held, setMap] = useState<MapWithLayers | null>(stored);
  const rendersRef = useRef({});
  const saves = useBuilderMutations({ mapId: stored.id, map: held, setMap, rendersRef, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
  const { applyMapResponse } = saves;
  useEffect(() => { applyMapResponse(stored as MapWithLayers & { editRevision: string }, false, Infinity); }, [applyMapResponse, stored]);
  useEffect(() => { tell(saves); });
  return children(held!, saves, useMapStates(stored.id, saves, held).unsaved);
}

async function builder({ me = LENA, shown = map(), mutations = {}, widget = null, saving = false }: {
  me?: typeof LENA; shown?: MapWithLayers; mutations?: Partial<Mutations>; widget?: MapWidget | null; saving?: boolean;
} = {}) {
  const host = installDomHost();
  const steps: (() => void)[] = [];
  let at = 0;
  const entries: { state: unknown }[] = [{ state: { __NA: true } }];
  const go = (by: number) => { at += by; host.window.dispatchEvent({ type: "popstate", stopImmediatePropagation() {} } as never); };
  Object.assign(host.window, {
    setInterval, clearInterval, setTimeout, clearTimeout, innerHeight: 900, innerWidth: 1440,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    location: { pathname: "/maps/m", origin: "https://maps.example" },
    history: {
      get state() { return entries[at].state; },
      pushState(state: unknown) { entries.splice(at + 1, entries.length, { state }); at += 1; },
      back() { steps.push(() => go(-1)); },
    },
  });
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 56, width: 1440, height: 900 }), offsetHeight: 20, clientWidth: 1440, clientHeight: 900 });
  vi.stubGlobal("HTMLElement", HostElement);
  vi.stubGlobal("Element", HostElement);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const w = wire();
  // What was chosen for the draft's readers, which the server keeps.
  let kept = { theme: null, viewerControls: view().viewerControls as object, revision: "s" };
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith("/publish/settings")) return w.fetch(input as never, init as never);
    if (init?.body) {
      const { viewerControls, ...change } = JSON.parse(String(init.body)) as { viewerControls?: object };
      kept = { ...kept, ...change, viewerControls: { ...kept.viewerControls, ...viewerControls } };
    }
    return Promise.resolve(Response.json(kept));
  });
  const page = host.document.createElement("div");
  host.document.body.appendChild(page);
  const root = createRoot(page as unknown as Element);
  cleanups.push(() => {
    act(() => root.unmount());
    for (const name of ["getBoundingClientRect", "offsetHeight", "clientWidth", "clientHeight"]) Reflect.deleteProperty(HostElement.prototype, name);
    host.uninstall();
  });
  const step = (work: () => void) => act(async () => { work(); await drain(); });
  const sequence = new DocumentSequence("m");
  const built = (held: MapWithLayers, saves: Mutations, unsaved: UnsavedOnMap = NOTHING_UNSAVED) => (
    <BuilderPreview map={held} mutations={saves} unsaved={unsaved} written={widget && [widget]} basemapUrl={BASEMAPS[0].url} basemaps={BASEMAPS}>
      <main><PublishControl map={held} onChange={() => {}} /></main>
    </BuilderPreview>
  );
  let saves!: Mutations;
  const draw = (now: Partial<Mutations>) => step(() => root.render(
    <SignedIn account={me}>
      {saving ? <Saves stored={shown} tell={(now) => { saves = now; }}>{built}</Saves>
        : built(shown, { sequence, stale: false, pendingSaves: 0, savedMap: null, legendLive: {}, failures: {}, ...now } as unknown as Mutations)}
    </SignedIn>,
  ));
  await draw(mutations);
  await step(() => page.querySelector('[aria-controls="publish-popover"]')!.click());
  const button = () => page.querySelector("[data-map-preview-open]");
  const over = () => host.document.documentElement.children.find((el) => el.hasAttribute("data-map-preview")) ?? null;
  return {
    host, page, sequence, draw, button, over, step,
    saves: () => saves,
    pending: w.pending,
    press: () => step(() => { button()!.focus(); button()!.click(); }),
    asked: () => w.calls.map((c) => `${c.method} ${c.path}`).filter((c) => /preview|published\//.test(c)),
    answer: (body: ViewData) => step(() => w.calls.filter((c) => c.path.includes("/preview")).at(-1)!.ok(body)),
    refuse: (status: number) => step(() => w.calls.filter((c) => c.path.includes("/preview")).at(-1)!.refuse(status, "not_found", "No.")),
    says: () => over()?.querySelector("[data-preview-card]")?.textContent.replace("Back to editing", ""),
    click: (label: string) => step(() => [...over()!.querySelectorAll("button")].find((el) => el.textContent === label || el.getAttribute("aria-label") === label)!.click()),
    /** A key, as the document and then the window hear it. */
    key: (key: string) => step(() => {
      const event = Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key });
      (over() ?? page).dispatchEvent(event);
      if (!event.stopped) host.window.dispatchEvent(event);
    }),
    back: () => step(() => go(-1)),
    forward: () => step(() => go(1)),
    land: () => step(() => steps.splice(0).forEach((go) => go())),
    entry: () => at,
  };
}

type Built = Awaited<ReturnType<typeof builder>>;

describe("[Preview] in the Publish panel", () => {
  const live = map({ published: true, publishedAt: "2026-09-01T00:00:00Z" });
  it.each([
    ["one's own draft", LENA, map(), false, true],
    ["one's own live map, which has Open", LENA, { ...live, publishToken: "tok" }, false, false],
    ["one's own live map while published maps are paused", LENA, { ...live, publishToken: "tok" }, true, true],
    ["somebody else's draft", JONAS, map(), false, true],
    ["somebody else's live map", JONAS, live, false, true],
    ["somebody else's live map while published maps are paused", JONAS, live, true, true],
  ])("on %s", async (_, me, shown, pause, offered) => {
    paused.now = pause;
    const b = await builder({ me, shown });
    expect(b.button() !== null).toBe(offered);
    expect(b.page.querySelectorAll("a").some((el) => el.textContent.trim() === "Open")).toBe(!offered);
  });
});

describe("the preview over the builder", () => {
  it("stands beside the page, which rests under it, with the focus on the way back", async () => {
    const b = await builder();
    await b.press();
    expect(b.over()!.parentNode).toBe(b.host.document.documentElement);
    expect(b.host.document.body.hasAttribute("inert")).toBe(true);
    expect(underPreview()).toBe(true);
    expect(b.host.document.activeElement?.textContent).toBe("Back to editing");
    expect(b.entry()).toBe(1);
    expect(b.asked().map(decodeURIComponent)).toEqual([asksWith("light")]);
    await b.answer(view());
    expect(b.over()!.querySelector("h1")?.textContent).toBe("Harbour");
    // The card stands in another place now, and the focus stayed with it.
    expect(b.host.document.activeElement?.isConnected).toBe(true);
    expect(b.host.document.activeElement?.textContent).toBe("Back to editing");
  });

  it("shows the name that is typed for a map nobody has named, and the stored one once the field is empty", async () => {
    const b = await builder({ shown: map({ name: "Untitled map" }) });
    const type = async (text: string) => {
      const field = [...b.page.querySelectorAll("input")].find((el) => el.getAttribute("aria-describedby")?.endsWith("-why"))!;
      const props = Object.entries(field).find(([name]) => name.startsWith("__reactProps$"))![1] as { onChange: (event: unknown) => void };
      await b.step(() => props.onChange({ target: { value: text }, currentTarget: { value: text } }));
    };
    const shown = async () => {
      await b.press();
      await b.answer({ ...view(), name: "Untitled map" });
      const said = [b.over()!.querySelector("h1")?.textContent, b.over()!.querySelector('[role="dialog"]')?.getAttribute("aria-label")];
      await b.click("Back to editing"); await b.land();
      return said;
    };
    await type("  Harbour by night ");
    expect(await shown()).toEqual(["Harbour by night", "Preview of Harbour by night"]);
    await type(" ");
    expect(await shown()).toEqual(["Untitled map", "Preview of Untitled map"]);
  });

  it("shows a draft with what is chosen for its readers, also when the panel is closed and opened again", async () => {
    const b = await builder();
    const trigger = () => b.page.querySelector('[aria-controls="publish-popover"]')!;
    const choose = (label: string) => b.step(() => b.page.querySelectorAll("button").find((el) => el.textContent === label)!.click());
    await choose("Dark");
    const tilt = b.page.querySelectorAll("label").find((el) => el.textContent === "3D tilt")!.querySelector("input")!;
    const props = Object.entries(tilt).find(([name]) => name.startsWith("__reactProps$"))![1] as { onChange: (event: unknown) => void };
    await b.step(() => props.onChange({ currentTarget: { checked: false } }));
    await b.step(() => trigger().click());
    await b.step(() => trigger().click());
    await b.press();
    expect(b.asked().map(decodeURIComponent)).toEqual([asksWith("dark", { tilt: false })]);
    expect(b.over()!.querySelector("[data-published-view]")!.getAttribute("data-view-theme")).toBe("dark");
    await b.answer({ ...view(), theme: "dark", viewerControls: { ...view().viewerControls, tilt: false } });
    const offered = b.over()!.querySelectorAll("button").map((el) => el.getAttribute("aria-label"));
    expect(offered).toContain("Basemap");
    expect(offered.filter((name) => /3D|tilt/i.test(name ?? ""))).toEqual([]);
    // The page behind it chose nothing for itself.
    expect(b.host.document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it.each([
    ["the button", async (b: Awaited<ReturnType<typeof builder>>) => { await b.click("Back to editing"); await b.land(); }],
    ["Escape", async (b: Awaited<ReturnType<typeof builder>>) => { await b.key("Escape"); await b.land(); }],
    ["Back", async (b: Awaited<ReturnType<typeof builder>>) => { await b.back(); }],
  ])("is left by %s, and the builder stands as it was, its panel open", async (_, leave) => {
    const b = await builder();
    const before = b.page.textContent;
    const opener = b.button();
    await b.press();
    await b.answer(view());
    await leave(b);
    expect(b.over()).toBeNull();
    expect(b.host.document.body.hasAttribute("inert")).toBe(false);
    expect(underPreview()).toBe(false);
    expect(b.entry()).toBe(0);
    expect(b.page.textContent).toBe(before);
    expect(b.button()).toBe(opener);
    expect(b.host.document.activeElement).toBe(opener);
    await b.forward();
    expect(b.over()).not.toBeNull();
  });

  it("closes an open menu of the page first on Escape", async () => {
    const b = await builder();
    await b.press();
    await b.answer(view());
    await b.click("Basemap");
    expect(b.over()!.textContent).toContain("Auto");
    await b.key("Escape");
    expect(b.over()).not.toBeNull();
    expect(b.over()!.textContent).not.toContain("Auto");
    await b.key("Escape");
    expect(b.over()).toBeNull();
  });

  it("keeps the way back, and the builder under it, where the page breaks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const b = await builder({ widget: NOTE });
    const before = b.page.textContent;
    canvas.breaks = true;
    await b.press();
    await b.answer(view());
    expect(b.over()!.querySelector("h1")?.textContent).toBe("Preview stopped working");
    expect(b.over()!.textContent).not.toContain("server");
    // It breaks again, then no more: the preview is built anew each time.
    await b.click("Try again");
    await b.answer(view());
    expect(b.over()!.querySelector("h1")?.textContent).toBe("Preview stopped working");
    canvas.breaks = false;
    await b.click("Try again");
    expect(b.host.document.activeElement?.textContent).toBe("Back to editing");
    await b.answer(view());
    expect(b.over()!.querySelector("h1")?.textContent).toBe("Harbour");
    expect(b.asked()).toHaveLength(3);
    await b.click("Back to editing");
    expect(b.over()).toBeNull();
    expect(b.page.textContent).toBe(before);
    vi.restoreAllMocks();
  });

  it("says so where the map is out of reach by now, and still leads back", async () => {
    const b = await builder();
    await b.press();
    await b.refuse(404);
    expect(b.over()!.textContent).toContain("Map not foundIt was deleted, or it is no longer shared with you.");
    expect(b.says()).toBe("Preview.");
    await b.click("Back to editing");
    expect(b.over()).toBeNull();
  });

  it("goes dark with the basemap picked in it, which the workspace does not follow", async () => {
    const b = await builder();
    await b.press();
    await b.answer(view());
    const page = () => b.over()!.querySelector("[data-published-view]")!.getAttribute("data-view-theme");
    expect(page()).toBe("light");
    await b.click("Basemap");
    await b.step(() => b.over()!.querySelectorAll("button").find((el) => el.textContent === "Dark" && el.getAttribute("aria-pressed") !== null)!.click());
    expect(page()).toBe("dark");
    expect(b.host.document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("waits for the saves on their way before it asks", async () => {
    const b = await builder({ mutations: { pendingSaves: 1 } });
    let stored = () => {};
    void b.sequence.enqueue(() => new Promise<void>((resolve) => { stored = resolve; }));
    await b.press();
    expect(b.over()).not.toBeNull();
    expect(b.asked()).toEqual([]);
    await b.draw({ pendingSaves: 0 });
    expect(b.asked()).toEqual([]);
    stored();
    await b.draw({ pendingSaves: 0 });
    expect(b.asked().map(decodeURIComponent)).toEqual([asksWith("light")]);
    // One that begins later does not take the page away again.
    await b.answer(view());
    await b.draw({ pendingSaves: 1 });
    expect(b.over()!.querySelector("h1")?.textContent).toBe("Harbour");
  });
});

describe("the card beside the map's name", () => {
  const PLAIN = "Preview. This is what readers see.", UNSAVED = "Preview. Your unsaved changes are not in it.";
  it.each([
    ["with everything stored", {}, null, [], PLAIN],
    ["over a save that failed", { failures: { "layer:P": "The server failed." } }, null, [], UNSAVED],
    ["over a change that was refused, since somebody was faster", { stale: true, savedMap: map({ name: "Port" }) }, null, [], UNSAVED],
    ["over a widget that stands half written", {}, NOTE, [], UNSAVED],
    ["over legend text that is still being typed", { legendLive: { collisions: { legendTitle: "Cra" } } }, null, [], UNSAVED],
    // What went wrong with a picture or a download is no change of the map.
    ["with a failure that is no save", { failures: { fit: "No." } }, null, [], PLAIN],
    ["without a layer that is not available to the person", {}, null, ["Q"],
      "Preview. Quays is not available to you, so it is missing here. Readers may see it."],
  ])("%s", async (_, mutations, widget, missing, words) => {
    const b = await builder({ mutations: mutations as Partial<Mutations>, widget });
    // The panel says it too, before anybody publishes.
    expect(b.page.textContent.includes("Your unsaved changes are not in it.")).toBe(words === UNSAVED);
    await b.press();
    await b.answer(view(missing));
    expect(b.says()).toBe(words);
    await b.draw(mutations as Partial<Mutations>);
    // Said once to whoever cannot see the card, and nothing beside it says it again.
    expect(b.over()!.querySelector("[data-state-news]")?.textContent).toBe(words);
    expect(b.over()!.querySelector("[data-layer-failed]")).toBeNull();
  });

  it("says it of a live map as well, where a new link is not asked for", async () => {
    const live = map({ published: true, publishToken: "tok", publishedAt: "2026-09-01T00:00:00Z" });
    const b = await builder({ shown: live, widget: NOTE });
    expect(b.page.textContent).toContain("Your unsaved changes are not in it.");
    expect(b.page.querySelectorAll("button").filter((el) => el.hasAttribute("disabled"))).toEqual([]);
  });

  it.each([
    ["the map", (b: Built) => void b.saves().patchMap({ note: "Out of date" }), "/api/maps/m"],
    ["a layer", (b: Built) => void b.saves().patchLayer("collisions", { name: "Crashes" }), "/api/layers/collisions"],
  ])("counts a save of %s that the server refused, however the builder keeps it", async (_, change, path) => {
    const b = await builder({ saving: true });
    await b.step(() => change(b));
    await b.step(() => b.pending("PATCH", path)[0].refuse(400, "invalid_request", "This change is not valid."));
    await b.press();
    await b.answer(view());
    expect(b.says()).toBe(UNSAVED);
  });
});

import { act, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { HEATMAP_KEY } from "@/lib/style/legend-keys";
import { BASEMAPS } from "@/lib/test-support/basemaps";
import { DocumentEditorContext } from "../document-editor-context";
import { DocumentSequence, STALE_MESSAGE } from "../document-sequence";
import type { Halt } from "../document-states/halt";
import type { CameraHandle } from "../map/camera-handle";
import { SaveWatch } from "../save-again";
import { aLayer, aMap } from "../testing/a-map";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import { AddLayerTrigger } from "./add-layer/AddLayerCatalog";
import { builderBasemap } from "./builder-basemap";
import { BuilderStageControls } from "./BuilderStageControls";
import { CollapsibleSection } from "./CollapsibleSection";
import { armDrawTool, openDraw, resetDraw, setDrawSelection } from "./draw/draw-mode";
import { ShapeLane } from "./draw/shape-lane";
import { useDrawIntegration } from "./draw/use-draw-integration";
import { ToolsControlPortal } from "./drawer/ToolsControl";
import { HistoryFacts } from "./history-facts";
import { InspectorCard } from "./InspectorCard";
import { LayerList } from "./LayerList";
import { MapPresentation, type LegendEditing } from "./MapPresentation";
import { PublishPopover } from "./publish/PublishPopover";
import { NOTHING_UNSAVED, UnsavedMapProvider } from "./unsaved/marks";
import { useMapStates } from "./unsaved/use-map-states";
import { useBuilderMutations } from "./use-builder-mutations";
import { mapWidgetEndpoints, useMapPresentation } from "./use-map-presentation";
import { useTimeline } from "./use-timeline";

/** A map that waits for a reload: whatever would change it is off and says
 * why, and what only reads goes on. Before that, everything is on. */

vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
// The canvas itself: nothing of it is asked here.
vi.mock("next/dynamic", () => ({ default: () => () => null }));
// The host lays nothing out, so there is no width to fit the legend to.
vi.mock("../map/legend-fit", async (original) => ({ ...(await original<object>()), fitLegendWidth: () => undefined }));

// What a browser does and the node host leaves out: a field that is left says so.
const proto = HostElement.prototype as unknown as { blur: () => void; getBoundingClientRect?: () => object };
const leave = proto.blur;
/** What the server has to say of the fields that a map shares, and of one field. */
let shared: unknown[] = [], sent: string[] = [];
const AT = { field: "at", kind: "time", numeric: false, min: "2026-01-01T00:00:00", max: "2026-01-11T00:00:00", bins: [1, 2, 3] };
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement, sequence: DocumentSequence;
beforeEach(() => {
  proto.blur = function (this: HostElement) { leave.call(this); this.dispatchEvent(new HostEvent("focusout", { bubbles: true })); };
  proto.getBoundingClientRect = () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 });
  host = installDomHost();
  Object.assign(host.window, { location: { origin: "https://maps.example.test" }, getComputedStyle: () => ({ transform: "", transformOrigin: "", getPropertyValue: () => "" }),
    setTimeout, clearTimeout, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    Document: class {}, HTMLElement: class {}, SVGElement: class {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  shared = []; sent = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", nothing);
  vi.stubGlobal("CSS", { escape: (id: string) => id });
  vi.stubGlobal("HTMLElement", HostElement);
  for (const field of ["HTMLInputElement", "HTMLTextAreaElement"]) vi.stubGlobal(field, class {});
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") !== "GET") sent.push(`${init!.method} ${String(input)} ${String(init!.body ?? "")}`.trim());
    return String(input) === "/api/config" ? Response.json({ rules: { "publishing.publish": "everyone", "publishing.embedding": "everyone" } })
      : String(input) === "/api/account" ? Response.json({ account: { id: "a", isAdmin: false } })
        : String(input).endsWith("/published-fields") ? Response.json({ layers: shared })
          : String(input).endsWith("/fields/at") ? Response.json(AT) : Response.json({}, { status: 404 });
  }));
  page = host.document.body.appendChild(host.document.createElement("div"));
  root = createRoot(page as unknown as Element);
  sequence = new DocumentSequence("m");
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); proto.blur = leave; delete proto.getBoundingClientRect; });

const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((done) => setTimeout(done, 0)); });
const show = async (node: ReactNode) => {
  await act(async () => root.render(<DocumentEditorContext.Provider value={{ sequence, request: fetch, turn: async () => {} }}>
    <UnsavedMapProvider value={{ ...NOTHING_UNSAVED, saver: { kind: "other", name: "Jonas" } }}>{node}</UnsavedMapProvider>
  </DocumentEditorContext.Provider>));
  await settle();
};
const halt = async (why?: Halt) => { await act(async () => sequence.halt(why)); await settle(); };
const WAITS = "Reload the map to change it. Jonas saved a newer version of this map.";
const all = (selector: string) => host.document.querySelectorAll(selector);
const nothing = () => {};
/** What React wired on a field: the host has no input events of its own. */
const type = (field: HostElement, value: string) => act(async () => {
  const wired = Object.keys(field).find((name) => name.startsWith("__reactProps$"))!;
  (field as unknown as Record<string, { onChange: (event: unknown) => void }>)[wired].onChange({ target: { value }, currentTarget: { value } });
});
/** A key as a browser sends it: where the focus is, and on to the window. */
const key = (name: string, at: HostElement = page) => act(async () => {
  const event = Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: name });
  at.dispatchEvent(event);
  host.window.dispatchEvent(event);
});

describe("a layer's row", () => {
  const acts = { onToggle: vi.fn(), onDelete: vi.fn(), onDuplicate: vi.fn(), onRename: vi.fn(), onEditSource: vi.fn() };
  beforeEach(() => Object.values(acts).forEach((act) => act.mockClear()));
  const list = () => show(<LayerList layers={[aLayer({ id: "roads", name: "Roads" })]} renders={{}} selectedId="roads" onSelect={nothing} onFit={nothing} onReorder={nothing}
    stylePanel={() => <input type="range" aria-label="Opacity" />} layerDataDownloads={{ start: () => true, active: () => false }} {...acts} />);
  const openMenu = async () => { await act(async () => all('button[aria-label="Layer menu"]')[0].click()); await settle(); };
  const rows = () => all('[role="menuitem"]').map((row) => [row.textContent.trim(), row.getAttribute("aria-disabled") === "true"]);
  const press = (words: string) => act(async () => all('[role="menuitem"]').find((row) => row.textContent.trim() === words)!.click());

  it("has every line on while the map takes changes", async () => {
    await list(); await openMenu();
    expect(rows()).toEqual([["Edit source", false], ["Rename", false], ["Duplicate", false], ["Export data", false], ["Delete layer", false]]);
    await press("Delete layer"); await press("Confirm delete");
    expect(acts.onDelete).toHaveBeenCalledWith("roads");
  });

  it("turns off the lines that change the map, says why once, and leaves those that read", async () => {
    await list(); await halt(); await openMenu();
    expect(rows()).toEqual([["Edit source", false], ["Rename", true], ["Duplicate", true], ["Export data", false], ["Delete layer", true]]);
    const off = all('[role="menuitem"][aria-disabled="true"]');
    for (const row of off) expect(host.document.getElementById(row.getAttribute("aria-describedby")!)!.textContent).toBe(WAITS);
    for (const words of ["Rename", "Duplicate", "Delete layer"]) await press(words);
    expect(rows()).toHaveLength(5);
    expect([acts.onDelete, acts.onDuplicate, acts.onRename].flatMap((act) => act.mock.calls)).toEqual([]);
  });

  it("closes the question about deleting where the map stops taking changes behind it", async () => {
    await list(); await openMenu(); await press("Delete layer");
    await halt();
    expect(rows().map(([words]) => words)).not.toContain("Confirm delete");
  });

  it("neither hides nor moves the layer, and holds its settings", async () => {
    await list();
    expect(all("fieldset").map((held) => held.hasAttribute("disabled"))).toEqual([false]);
    await halt();
    const eye = all("button").find((button) => button.getAttribute("aria-label")?.startsWith("Hide layer"))!;
    expect([eye.hasAttribute("disabled"), eye.getAttribute("aria-label")]).toEqual([true, `Hide layer: ${WAITS}`]);
    expect(all('button[aria-label="Reorder Roads"]')[0].hasAttribute("disabled")).toBe(true);
    expect(all("fieldset").map((held) => held.hasAttribute("disabled"))).toEqual([true]);
  });
});

it("turns off Add layer and Tools, and says why", async () => {
  host.document.body.appendChild(Object.assign(host.document.createElement("div"))).setAttribute("id", "header-actions-left");
  const open = vi.fn();
  await show(<><AddLayerTrigger onOpen={open} /><ToolsControlPortal state={{ open: false } as never} selectedLayerId={null} hidden={false} /></>);
  const doors = () => ["Add layer", "Tools"].map((words) => all("button").find((button) => button.textContent.trim() === words)!).map((door) => [door.hasAttribute("disabled"), door.getAttribute("data-hint")]);
  expect(doors()).toEqual([[false, null], [false, "Tools"]]);
  await halt();
  expect(doors()).toEqual([[true, WAITS], [true, WAITS]]);
});

describe("the publish panel", () => {
  const map = (published: boolean) => ({ id: "m", name: "Survey", layers: [], updatedAt: "2026-12-30T00:00:00Z", published,
    publishToken: published ? "token" : null, publishedAt: published ? "2026-12-30T00:00:00Z" : null }) as unknown as MapWithLayers;
  const button = (words: string) => all("button").find((one) => one.textContent.trim() === words)!;

  it("publishes nothing, and says why", async () => {
    await show(<PublishPopover map={map(false)} onChange={nothing} />);
    expect(button("Publish map").hasAttribute("disabled")).toBe(false);
    await halt();
    expect(button("Publish map").hasAttribute("disabled")).toBe(true);
    expect(page.textContent).toContain(WAITS);
  });

  it("keeps the link and its embed of a public map, and does not unpublish it", async () => {
    await show(<PublishPopover map={map(true)} onChange={nothing} />);
    await halt();
    expect(["Copy link", "Embed", "Unpublish"].map((words) => button(words).hasAttribute("disabled"))).toEqual([false, false, true]);
  });
});

describe("the publish panel, open while the map stops taking changes", () => {
  const map = (published: boolean) => ({ id: "m", name: "Untitled map", layers: [], updatedAt: "2026-12-30T00:00:00Z", published,
    publishToken: published ? "token" : null, publishedAt: published ? "2026-12-30T00:00:00Z" : null }) as unknown as MapWithLayers;
  const button = (words: string) => all("button").find((one) => one.textContent.trim() === words)!;
  const press = async (words: string) => { await act(async () => all("button").find((one) => one.textContent.trim().startsWith(words))!.click()); await settle(); };
  const ticks = () => all("input").filter((one) => one.getAttribute("type") === "checkbox").map((one) => one.hasAttribute("disabled"));
  const typed = () => all("input").find((one) => one.getAttribute("type") !== "checkbox")!;

  it.each([false, true])("holds the open list of a layer's fields (published: %s)", async (published) => {
    shared = [{ layerId: "l", name: "Roads", mode: "list", list: ["name"], fields: [{ name: "name", required: false }], available: ["name", "speed"] }];
    await show(<PublishPopover map={map(published)} onChange={nothing} />);
    await press("Fields readers"); await press("Edit");
    const fields = () => [...ticks().slice(0, 2), button("Reset to automatic").hasAttribute("disabled")];
    expect(fields()).toEqual([false, false, false]);
    await halt();
    expect(fields()).toEqual([true, true, true]);
    expect(page.textContent.split(WAITS)).toHaveLength(2);
  });

  it("keeps the name that was typed for the map in sight, and takes no more of it", async () => {
    await show(<PublishPopover map={map(false)} onChange={nothing} />);
    expect(typed().hasAttribute("disabled")).toBe(false);
    await type(typed(), "Harbour");
    await halt();
    expect([typed().value, typed().hasAttribute("disabled")]).toEqual(["Harbour", true]);
  });

  describe("a name that is still being typed", () => {
    let shown: ReturnType<typeof useMapStates>, rename: (name: string) => void;
    /** The page's own hooks around the panel, which goes with every closing. */
    function Page({ open, of }: { open: boolean; of: MapWithLayers }) {
      const [held, setMap] = useState<MapWithLayers | null>(of);
      const rendersRef = useRef({});
      const mutations = useBuilderMutations({ mapId: "m", map: held, setMap, rendersRef, replaceRenders: async () => null, setSelectedId: nothing, refreshLayer: async () => {} });
      const states = useMapStates("m", mutations, held), { applyMapResponse } = mutations;
      useEffect(() => { applyMapResponse(of as MapWithLayers & { editRevision: string }, false, Infinity); }, [applyMapResponse, of]);
      sequence = mutations.sequence;
      useEffect(() => { shown = states; rename = (name) => setMap((now) => ({ ...now!, name })); });
      return <DocumentEditorContext.Provider value={mutations}><UnsavedMapProvider value={states.unsaved}>
        {open && <PublishPopover map={held!} onChange={nothing} />}
      </UnsavedMapProvider></DocumentEditorContext.Provider>;
    }
    const UNTITLED = { ...aMap({ layers: [] }), ...map(false) } as MapWithLayers;
    const draw = async (open: boolean) => { await act(async () => root.render(<Page open={open} of={UNTITLED} />)); await settle(); };
    const losses = () => shown.unsaved.changes.map(({ name, facts, copy, copyLabel }) => [name, facts.join(" "), copy, copyLabel]);

    it("is a loss of the reload, also once the panel is closed, and stands in it again", async () => {
      await draw(true); await type(typed(), " Harbour ");
      expect(losses()).toEqual([]);
      await halt();
      const loss = [["Map name", "Typed in Publish: “Harbour”.", "Harbour", "Copy name"]];
      expect(losses()).toEqual(loss);
      await draw(false);
      expect(losses()).toEqual(loss);
      await draw(true);
      expect(typed().value).toBe(" Harbour ");
    });

    it("is none where the field is empty or holds the map's own name, nor once the map has a name", async () => {
      await draw(true); await halt();
      expect(losses()).toEqual([]);
      for (const text of ["  ", "Untitled map"]) { await type(typed(), text); expect(losses()).toEqual([]); }
      await type(typed(), "Harbour");
      expect(losses()).toHaveLength(1);
      await act(async () => rename("Canals")); await settle();
      expect(losses().map(([name, fact]) => [name, fact])).toEqual([["Map name", "Renamed to “Canals”."]]);
    });
  });

  it.each([["Publish map", false], ["Dark", true]] as const)("says once why, where the press on %s is what a newer version refuses", async (words, published) => {
    const answers = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => init?.method && init.method !== "GET"
      ? sequence.observe(Response.json({ error: { code: "stale_revision", message: STALE_MESSAGE } }, { status: 409 }), init.method, String(input), init.body)
      : String(input).endsWith("/publish/settings") ? Response.json({ theme: "light", viewerControls: {}, published, revision: "1" }) : answers(input, init));
    await show(<PublishPopover map={{ ...map(published), name: "Harbour" }} onChange={nothing} />);
    await press(words);
    await settle();
    expect(sequence.stale).toBe(true);
    expect(page.textContent.split(WAITS)).toHaveLength(2);
    expect(page.textContent).not.toContain(STALE_MESSAGE);
    // A choice that was not taken is not shown as if it were.
    expect(all("button").filter((one) => one.getAttribute("aria-pressed") === "true" || one.getAttribute("aria-checked") === "true").map((one) => one.textContent.trim())).toEqual(["Light"]);
  });

  it("does not let an open question unpublish the map, and says why there", async () => {
    await show(<PublishPopover map={map(true)} onChange={nothing} />);
    await press("Unpublish");
    expect(button("Unpublish map").hasAttribute("disabled")).toBe(false);
    await halt();
    const question = all("[data-unpublish-question]")[0];
    expect(question.textContent).toContain(WAITS);
    expect([button("Unpublish map"), button("Cancel")].map((one) => one.hasAttribute("disabled"))).toEqual([true, false]);
    await act(async () => button("Unpublish map").click());
    await press("Cancel");
    expect(all("[data-unpublish-question]").length).toBe(0);
    expect(sent).toEqual([]);
  });
});

describe("drawing, begun before the map stopped taking changes", () => {
  const camera = { project: ([x, y]: [number, number]) => ({ x, y }), unproject: ({ x, y }: { x: number; y: number }) => [x, y], onCameraMove: () => nothing } as unknown as CameraHandle;
  const lane = new ShapeLane(), known = new HistoryFacts(), SAVES = new SaveWatch(), NONE: never[] = [];
  const PICKED = { layerId: "l", table: "sketch_1", tableId: "t1", featureId: "f", kind: "point" };
  function Stage() {
    const draw = useDrawIntegration({ sequence, shapes: lane, drew: nothing, known, mapId: "m", reloadKey: 0, reload: nothing, reloadDrawn: nothing, selectLayer: nothing,
      refreshLayer: nothing, layers: NONE, announce: nothing, offerPickedLayer: () => false });
    return <BuilderStageControls cameraRef={{ current: camera }} bearing={0} pitch={0} onFitAll={nothing} mapFull={false} onMapFull={nothing} draw={draw} drawCamera={camera}
      saving={false} saves={SAVES} notice={null} />;
  }
  const tools = () => all('[role="toolbar"]')[0].querySelectorAll("button").filter((one) => one.getAttribute("aria-label")).map((one) => one.hasAttribute("disabled"));
  const button = (words: string) => all("button").find((one) => one.textContent.trim() === words || one.getAttribute("aria-label") === words)!;
  afterEach(() => act(() => resetDraw()));

  it("turns off the tools of the open bar, which says why and still closes", async () => {
    await show(<Stage />);
    await act(async () => { openDraw(); armDrawTool("point"); });
    expect(tools()).toEqual(Array(8).fill(false));
    expect(all("svg[data-armed]").length).toBe(1);
    await halt();
    expect(tools()).toEqual(Array(8).fill(true));
    expect(all("svg[data-armed]").length).toBe(0);
    expect(all("[data-draw-bar]")[0].textContent).toContain(WAITS);
    await act(async () => button("Done").click());
    expect(all("[data-draw-bar]").length).toBe(0);
  });

  it("deletes no picked shape, by its button or by the keys", async () => {
    await show(<Stage />);
    await act(async () => setDrawSelection(PICKED));
    expect(button("Delete").hasAttribute("disabled")).toBe(false);
    await halt();
    expect([button("Delete").hasAttribute("disabled"), button("Delete").getAttribute("data-hint")]).toEqual([true, WAITS]);
    await key("Delete"); await key("Backspace"); await settle();
    expect(sent).toEqual([]);
  });
});

describe("the map's stage", () => {
  const ROADS = aLayer({ id: "roads", name: "Roads", filters: [{ kind: "timerange", field: "at", min: null, max: null }] });
  const TIMED = aMap({ timeline: { layerId: "roads", field: "at", speed: 1 }, layers: [ROADS] });
  const patchMap = vi.fn(async () => true), patchLayer = vi.fn(async () => ({}));
  const timeFilters = { onOpen: vi.fn(), onFilters: vi.fn() };
  const legend: LegendEditing = { dragPreview: null, onPreview: nothing, onDrop: vi.fn(), onTextClick: nothing, onLabelEdit: vi.fn() };
  let shown: ReturnType<typeof useMapStates>;
  /** The builder's stage and its strip, over the page's own hooks. */
  function Stage({ of = TIMED }: { of?: MapWithLayers }) {
    const [map, setMap] = useState<MapWithLayers | null>(of);
    const rendersRef = useRef({}), mapRef = useRef<MapWithLayers | null>(of), cameraRef = useRef<CameraHandle | null>(null);
    const mutations = useBuilderMutations({ mapId: "map", map, setMap, rendersRef, replaceRenders: async () => null, setSelectedId: nothing, refreshLayer: async () => {} });
    const { applyMapResponse } = mutations;
    useEffect(() => { applyMapResponse(of as MapWithLayers & { editRevision: string }, false, Infinity); }, [applyMapResponse, of]);
    sequence = mutations.sequence;
    const states = useMapStates("map", mutations, map);
    const stage = useMapPresentation({ map: states.drawn, renders: {}, rendersRef, mapRef, endpoints: mapWidgetEndpoints("map", null, states.asked), cameraRef,
      setFitBounds: nothing, fail: nothing, clearFailure: nothing });
    const timeline = useTimeline({ map: states.timed, patchMap, patchLayer, preview: stage.live.preview });
    useEffect(() => { shown = states; });
    return <DocumentEditorContext.Provider value={mutations}><UnsavedMapProvider value={{ ...NOTHING_UNSAVED, saver: { kind: "other", name: "Jonas" } }}>
      <MapPresentation stage={stage} map={map!} theme="light" stageEdges={{ left: 0, right: 0 }} fitBounds={null} timeline={states.strip(timeline.bar)} timeFilters={timeFilters} audience="author" legend={legend}
        basemap={builderBasemap(map!, { theme: "light", basemapUrl: null, basemapOverrideUrl: null, basemapOverrideAttribution: [], basemaps: BASEMAPS })} />
    </UnsavedMapProvider></DocumentEditorContext.Provider>;
  }
  const start = () => all('[role="slider"]').find((one) => one.getAttribute("aria-label") === "Window start")!;
  const speed = () => all('button[aria-label="Playback speed"]')[0];
  /** The left end of the window, one step to the right and let go. */
  const nudge = async () => {
    await act(async () => { start().dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: "ArrowRight" })); });
    await act(async () => { start().dispatchEvent(new HostEvent("focusout", { bubbles: true })); });
    await settle();
  };
  beforeEach(() => { for (const mock of [patchMap, patchLayer, legend.onLabelEdit, legend.onDrop]) vi.mocked(mock).mockClear(); });

  it("saves the timeline's window and speed while the map takes changes", async () => {
    await show(<Stage />);
    await nudge();
    expect(patchLayer).toHaveBeenCalledExactlyOnceWith("roads", { filters: [{ kind: "timerange", field: "at", min: "2026-01-01T02:24:00", max: null }] }, { skipRefresh: true });
    await act(async () => speed().click());
    expect(patchMap).toHaveBeenCalledExactlyOnceWith({ timeline: { layerId: "roads", field: "at", speed: 2 } });
    expect(all('button[aria-label="Hide timeline"]').length).toBe(1);
  });

  it("lets the timeline move in this page alone once it does not: the map and the cards go with it, and nothing of it is a change", async () => {
    await show(<Stage />); await halt();
    expect(all('button[aria-label="Hide timeline"]').length).toBe(0);
    await nudge();
    const window = { min: "2026-01-01T02:24:00.000", max: null };
    expect(Number(start().getAttribute("aria-valuenow"))).toBe(Date.parse("2026-01-01T02:24:00Z"));
    expect(shown.drawn!.layers[0].filters).toEqual([{ kind: "timerange", field: "at", ...window }]);
    expect(shown.asked).toEqual(window);
    await act(async () => speed().click());
    expect(speed().textContent).toBe("2×");
    expect([patchMap.mock.calls, patchLayer.mock.calls]).toEqual([[], []]);
    expect(shown.unsaved.changes).toEqual([]);
  });

  it("keeps the end of the window nobody moved to its last digit", async () => {
    const whole = { kind: "timerange" as const, field: "at", min: null, max: "2026-01-05T23:59:59.999999" };
    await show(<Stage of={{ ...TIMED, layers: [{ ...ROADS, filters: [whole] }] }} />); await halt();
    await nudge();
    expect(shown.asked).toEqual({ min: "2026-01-01T02:24:00.000", max: whole.max });
    expect(shown.drawn!.layers[0].filters).toEqual([{ ...whole, min: "2026-01-01T02:24:00.000" }]);
  });

  it("still says which dates a closed timeline shows, and neither opens it nor gives the others back", async () => {
    const held = { kind: "timerange" as const, field: "at", min: "2026-01-03T00:00:00", max: null };
    const answers = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => (String(input) === "/api/maps/map" ? Response.json(TIMED) : answers(input, init)));
    await show(<Stage of={{ ...TIMED, timeline: null, layers: [{ ...ROADS, filters: [held] }] }} />);
    const ways = () => ["Open timeline", "Show all dates"].map((words) => all("button").find((one) => one.textContent.trim() === words)!).map((one) => [one.hasAttribute("disabled"), one.getAttribute("data-hint")]);
    expect(ways()).toEqual([[false, null], [false, null]]);
    await halt();
    expect(all('[data-testid="closed-timeline"]')[0].textContent).toContain("Roads shows only dates from 3 Jan 2026.");
    expect(ways()).toEqual([[true, WAITS], [true, WAITS]]);
  });

  it("takes in a legend label that is being typed on the map, and then only shows the legend", async () => {
    await show(<Stage of={aMap({ layers: [aLayer({ id: "roads", name: "Roads", viz: { type: "heatmap", radiusPx: 30, intensity: 1, weightField: null } as never })] })} />);
    await act(async () => all("button").find((one) => one.getAttribute("aria-label")?.startsWith("Edit label"))!.click());
    const field = () => all("input").filter((one) => one.getAttribute("aria-label")?.startsWith("Legend label"));
    await act(async () => field()[0].focus());
    await type(field()[0], "Main roads");
    expect(legend.onLabelEdit).not.toHaveBeenCalled();
    await halt();
    expect(legend.onLabelEdit).toHaveBeenCalledExactlyOnceWith("roads", HEATMAP_KEY, "Main roads");
    expect(field().length).toBe(0);
    expect(all("button").filter((one) => one.getAttribute("aria-label")?.startsWith("Edit label")).length).toBe(0);
  });

  it("keeps a legend label that is being typed when the layer above leaves the legend", async () => {
    const density = { type: "heatmap", radiusPx: 30, intensity: 1, weightField: null } as never;
    const both = (quays: boolean) => <Stage of={aMap({ layers: [aLayer({ id: "roads", name: "Roads", viz: density }), aLayer({ id: "quays", name: "Quays", viz: density, visible: quays })] })} />;
    await show(both(true));
    await act(async () => all("button").find((one) => one.getAttribute("aria-label") === 'Edit label "Density", Roads')!.click());
    const field = () => all("input").filter((one) => one.getAttribute("aria-label") === "Legend label, Roads");
    await act(async () => field()[0].focus());
    await type(field()[0], "Main roads");
    await show(both(false));
    expect(field().map((one) => (one as unknown as HTMLInputElement).value)).toEqual(["Main roads"]);
    await halt();
    expect(legend.onLabelEdit).toHaveBeenCalledExactlyOnceWith("roads", HEATMAP_KEY, "Main roads");
  });
});

describe("the panel", () => {
  const TABS = [{ value: "layers", label: "Layers" }, { value: "widgets", label: "Widgets" }] as never;
  const took = vi.fn();
  function Settings() {
    const [typed, type] = useState("Roads");
    return <CollapsibleSection layerId="roads" name="viz" label="Visualization"><input aria-label="Title" value={typed} onChange={(e) => type(e.target.value)} onBlur={() => took(typed)} /></CollapsibleSection>;
  }
  const panel = () => show(<InspectorCard tabs={TABS} tab="widgets" onTab={nothing} sheet={null}><Settings /></InspectorCard>);
  beforeEach(() => took.mockClear());

  it("says once, over the settings, why they take nothing, and takes in what was being typed", async () => {
    await panel();
    expect(all("[data-map-waits]")).toHaveLength(0);
    await act(async () => all("input")[0].focus());
    await halt();
    expect(all("[data-map-waits]").map((line) => line.textContent)).toEqual([WAITS]);
    expect(all("fieldset")[0].hasAttribute("disabled")).toBe(true);
    expect(took).toHaveBeenCalledExactlyOnceWith("Roads");
  });

  it("still opens and closes a section, by the mouse and by the keys", async () => {
    await panel(); await halt();
    const head = () => all("[aria-expanded]")[0];
    // A real button would be off with the settings.
    expect([head().tagName, head().getAttribute("role"), head().getAttribute("tabindex")]).toEqual(["DIV", "button", "0"]);
    await act(async () => head().click());
    expect([head().getAttribute("aria-expanded"), all("input").length]).toEqual(["false", 0]);
  });
});

it.each<[string, Halt, string]>([
  ["a layer was removed", { kind: "removed", part: { kind: "layer", id: "l" }, name: "Hotspots", by: { kind: "other", name: "Jonas" } }, "Reload the map to change it. Jonas removed the layer “Hotspots”."],
  ["the person may only look", { kind: "ended" }, "You can no longer edit this map."],
  ["the map is gone", { kind: "gone" }, "This map is no longer available."],
])("gives the reason where %s", async (_name, why, says) => {
  await show(<AddLayerTrigger onOpen={nothing} />);
  await halt(why);
  expect(all("button")[0].getAttribute("data-hint")).toBe(says);
});

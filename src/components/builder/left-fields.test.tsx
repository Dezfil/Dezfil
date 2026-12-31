import { act, useEffect, useRef, useState, type ReactNode } from "react";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LISTED from "@/text-fields.json";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { LayerStyle } from "@/lib/style/style";
import { defaultViz } from "@/lib/viz";
import { closePrivateState } from "../auth/private-state";
import { LegendPanel } from "../map/LegendPanel";
import { aLayer, aMap } from "../testing/a-map";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { wire } from "../workflow-canvas/fetch-wire";
import { MapName } from "./BuilderChrome";
import { BuilderPreview } from "./BuilderPreview";
import { LayerList } from "./LayerList";
import { LegendTab } from "./LegendTab";
import type { LayerRenderData } from "./render-data";
import { StylePanel } from "./StylePanel";
import { NOTHING_UNSAVED } from "./unsaved/marks";
import { useBuilderMutations } from "./use-builder-mutations";
import { useLegendLayers } from "./use-legend-layers";
import { useLegendTab } from "./use-legend-tab";
import { useStyleAppearanceCommit } from "./use-style-appearance-commit";

/**
 * Escape in the builder's fields that are saved as they are left, with the
 * builder's own saves behind them. Each goes back to what it sent last, also
 * while that is on its way, and to what was accepted last where the server
 * refused it.
 */
// The rows' drag sorting measures laid-out boxes; the rows render without it.
vi.mock("../widgets/SortableCards", async () => {
  const { Fragment, createElement } = await import("react");
  return { SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => createElement(Fragment, { key: id }, render(id, false))) };
});
// The host lays nothing out, so there is no width to fit the legend to.
vi.mock("../map/legend-fit", async (original) => ({ ...(await original<object>()), fitLegendWidth: () => undefined }));
vi.mock("./publish/draft-choices", () => ({ DraftChoicesProvider: ({ children }: { children: unknown }) => children, useDraft: () => ({}) }));

const by = (range: [number, number]) => ({ attribute: "pop", domain: [1, 100] as [number, number], range });
const drawn = { layerId: "collisions", ok: true, mode: "inline", geometryType: "POINT", featureCount: 1,
  geojson: { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [0, 0] } }] } } as unknown as LayerRenderData;

let page: ReturnType<typeof mountForm>, w: ReturnType<typeof wire>, saves: ReturnType<typeof useBuilderMutations>;
const previewed = vi.fn();
beforeEach(() => {
  page = mountForm();
  Object.assign(HostElement.prototype, { setSelectionRange: () => undefined, getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }) });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.assign(window, { location: { pathname: "/maps/map", origin: "http://instance.test" }, history: { state: null, pushState() {}, back() {} },
    getComputedStyle: () => ({ transform: "", transformOrigin: "" }), setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), Document: class {}, HTMLElement: class {}, SVGElement: class {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  previewed.mockClear();
  w = wire();
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = String(input);
    if (path.includes("/fields/opened")) return Promise.resolve(Response.json({ field: "opened", kind: "time", numeric: false, min: "2024-01-01", max: "2024-12-31", bins: [] }));
    if (path.includes("/fields/")) return Promise.resolve(Response.json({ field: "depth", kind: "numeric", numeric: true, min: 0, max: 100, bins: [] }));
    if (path.includes("/fields")) return Promise.resolve(Response.json({ styling: [{ name: "pop", type: "BIGINT", numeric: true, kind: "number" }],
      filterable: [{ name: "depth", type: "BIGINT", numeric: true, kind: "number" }, { name: "opened", type: "DATE", numeric: false, kind: "time" }], geometryColumns: ["geometry"] }));
    return w.fetch(input, init);
  });
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); for (const each of ["getBoundingClientRect", "setSelectionRange"]) Reflect.deleteProperty(HostElement.prototype, each); });

function Builder({ stored }: { stored: MapWithLayers }) {
  const [map, setMap] = useState<MapWithLayers | null>(stored);
  const rendersRef = useRef({}), versions = useRef<Record<string, number>>({});
  const editor = useBuilderMutations({ mapId: stored.id, map, setMap, rendersRef, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
  const { applyMapResponse, sequence, patchLayer, authoritativeLayersRef } = editor;
  useEffect(() => { saves = editor; });
  useEffect(() => { sequence.accept(stored); applyMapResponse(stored as MapWithLayers & { editRevision: string }, false, Infinity); }, [sequence, applyMapResponse, stored]);
  const commit = useStyleAppearanceCommit({ sequence, authoritativeLayersRef, appearancePreviewVersionRef: versions, clearAppearanceDraft: () => {}, patchLayer });
  const layer = map!.layers[0], nothing = () => {};
  const tab = useLegendTab({ ...editor, setMap });
  const legend = useLegendLayers({ map, sent: editor.sentMap, renders: {}, legendLive: editor.legendLive, appearanceDrafts: {} });
  return (
    <BuilderPreview map={map!} mutations={editor} unsaved={NOTHING_UNSAVED} basemapUrl={null} basemaps={[]}>
      <MapName name={map!.name} waits={null} onRename={(name) => void editor.patchMap({ name })} />
      <LayerList layers={map!.layers} renders={{}} selectedId={null} onSelect={nothing} onToggle={nothing} onDelete={nothing} onDuplicate={nothing} onFit={nothing}
        onEditSource={nothing} onReorder={nothing} stylePanel={() => null} layerDataDownloads={{ start: () => true, active: () => false }}
        onRename={(id, name) => void patchLayer(id, { name })} />
      <LegendTab layers={map!.layers} corner={null} legendOrder={null} onLive={editor.onLegendLive} {...tab} />
      <LegendPanel layers={legend} onLabelEdit={(id, line, label) => void patchLayer(id, { legendLabelsByKey: label === null ? null : { [line]: label } })} />
      <StylePanel layer={layer} render={drawn} onStyle={(style) => void patchLayer(layer.id, { style })}
        onStylePreview={(partial: Partial<LayerStyle>) => previewed(partial)} onStyleCommit={(partial) => commit(layer.id, partial)}
        onTooltip={nothing} onPopup={nothing} onViz={(viz) => void patchLayer(layer.id, { viz })}
        onFilters={async (filters) => (await patchLayer(layer.id, { filters })) !== null} />
    </BuilderPreview>
  );
}
async function open(over: Partial<Layer>) {
  const layer = aLayer(over);
  await page.render(<Builder stored={aMap({ layers: [layer], editRevision: "r0" } as Partial<MapWithLayers>)} />);
  await page.settle();
  return layer;
}
const turn = (work: () => unknown = () => {}) => act(async () => { await work(); await setImmediate(); });
const field = (label: string) => page.all("input").find((each) => each.getAttribute("aria-label") === label)!;
const sent = () => w.pending("PATCH", "/api/layers/collisions");
let revision = 0;
const accept = (layer: Layer) => turn(() => sent()[0].ok({ ...layer, editRevision: `r${revision += 1}` }));
const refuse = () => turn(() => sent()[0].refuse(400, "invalid_request", "Not this one."));
const leave = async (label: string) => { await page.leave(field(label), page.document.body); await turn(); };
/** Another window, an undo or the assistant: the same layer, stored anew. */
const elsewhere = (layer: Layer) => turn(() => saves.applyMapResponse({ ...aMap({ layers: [layer] }), editRevision: `r${revision += 1}` } as MapWithLayers & { editRevision: string }, false, Infinity));

describe("a size by data", () => {
  const MIN = "Point size minimum", MAX = "Point size maximum";
  const ends = () => [field(MIN).value, field(MAX).value];
  const sized = (range: [number, number]) => ({ style: { ...aLayer().style, pointRadiusBy: by(range) } });

  it("is drawn with each letter, saved once as it is left, and taken back as a whole until then", async () => {
    await open(sized([4, 20]));
    await page.typeIn(field(MIN), "1");
    await page.typeIn(field(MIN), "13");
    expect([ends(), previewed.mock.calls.at(-1), sent().length]).toEqual([["13", "20"], [{ pointRadiusBy: by([13, 20]) }], 0]);
    // Past the other end it moves neither: the map is as before the typing.
    await page.typeIn(field(MIN), "130");
    expect([ends(), previewed.mock.calls.at(-1), sent().length]).toEqual([["130", "20"], [{ pointRadiusBy: by([4, 20]) }], 0]);
    expect(await page.pressKey("Escape")).toBe(true);
    expect([ends(), previewed.mock.calls.at(-1)]).toEqual([["4", "20"], [{ pointRadiusBy: by([4, 20]) }]]);
    expect(await page.pressKey("Escape"), "nothing is typed any more").toBe(false);
    await leave(MIN);
    expect(sent()).toHaveLength(0);

    await page.typeIn(field(MAX), "3");
    await page.typeIn(field(MAX), "30");
    expect(ends(), "a first digit does not take the other end with it").toEqual(["4", "30"]);
    expect(page.wrong(field(MAX)), "a first digit is no mistake yet").toBeNull();
    await leave(MAX);
    expect(sent().map((call) => (call.body as { style: LayerStyle }).style.pointRadiusBy)).toEqual([by([4, 30])]);
  });

  it("goes back to the range that was accepted last, wherever it was changed", async () => {
    const layer = await open(sized([4, 20]));
    await page.typeIn(field(MIN), "10");
    await leave(MIN);
    await accept({ ...layer, ...sized([10, 20]) });
    await page.typeIn(field(MIN), "12");
    expect(await page.pressKey("Escape")).toBe(true);
    expect(ends()).toEqual(["10", "20"]);
    // Changed by somebody else while the field is typed in.
    await page.typeIn(field(MIN), "12");
    await elsewhere({ ...layer, ...sized([6, 40]) });
    expect(await page.pressKey("Escape")).toBe(true);
    expect(ends()).toEqual(["6", "40"]);
    // Typed on, it is saved beside the other end as that is by now.
    await page.typeIn(field(MIN), "12");
    await elsewhere({ ...layer, ...sized([6, 50]) });
    expect(ends()).toEqual(["12", "50"]);
    await leave(MIN);
    expect(sent().map((call) => (call.body as { style: LayerStyle }).style.pointRadiusBy)).toEqual([by([12, 50])]);
    await accept({ ...layer, ...sized([12, 50]) });
    // And while nothing is typed: leaving the field puts nothing back.
    await elsewhere({ ...layer, ...sized([7, 40]) });
    expect(ends()).toEqual(["7", "40"]);
    await leave(MIN);
    expect(sent()).toHaveLength(0);
  });

  it("does not go back to a range that was refused", async () => {
    await open(sized([4, 20]));
    await page.typeIn(field(MIN), "10");
    await leave(MIN);
    await refuse();
    expect(ends(), "it stays on the page").toEqual(["10", "20"]);
    await page.typeIn(field(MIN), "12");
    expect(await page.pressKey("Escape")).toBe(true);
    expect(ends()).toEqual(["4", "20"]);
    // Typed again after Escape, it goes on from the range that came back.
    await page.typeIn(field(MIN), "5");
    await leave(MIN);
    expect(sent().map((call) => (call.body as { style: LayerStyle }).style.pointRadiusBy)).toEqual([by([5, 20])]);
  });
});

/** A field that is saved as it is left, and how a person comes to it. */
interface Left {
  /** The component that draws it, as text-fields.json names it. */
  by: string;
  what: string;
  over?: Partial<Layer>;
  /** Its name for a reader. */
  label: string;
  /** Edited in its place: what opens it, by the text that stands there. */
  opens?: (text: string) => HostElement;
  /** What is stored, then typed and left, then typed over that. */
  texts: readonly [stored: string, first: string, second: string];
}
const ink = (n: number) => ({ r: n, g: n, b: n, a: 1 });
const quantile = { type: "quantile" as const, attribute: "pop", palette: "viridis", breaks: [10, 20], colors: [ink(1), ink(2), ink(3)] };
const styled = (over: Partial<LayerStyle>): Partial<Layer> => ({ style: { ...aLayer().style, ...over } });
const FIELDS: readonly Left[] = [
  { by: "builder/LegendTab.tsx :: LegendEditor", what: "the title of a legend", over: { legendTitle: "Start" }, label: "Legend title, Collisions", texts: ["Start", "Alpha", "Beta"] },
  { by: "builder/LegendTab.tsx :: LegendEditor #2", what: "the name of a variable in it", over: { ...styled({ fill: quantile }), legendAttrs: { fill: "Start" } }, label: "fill variable name, Collisions", texts: ["Start", "Alpha", "Beta"] },
  { by: "builder/LegendTab.tsx :: LegendEditor #3", what: "a label in it", over: { ...styled({ fill: quantile }), legendLabelsByKey: { "fill:pop:1/3": "Start" } } as Partial<Layer>, label: "Legend label 1, Collisions", texts: ["Start", "Alpha", "Beta"] },
  { by: "map/LegendPanel.tsx :: InlineLabel", what: "a label typed in the legend on the map", over: { ...styled({ fill: quantile }), legendLabelsByKey: { "fill:pop:1/3": "Start" } } as Partial<Layer>,
    label: "Legend label, Collisions", opens: (text) => page.button(`Edit label "${text}", Collisions`), texts: ["Start", "Alpha", "Beta"] },
  { by: "builder/style-panel/SizeControl.tsx :: SizeControl", what: "the smallest size", over: styled({ pointRadiusBy: by([4, 20]) }), label: "Point size minimum", texts: ["4", "10", "12"] },
  { by: "builder/style-panel/SizeControl.tsx :: SizeControl", what: "the largest size", over: styled({ pointRadiusBy: by([4, 20]) }), label: "Point size maximum", texts: ["20", "30", "40"] },
  { by: "builder/style-panel/size-rows.tsx :: CellSizeRow", what: "the size of the cells", over: { viz: { ...defaultViz("hexbin"), cellKm: 2 } as Layer["viz"] }, label: "Cell size value", texts: ["2 km", "3 km", "5 km"] },
  { by: "builder/style-panel/rows.tsx :: BreakInput", what: "a class boundary", over: styled({ fill: quantile }), label: "Fill class boundary 1", texts: ["10", "12", "14"] },
  { by: "builder/filters/BoundBoxes.tsx :: BoundBoxes", what: "a filter's lowest number", over: { filters: [{ field: "depth", kind: "range", min: 10, max: null }] }, label: "depth minimum", texts: ["10", "25", "40"] },
  { by: "builder/filters/BoundBoxes.tsx :: BoundBoxes", what: "a filter's first day", over: { filters: [{ field: "opened", kind: "timerange", min: "2024-03-01", max: null }] }, label: "opened start", texts: ["1 Mar 2024", "1 May 2024", "1 Jun 2024"] },
  { by: "builder/filters/BoundBoxes.tsx :: BoundBoxes", what: "a filter's last day", over: { filters: [{ field: "opened", kind: "timerange", min: null, max: "2024-09-01" }] }, label: "opened end", texts: ["1 Sep 2024", "1 Aug 2024", "1 Jun 2024"] },
  { by: "builder/LayerList.tsx :: LayerList", what: "the name of a layer", label: "Layer name", opens: () => page.one("button[data-layer-select]"), texts: ["Collisions", "Alpha", "Beta"] },
  { by: "builder/BuilderChrome.tsx :: MapName", what: "the name of the map", label: "Map name", opens: (text) => page.button(text), texts: ["Berlin", "Alpha", "Beta"] },
];

it("walks every field of the builder that is saved as it is left", () => {
  const listed = LISTED.filter(({ id, kept }) => kept === "left" && /components\/(builder|map)\//.test(id)).map(({ id }) => id.replace("src/components/", ""));
  expect([...new Set(FIELDS.map(({ by }) => by))].sort()).toEqual(listed.sort());
});

describe.each(FIELDS)("Escape in $what", ({ label, over = {}, opens, texts: [stored, first, second] }) => {
  const calls = () => w.pending("PATCH", /^\/api\/(layers|maps)\//);
  /** The place as it reads, whether its field is open or not. */
  const reads = (text: string) => (opens ? opens(text).textContent.includes(text) : field(label).value === text) ? text : field(label)?.value;
  const typeInto = async (standing: string, text: string) => {
    if (opens) {
      const door = opens(standing);
      if (door.hasAttribute("data-layer-select")) await act(async () => page.props(door).onDoubleClick!({ currentTarget: door }));
      else await page.press(door);
    }
    await page.typeIn(field(label), text);
  };
  const leaveIt = async () => { if (field(label)) await leave(label); };
  const typeFirst = async () => { await open(over); await typeInto(stored, first); await leaveIt(); expect(calls()).toHaveLength(1); };
  const escape = async () => { expect(await page.pressKey("Escape"), "the key went on to what is around the field").toBe(true); await turn(); };

  it("goes back to what it sent last, though the server has not answered yet", async () => {
    await typeFirst();
    await typeInto(first, second);
    await escape();
    expect(reads(first)).toBe(first);
    // Left before the answer, and once more after it: nothing takes its place.
    await leaveIt();
    expect(calls()).toHaveLength(1);
    const [call] = calls(), layer = saves.serverMapRef.current!.layers[0];
    await turn(() => call.ok(call.path.includes("/maps/") ? { ...saves.serverMapRef.current!, ...call.body as object, editRevision: "stored" } : { ...layer, ...call.body as object, editRevision: "stored" }));
    await page.settle();
    expect([reads(first), calls().length]).toEqual([first, 0]);
    if (!opens) { field(label).focus(); await leaveIt(); }
    expect([reads(first), calls().length]).toEqual([first, 0]);
  });

  it("goes back to what was accepted last where the server refused what it sent, also where that is said during the typing", async () => {
    await typeFirst();
    await typeInto(first, second);
    await turn(() => calls()[0].refuse(400, "invalid_request", "Not this one."));
    expect(field(label).value).toBe(second);
    await escape();
    expect(reads(stored)).toBe(stored);
    await leaveIt();
    await page.settle();
    expect([reads(stored), calls().length, saves.kept], "which is stored already").toEqual([stored, 0, null]);
  });
});

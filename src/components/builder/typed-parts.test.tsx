import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawnMap, type DrawnMap } from "@/lib/test-support/drawn-map";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { LayerField } from "@/lib/layer-fields";
import type { FillPaint, LayerStyle, SizeScale } from "@/lib/style/style";
import { paintLegend } from "@/lib/style/legend";
import { legendLabelsOf, withShownLabels } from "@/lib/style/legend-keys";
import LISTED from "../../text-fields.json";
import { LegendPanel } from "../map/LegendPanel";
import type { HostElement } from "../testing/dom-host";
import { drawingPage, type Beside, type DrawingPage } from "../testing/drawing-page";
import { HeaderChrome } from "./BuilderChrome";
import { FilterSection } from "./FilterSection";
import { LayerList } from "./LayerList";
import { LegendTab } from "./LegendTab";
import { ClassRows } from "./style-panel/ClassRows";
import { SizeControl } from "./style-panel/SizeControl";
import { CellSizeRow } from "./style-panel/size-rows";
import { LayerFields } from "./unsaved/marks";
import { useLegendLayers } from "./use-legend-layers";
import { useLegendTab } from "./use-legend-tab";

/**
 * Two people on one map: Ada has something typed in a field that saves when it
 * is left, Bob saves the map, and Ada's page takes his version without a word,
 * as it does for a shape she draws and after a turn of the assistant. Where
 * Bob changed the same thing, the page stops and lists her text, and leaving
 * the field writes nothing over his. Where he changed something else, or she
 * typed nothing, it goes on. One case for every such field of a map in the
 * list of all fields.
 */

vi.mock("next/navigation", () => ({ usePathname: () => "/maps/m", useRouter: () => ({ push() {}, refresh() {} }) }));
vi.mock("../theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("./export/ExportControl", () => ({ ExportControl: () => null }));
vi.mock("./PublishDoor", () => ({ PublishDoor: () => null }));
vi.mock("./assistant/AssistantDoor", () => ({ AssistantDoor: () => null }));
vi.mock("../map/legend-fit", async (original) => ({ ...(await original<object>()), fitLegendWidth: () => undefined }));
vi.mock("../widgets/SortableCards", async () => {
  const { Fragment, createElement } = await import("react");
  return { SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => createElement(Fragment, { key: id }, render(id, false))) };
});

const color = (r: number) => ({ r, g: 0, b: 0, a: 1 });
const FILL = { type: "quantile", attribute: "pop", palette: "viridis", breaks: [10, 20], colors: [color(1), color(2), color(3)] } as unknown as FillPaint;
const RADIUS: SizeScale = { attribute: "pop", domain: [1, 30], range: [4, 20] };
const FIELDS = [
  { name: "pop", type: "INTEGER", numeric: true, kind: "number" }, { name: "opened", type: "DATE", numeric: false, kind: "time" },
] as LayerField[];
const nothing = () => {};

function Fields({ map, setMap, mutations }: Beside) {
  const { patchMap, patchLayer, truthSeqRef, mapFieldEditedAtRef, legendLive, onLegendLive, history } = mutations;
  const tab = useLegendTab({ patchMap, patchLayer, setMap, truthSeqRef, mapFieldEditedAtRef });
  const legend = useLegendLayers({ map, renders: {}, legendLive, appearanceDrafts: {} });
  const [points, cells] = ["Stations", "Cells"].map((name) => map.layers.find((layer) => layer.sql.includes(`'${name}'`))!);
  const style = (patch: Partial<LayerStyle>) => void patchLayer(points.id, { style: { ...points.style, ...patch } });
  const fill = points.style.fill as FillPaint;
  return <>
    <HeaderChrome map={map} projectId={null} history={history} onUndo={nothing} onRedo={nothing} onRename={(name) => void patchMap({ name })} assistant={{} as never} tools={{} as never}
      onPublishChange={nothing} renders={{}} layerDataDownloads={{} as never} />
    <LayerList layers={map.layers} renders={{}} selectedId={null} onSelect={nothing} onFit={nothing} onReorder={nothing} onToggle={nothing} onDelete={nothing} onDuplicate={nothing} onEditSource={nothing}
      onRename={(id, name) => void patchLayer(id, { name })} stylePanel={() => null} layerDataDownloads={{} as never} />
    <LegendTab layers={[points]} corner={null} legendOrder={null} onLive={onLegendLive} {...tab} />
    <LegendPanel layers={legend.filter(({ id }) => id === points.id)} onLabelEdit={(id, line, value) => tab.onLabels(id, withShownLabels(legendLabelsOf(points), new Map([[line, value]])))} />
    <LayerFields layer={points}>
      <FilterSection layer={points} fields={FIELDS} onFilters={async (filters) => (await patchLayer(points.id, { filters })) !== null} />
      <ClassRows paint={fill} legend={paintLegend(fill)!} channel="Fill" custom disabled={false} field="style.fill" onPaint={(next) => style({ fill: next })} />
      <SizeControl label="Size" field={["style.pointRadius", "style.pointRadiusBy"]} fixed={4} fixedMin={1} fixedMax={50} fixedStep={1} rangeCap={60} scale={points.style.pointRadiusBy ?? undefined} fields={FIELDS} disabled={false}
        defaultRange={[4, 20]} resolveScale={async () => null} onFixed={nothing} onScale={nothing} onScalePreview={nothing}
        onScaleCommit={async (pointRadiusBy) => { style({ pointRadiusBy }); return true; }} />
    </LayerFields>
    <LayerFields layer={cells}>
      <CellSizeRow cellKm={(cells.viz as { cellKm: number }).cellKm} min={0.05} max={200} onChange={nothing} onPreview={nothing}
        onCommit={async (cellKm) => { void patchLayer(cells.id, { viz: { ...cells.viz, cellKm } as Layer["viz"] }); return true; }} />
    </LayerFields>
  </>;
}

let on: DrawnMap, page: DrawingPage;
const map = async () => (await on.call<MapWithLayers>("ada", on.route.map, { id: on.mapId }, "GET")).body;
const layer = async (name: string) => (await map()).layers.find(({ sql }) => sql.includes(`'${name}'`))!;
const patched = async (account: string, name: string | null, body: object) => {
  const id = name === null ? on.mapId : (await layer(name)).id;
  const answer = await on.call(account, name === null ? on.route.map : on.route.layer, { id }, "PATCH", { body, headers: { "X-Edit-Revision": on.revision() } });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const styled = async (patch: Partial<LayerStyle>) => patched("bob", "Stations", { style: { ...(await layer("Stations")).style, ...patch } });

/** By the field in the list, and which one it is where one makes several.
 * Where a field is, how its editor is opened, what is typed, what Bob saves there, and what is stored. */
interface Case { open?: [string, "click" | "dblclick"]; at: string; typed: string; bob: () => Promise<void>; stored: () => Promise<unknown>; his: unknown; hers: unknown; listed: [string, string] }
const filters = async () => (await layer("Stations")).filters as unknown as { field: string; min: unknown; max: unknown }[];
const bobFilters = (patch: Record<string, object>) => async () => patched("bob", "Stations", { filters: (await filters()).map((each) => ({ ...each, ...patch[each.field] })) });
const bound = (field: string, end: "min" | "max") => async () => (await filters()).find((each) => each.field === field)![end];
/** By the field in the list, and by what it stands for where one field stands for more. */
const CASES: Record<string, Case> = {
  "src/components/builder/BuilderChrome.tsx :: MapName": { open: ['button[title="Rename Survey"]', "click"], at: "Map name", typed: "Harbours", bob: () => patched("bob", null, { name: "Ports" }),
    stored: async () => (await map()).name, his: "Ports", hers: "Harbours", listed: ["Map name", "Renamed to “Harbours”."] },
  "src/components/builder/LayerList.tsx :: LayerList": { open: ["[data-layer-select]", "dblclick"], at: "Layer name", typed: "Stops", bob: () => patched("bob", "Stations", { name: "Halts" }),
    stored: async () => (await layer("Stations")).name, his: "Halts", hers: "Stops", listed: ["Stops", "Renamed to “Stops”."] },
  "src/components/builder/LegendTab.tsx :: LegendEditor": { at: "Legend title, Stations", typed: "Mine", bob: () => patched("bob", "Stations", { legendTitle: "His" }),
    stored: async () => (await layer("Stations")).legendTitle, his: "His", hers: "Mine", listed: ["Stations: legend title", "Mine"] },
  "src/components/builder/LegendTab.tsx :: LegendEditor #2": { at: "fill variable name, Stations", typed: "Mine", bob: () => patched("bob", "Stations", { legendAttrs: { fill: "His" } }),
    stored: async () => (await layer("Stations")).legendAttrs, his: { fill: "His" }, hers: { fill: "Mine" }, listed: ["Stations: legend labels", "Mine"] },
  "src/components/builder/LegendTab.tsx :: LegendEditor #3": { at: "Legend label 1, Stations", typed: "Mine", bob: () => patched("bob", "Stations", { legendLabels: ["His"] }),
    stored: async () => (await layer("Stations")).legendLabels?.[0], his: "His", hers: "Mine", listed: ["Stations: legend labels", "Mine"] },
  "src/components/map/LegendPanel.tsx :: InlineLabel": { open: ['button[data-hint="Click to edit"]', "click"], at: "Legend label, Stations", typed: "Mine", bob: () => patched("bob", "Stations", { legendLabels: ["His"] }),
    stored: async () => (await layer("Stations")).legendLabels?.[0], his: "His", hers: "Mine", listed: ["Stations: legend labels", "Mine"] },
  "src/components/builder/filters/BoundBoxes.tsx :: BoundBoxes, lowest number": { at: "pop minimum", typed: "5", bob: bobFilters({ pop: { min: 3 } }), stored: bound("pop", "min"), his: 3, hers: 5, listed: ["Stations: pop minimum", "Typed “5”."] },
  "src/components/builder/filters/BoundBoxes.tsx :: BoundBoxes, highest number": { at: "pop maximum", typed: "25", bob: bobFilters({ pop: { max: 28 } }), stored: bound("pop", "max"), his: 28, hers: 25, listed: ["Stations: pop maximum", "Typed “25”."] },
  "src/components/builder/filters/BoundBoxes.tsx :: BoundBoxes, start date": { at: "opened start", typed: "2024-02-01", bob: bobFilters({ opened: { min: "2024-03-01" } }), stored: bound("opened", "min"), his: "2024-03-01", hers: "2024-02-01", listed: ["Stations: opened start", "Typed “2024-02-01”."] },
  "src/components/builder/filters/BoundBoxes.tsx :: BoundBoxes, end date": { at: "opened end", typed: "2024-11-01", bob: bobFilters({ opened: { max: "2024-10-01" } }), stored: bound("opened", "max"), his: "2024-10-01", hers: "2024-11-01", listed: ["Stations: opened end", "Typed “2024-11-01”."] },
  "src/components/builder/style-panel/rows.tsx :: BreakInput": { at: "Fill class boundary 1", typed: "12", bob: () => styled({ fill: { ...FILL, breaks: [15, 20] } as FillPaint }),
    stored: async () => ((await layer("Stations")).style.fill as unknown as { breaks: number[] }).breaks[0], his: 15, hers: 12, listed: ["Stations: Fill class boundary 1", "Typed “12”."] },
  "src/components/builder/style-panel/SizeControl.tsx :: SizeControl, smallest": { at: "Size minimum", typed: "6", bob: () => styled({ pointRadiusBy: { ...RADIUS, range: [8, 20] } }),
    stored: async () => (await layer("Stations")).style.pointRadiusBy!.range, his: [8, 20], hers: [6, 20], listed: ["Stations: Size minimum", "Typed “6”."] },
  "src/components/builder/style-panel/SizeControl.tsx :: SizeControl, largest": { at: "Size maximum", typed: "30", bob: () => styled({ pointRadiusBy: { ...RADIUS, range: [4, 40] } }),
    stored: async () => (await layer("Stations")).style.pointRadiusBy!.range, his: [4, 40], hers: [4, 30], listed: ["Stations: Size maximum", "Typed “30”."] },
  "src/components/builder/style-panel/size-rows.tsx :: CellSizeRow": { at: "Cell size value", typed: "3 km", bob: async () => patched("bob", "Cells", { viz: { ...(await layer("Cells")).viz, cellKm: 5 } }),
    stored: async () => ((await layer("Cells")).viz as { cellKm: number }).cellKm, his: 5, hers: 3, listed: ["Cells: Cell size value", "Typed “3 km”."] },
};

const field = (name: string) => {
  const found = page.document.querySelectorAll("input").find((each) => each.getAttribute("aria-label") === name);
  if (!found) throw new Error(`no field is called ${name}`);
  return found;
};
type Wired = Record<string, ((event: object) => void) | undefined>;
const wired = (element: HostElement) => (element as unknown as Record<string, Wired>)[Object.keys(element).find((name) => name.startsWith("__reactProps$"))!];
/** What a browser tells of a field: it is entered, typed in, left. */
const enter = async ({ open, at }: Case) => {
  if (open) await page.do(() => wired(page.document.querySelector(open[0])!)[open[1] === "click" ? "onClick" : "onDoubleClick"]!({ detail: 1, currentTarget: page.document.querySelector(open[0]), stopPropagation() {}, preventDefault() {} }));
  await page.do(() => { const element = field(at); element.focus(); wired(element).onFocus?.({ target: Object.assign(element, { select() {}, setSelectionRange() {} }), currentTarget: element }); });
};
const type = ({ at, typed }: Case) => page.do(() => { const element = field(at); element.value = typed; wired(element).onChange!({ target: element, currentTarget: element }); });
const leave = ({ at }: Case) => page.do(() => { const element = field(at); page.document.activeElement = null; wired(element).onBlur!({ target: element, currentTarget: element }); });
/** The two ways the page takes a newer version by itself. */
const WAYS = {
  "a shape she draws": async () => { await page.do(() => page.tool("point")); await page.do(() => page.click([20, 20])); },
  "a turn of the assistant": async () => { await page.do(() => void page.shown.mutations.turn(async () => {}).catch(nothing)); },
};
const losses = () => page.shown.unsaved.changes.map(({ name, facts }) => [name, facts.join(" ")]);

beforeEach(async () => {
  on = await drawnMap();
  const add = async (name: string, more: object) => {
    const sql = `SELECT '${name}' AS of, pop, opened, geom FROM (VALUES (1, DATE '2024-01-01', ST_Point(8, 50)), (15, DATE '2024-06-01', ST_Point(9, 51)), (30, DATE '2024-12-31', ST_Point(10, 52))) t(pop, opened, geom)`;
    const { status, body } = await on.call<Layer>("ada", () => import("@/app/api/maps/[id]/layers/route"), { id: on.mapId }, "POST", { body: { name, sql }, headers: { "X-Edit-Revision": on.revision() } });
    expect(status, JSON.stringify(body)).toBe(201);
    await patched("ada", name, more);
  };
  await add("Cells", { viz: { type: "hexbin", cellKm: 2, aggregate: { fn: "count" } } });
  await add("Stations", { filters: [{ field: "pop", kind: "range", min: 1, max: null }, { field: "opened", kind: "timerange", min: "2024-01-01", max: null }] });
  await patched("ada", "Stations", { style: { ...(await layer("Stations")).style, fill: FILL, pointRadiusBy: RADIUS } });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  page = await drawingPage("ada", on.mapId, Fields, ["header-crumb-slot", "header-actions-left", "header-actions-right"]);
}, 60_000);
afterEach(async () => { page?.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); await on.close(); });

describe("a field that saves when it is left, on a map that somebody else saves", () => {
  it("is one of these, wherever a map has one", () => {
    const elsewhere = ["src/components/OsmPane.tsx", "src/components/PlaceName.tsx", "src/components/settings/", "src/components/workflow-canvas/"];
    expect(LISTED.filter(({ kept, id }) => kept === "left" && !elsewhere.some((place) => id.startsWith(place))).map(({ id }) => id).sort()).toEqual([...new Set(Object.keys(CASES).map((name) => name.split(",")[0]))].sort());
  });

  describe.each(Object.entries(CASES))("%s", (_, one) => {
    it.each(Object.entries(WAYS))("writes nothing over his words after %s", async (_way, takes) => {
      await enter(one); await type(one);
      await one.bob();
      await takes();
      expect(page.shown.mutations.stale, "the page went on").toBe(true);
      expect(losses()).toEqual([one.listed]);
      await leave(one);
      expect(await one.stored()).toEqual(one.his);
    }, 60_000);

    it("goes on where he changed something else, and is saved as it is left", async () => {
      await enter(one); await type(one);
      await patched("bob", null, { legendOrder: (await map()).layers.map(({ id }) => id).reverse() });
      await patched("bob", "Cells", { visible: false });
      await WAYS["a shape she draws"]();
      expect(page.shown.mutations.stale).toBe(false);
      expect(field(one.at).value).toBe(one.typed);
      await leave(one);
      expect(await one.stored()).toEqual(one.hers);
      expect((await layer("Cells")).visible).toBe(false);
    }, 60_000);

    it("holds nothing where nothing was typed in it", async () => {
      await enter(one);
      await one.bob();
      await WAYS["a shape she draws"]();
      expect(page.shown.mutations.stale).toBe(false);
      await leave(one);
      expect(await one.stored()).toEqual(one.his);
    }, 60_000);
  });

  // What a label is stored by names a value of the data, whatever that holds.
  it.each([["the same category", "=No. 5.1/2", true], ["another category", "=St. John", false]])("knows a label by its category, dots and all: he labels %s", async (_, his, stops) => {
    const kind = { type: "categorical", attribute: "of", palette: "set2", map: ["No. 5.1/2", "St. John"].map((value, i) => ({ value, color: color(i) })), other: color(9) } as unknown as FillPaint;
    await styled({ fill: kind });
    await page.do(() => void page.shown.mutations.reload());
    const one = { ...CASES["src/components/builder/LegendTab.tsx :: LegendEditor #3"], hers: { "fill:of:=St. John": "His", "fill:of:=No. 5.1/2": "Mine" } };
    await enter(one); await type(one);
    await patched("bob", "Stations", { legendLabelsByKey: { [`fill:of:${his}`]: "His" } });
    await WAYS["a shape she draws"]();
    expect(page.shown.mutations.stale).toBe(stops);
    expect(losses()).toEqual(stops ? [one.listed] : []);
    await leave(one);
    expect((await layer("Stations")).legendLabelsByKey).toEqual(stops ? { "fill:of:=No. 5.1/2": "His" } : one.hers);
  }, 60_000);
});

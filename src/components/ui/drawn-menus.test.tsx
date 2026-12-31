import { readdirSync, readFileSync } from "node:fs";
import { act, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import shippedModels from "@/lib/assistant/model-catalogue.json";
import { describeModel } from "@/lib/assistant/model-knowledge";
import type { PgConnection } from "@/lib/metadata/connections";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { SearchResponse } from "@/lib/search/contract";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";
import type { MapWidget } from "@/lib/widgets";
import { ModelPicker } from "../builder/assistant/ModelPicker";
import { modelChoice } from "../builder/assistant/model-choice-store";
import { ExportControl } from "../builder/export/ExportControl";
import { LayerRowMenu } from "../builder/layer-row/LayerRowMenu";
import { SearchControl } from "../builder/search/SearchControl";
import { WidgetRowMenu } from "../builder/widget-row/WidgetRowMenu";
import { ConnectionMenu } from "../connections/ConnectionMenu";
import { ExportMenu } from "../ExportMenu";
import { PlaceMenu } from "../map/coordinates-menu";
import type { ProjectRecordWire } from "../projects/home-read";
import { NewInProject } from "../projects/NewInProject";
import { ProjectHeadActs } from "../projects/ProjectHeadActs";
import { ProjectHomeScreen } from "../projects/ProjectHomeScreen";
import { scopeRows, type ProjectScope } from "../scope/model";
import { ScopeFilter } from "../scope/ScopeFilter";
import { ShareDialog } from "../sharing/ShareDialog";
import { SignedIn } from "../sharing/signed-in";
import { ResultsPane } from "../sql/ResultsPane";
import { SnippetsMenu } from "../sql/SnippetsMenu";
import { cssRulesOf, isRead, mayReach, moduleClass, type CssRule } from "../testing/css-rules";
import { HostElement, HostNode, installDomHost } from "../testing/dom-host";
import { dressProblems, isRow, KIT, rowPainters, rulesOutsideTheKit, TICK, type DressExceptions } from "../testing/menu-dress";
import { NARROW_WINDOW } from "../use-narrow-window";
import { WidgetRail } from "../widgets/WidgetRail";
import { InputPicker } from "../workflow-canvas/InputPicker";
import type { PickerOption } from "../workflow-canvas/node-panel-model";
import RECORD from "./drawn-menus.rows.json";

/**
 * Every menu of the app, drawn: each is mounted as its page mounts it,
 * opened from its own trigger, and read off the page as the lines a person
 * gets. The record beside this file holds those lines (the rows with where
 * they lead, the held ones with their reason, the ticks, the counts, the
 * group headings and notes) menu by menu and state by state. It was written
 * before the menus shared one sheet and one row, and it stands apart from
 * how a menu is marked up: a menu that is drawn another way keeps its lines.
 *
 * The second half holds the menus to one look: the sheet, the rows and the
 * lines are the kit's, every row has an icon or none has, and Delete stands
 * last after a line. The host lays nothing out and draws no style, so what
 * is drawn belongs to the browser; here it is who draws it.
 */

const home = vi.hoisted(() => ({ record: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/projects/berlin" }));
vi.mock("../map/FeaturePreviewMap", () => ({ FeaturePreviewMap: () => null }));
vi.mock("../sql/ResultMap", () => ({ ResultMap: () => null }));
vi.mock("../SaveResultAsDataset", () => ({ SaveResultAsDataset: () => null }));
vi.mock("../builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({}) }));
vi.mock("../shell/use-project-name", () => ({ invalidateProjects: () => {} }));
vi.mock("../shell/ProjectCrumbTail", () => ({ ProjectCrumbTail: () => null }));
vi.mock("../shell/PlainCrumbTail", () => ({ PlainCrumbTail: () => null }));
vi.mock("../projects/home-read", async (original) => ({
  ...await original<typeof import("../projects/home-read")>(),
  useProjectHome: () => ({
    state: { status: "ready", value: { record: home.record, maps: [], workflows: [], tables: [], names: new Map(), lastRuns: new Map() } },
    retry: () => {}, refresh: () => {}, confirmMembership: () => {}, beginAction: () => {}, ownsAction: () => {},
    beginSave: () => {}, ownsSave: () => {}, acceptSave: () => {},
  }),
}));

/* ---- what the menus are drawn from ---- */

const nothing = () => {};
const ada = { name: "Ada Okafor", sqlName: "ada" };
const bo = { name: "Bo Lindqvist", sqlName: "bo" };

const connection: PgConnection = {
  id: "city", name: "City warehouse", host: "db.example.test", port: 5432, database: "city", username: "reader", ssl: true,
  sslVerify: true, createdAt: "2026-01-01T00:00:00Z", status: "connected", lastCheckedAt: null, lastCheckError: null,
  serverVersion: null, postgisVersion: null,
};
const layer = (id: string, name: string, viz: string) =>
  ({ id, name, viz: { type: viz }, visible: true, style: { fill: { type: "constant", color: { r: 18, g: 147, b: 154, a: 1 } } } });
const map = {
  id: "map", name: "Survey",
  layers: [layer("stops", "Tram stops", "points"), layer("cells", "Racks per cell", "hexbin")],
} as unknown as MapWithLayers;
const renders = {
  stops: { ok: true, featureCount: 1284, geometryType: "POINT" },
  cells: { ok: true, featureCount: 96, geometryType: "POLYGON" },
} as never;
/** Nothing on its way, or one layer's CSV. */
const resting = { start: () => true, active: () => false };
const busyWith = (layerId: string) => ({ start: () => false, active: (id: string, format: string) => id === layerId && format === "csv" });
const exportControl = (image: boolean, downloads: typeof resting | ReturnType<typeof busyWith>) => (
  <ExportControl map={map} renders={renders} chromeClassName="" onExportImage={() => false} imageExportAvailable={() => image}
    layerDataDownloads={downloads} />
);
const layerMenu = (props: Partial<Parameters<typeof LayerRowMenu>[0]> = {}) => (
  <LayerRowMenu layerId="stops" layerName="Tram stops" onEditSource={nothing} onRename={nothing} onDuplicate={nothing}
    onDelete={nothing} layerDataDownloads={resting} {...props} />
);
const connectionMenu = (snapshotCount: number, showImport = true) => (
  <ConnectionMenu connection={connection} snapshotCount={snapshotCount} showImport={showImport} onDelete={nothing} />
);
const widget = (type: "formula" | "note"): MapWidget => ({
  id: "racks", type, layerId: type === "note" ? null : "stops", title: "Racks", field: null, agg: "count", aggField: null, unit: null,
  note: null, format: null, visible: true,
} as MapWidget);
const picked = [{ widgetId: "racks", kind: "range", min: 1, max: 2 } as const];
const rail = (props: Partial<Parameters<typeof WidgetRail>[0]>, type: "formula" | "note" = "formula") => (
  <WidgetRail widgets={[widget(type)]} values={null} selections={[]} onToggleCategory={nothing} onBrush={nothing} {...props} />
);
const projectHome = (role: "owner" | "editor") => {
  home.record = {
    id: "berlin", name: "Berlin housing study", note: null, createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z",
    role, owner: ada,
  } satisfies ProjectRecordWire;
  return (
    <SignedIn account={role === "owner" ? ada : bo}>
      <ProjectHomeScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} id="berlin" files={role === "owner"} />
    </SignedIn>
  );
};
const headActs = (owns: boolean) => (
  <ProjectHeadActs owns={owns} files exports onAdd={nothing} onExport={nothing} onShare={nothing} onRename={nothing}
    onDelete={nothing} onLeave={nothing} />
);
const projects = [
  { id: "berlin", name: "Berlin housing study", role: "editor" as const, owner: ada },
  { id: "port", name: "Port traffic", role: "owner" as const, owner: bo },
];
const filter = (scope: ProjectScope, more: string[] = []) => (
  <ScopeFilter rows={scopeRows([{ p: "berlin" }, { p: "berlin" }, { p: "port" }, { p: null }, ...more.map((p) => ({ p }))], projects, (m) => (m.p ? [m.p] : []))}
    scope={scope} onPick={nothing} />
);
const share = (
  <SignedIn account={ada}>
    <ShareDialog projectId="berlin" projectName="Berlin housing study" counts={{ maps: 3, workflows: 1, datasets: 5 }} tables={[]}
      onClose={nothing} onTransferred={nothing} />
  </SignedIn>
);
const people = [
  { ...ada, role: "owner", deactivated: false }, { ...bo, role: "editor", deactivated: false },
  { name: "Vic Lund", sqlName: "vic", role: "viewer", deactivated: false },
];
const models = ["gpt-5.6-terra", "gpt-6-astra", "an-unlisted-model"].map((id) => describeModel("openai", id, shippedModels));
const modelPicker = (model: string, effort: string) => {
  modelChoice.set({ model, effort });
  return <ModelPicker models={models} instanceModel="gpt-5.6-terra" disabled={false} />;
};
const results = (mappable: boolean) => (
  <ResultsPane running={null} tab="table" onTab={nothing} draft="SELECT 1" onOpenAsSql={nothing} onRetrySchema={nothing}
    onBackToResult={nothing} onDismissError={nothing} onAddToMap={nothing} proposeName={() => "query_result"} onSaved={nothing} onDownload={async () => {}}
    shown={{
      kind: "result",
      run: {
        sql: "SELECT 1", runId: 1, rowCount: 0, preview: [], previewTruncated: false, runtimeMs: 3,
        columns: [{ name: "geom", type: mappable ? "GEOMETRY" : "INTEGER" }],
      },
    }} />
);
const found: SearchResponse = {
  layers: [],
  values: [{ layerId: "cells", layerName: "Racks per cell", field: "street", value: "Tram Street", point: [13.4, 52.5] }],
  refusedLayers: [{ layerId: "parcels", layerName: "Parcels", error: "Too large.", errorCode: "query_result_too_large" }],
  coordinates: [],
  places: {
    state: "ok", attribution: "© OpenStreetMap contributors",
    results: [{ name: "Tram Museum", context: "Berlin, Germany", lng: 13.4, lat: 52.5 }],
  },
};
const option = (name: string, fact: string, more: Partial<PickerOption> = {}): PickerOption =>
  ({ name, label: name, node: false, reason: null, kind: "point", fact, ...more });
const picker = (
  <InputPicker id="input" name="points" label="Points" current="stops" onPick={nothing} options={{
    accepted: [option("stops", "1,284 rows"), option("near_stops", "node", { node: true, kind: "polygon" })],
    elsewhere: [option("racks", "96 rows")],
    refused: [
      option("roads", "12 rows", { kind: "line", reason: "Points takes points, and roads holds lines." }),
      option("", "not named", { label: "Buffer", node: true, id: "n1", reason: "Buffer’s output has no name yet." }),
    ],
  }} />
);

/* ---- the sixteen, each state with the way into it ---- */

type State = {
  /** What stands on the page. */
  draw: () => ReactElement;
  /** The trigger's name, where the page holds more than one menu. */
  trigger?: string;
  /** Rows pressed once the menu is open, each by its first words. */
  press?: string[];
  /** Typed into the list's own search field. */
  type?: string;
  /** In a window of a phone's size. */
  phone?: true;
};
const MENUS: Record<string, Record<string, State>> = {
  "Dataset Export": {
    "a table with geometry": { draw: () => <ExportMenu name="Tram stops" dataset={{ qualifiedName: "stops" }} spatial /> },
    "a table without geometry": { draw: () => <ExportMenu name="Fares" dataset={{ qualifiedName: "fares" }} spatial={false} /> },
  },
  "Builder Export": {
    "at rest": { draw: () => exportControl(true, resting) },
    "too close to frame": { draw: () => exportControl(false, resting) },
    "its layers open, one file on its way": { draw: () => exportControl(true, busyWith("cells")), press: ["Data"] },
  },
  Project: {
    "one's own": { draw: () => projectHome("owner"), trigger: "More" },
    "shared with one": { draw: () => projectHome("editor"), trigger: "More" },
    "one's own, on a phone": { draw: () => headActs(true), trigger: "More", phone: true },
    "shared with one, on a phone": { draw: () => headActs(false), trigger: "More", phone: true },
  },
  "New in a project": {
    "at rest": { draw: () => <NewInProject busy={false} onMap={nothing} onWorkflow={nothing} onData={nothing} /> },
  },
  Connection: {
    "in the list": { draw: () => connectionMenu(0) },
    "on its page": { draw: () => connectionMenu(0, false) },
    "asked again, nothing depends on it": { draw: () => connectionMenu(0), press: ["Delete"] },
    "asked again, two snapshots depend on it": { draw: () => connectionMenu(2), press: ["Delete"] },
  },
  Layer: {
    "at rest": { draw: () => layerMenu() },
    "its formats open, one on its way": { draw: () => layerMenu({ layerDataDownloads: busyWith("stops") }), press: ["Export data"] },
    "asked again before a copy": { draw: () => layerMenu(), press: ["Duplicate"] },
    "asked again before a delete": { draw: () => layerMenu(), press: ["Delete layer"] },
    "asked again, with widgets on it": { draw: () => layerMenu({ widgets: ["Racks", "Hour of day"] }), press: ["Delete layer"] },
    "a drawn layer, asked again, with a widget on it": { draw: () => layerMenu({ cascade: true, cascadeDataset: "sketch_1", widgets: ["Racks"] }), press: ["Delete layer + dataset"] },
    "a drawn layer": { draw: () => layerMenu({ cascade: true, cascadeDataset: "sketch_1" }) },
    "a drawn layer, asked again": { draw: () => layerMenu({ cascade: true, cascadeDataset: "sketch_1" }), press: ["Delete layer + dataset"] },
    "on a phone": { draw: () => layerMenu(), phone: true },
  },
  Widget: {
    "in the builder": { draw: () => rail({ onOptions: nothing, onDelete: nothing, onClear: nothing }) },
    "in the builder, with a selection": { draw: () => rail({ onOptions: nothing, onDelete: nothing, onClear: nothing, selections: picked }) },
    "a note in the builder": { draw: () => rail({ onOptions: nothing, onDelete: nothing }, "note") },
    "on a published map, with a selection": { draw: () => rail({ onClear: nothing, selections: picked, audience: "reader" }) },
  },
  "Widget row": {
    "a widget": { draw: () => <WidgetRowMenu widget={widget("formula")} onOptions={nothing} onDelete={nothing} /> },
    "a note": { draw: () => <WidgetRowMenu widget={widget("note")} onOptions={nothing} onDelete={nothing} /> },
  },
  "Project filter": {
    "all projects": { draw: () => filter({ kind: "all" }) },
    "one project": { draw: () => filter({ kind: "project", id: "port" }) },
    "not in a project": { draw: () => filter({ kind: "none" }) },
    "in a project the reader is not in": { draw: () => filter({ kind: "unreached" }, ["gone"]) },
  },
  "Role in Share": {
    "an editor": { draw: () => share, trigger: "Bo Lindqvist, Editor" },
    "a viewer": { draw: () => share, trigger: "Vic Lund, Viewer" },
  },
  "Assistant's model": {
    "a model with levels": { draw: () => modelPicker("gpt-6-astra", "xhigh") },
    "a model with none": { draw: () => modelPicker("an-unlisted-model", "default") },
  },
  "SQL snippets": {
    "a table picked": { draw: () => <SnippetsMenu context={{ table: "stops", geometryColumn: "geom" } as never} onPick={nothing} /> },
    "no table picked": { draw: () => <SnippetsMenu context={{ table: null, geometryColumn: null } as never} onPick={nothing} /> },
  },
  "SQL results, Download": {
    "a result with geometry": { draw: () => results(true) },
    "a result without geometry": { draw: () => results(false) },
  },
  "Map search": {
    "a submitted search": { draw: () => <SearchControl mapId="fixture" map={map} onAction={nothing} />, type: "tram" },
  },
  "Workflow input picker": {
    "an input that is set": { draw: () => picker },
    "nothing matches": { draw: () => picker, type: "zzz" },
  },
  "A place on the map": {
    "asked for": { draw: () => <PlaceMenu x={40} y={60} text="13.40495, 52.52001" onClose={nothing} /> },
  },
};

/* ---- the host ---- */

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
const proto = HostElement.prototype as unknown as Record<string, unknown>;
beforeEach(() => {
  host = installDomHost();
  Object.assign(host.window, { innerWidth: 1440, innerHeight: 1000, matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }) });
  Object.assign(host.document.documentElement, { clientWidth: 1440, clientHeight: 1000 });
  proto.getBoundingClientRect = () => ({ top: 200, left: 300, bottom: 224, right: 324, width: 24, height: 24 });
  proto.scrollIntoView = nothing;
  // What a link leaves for an idle moment never comes here.
  vi.stubGlobal("self", { setTimeout: () => 0, clearTimeout: nothing });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (input.startsWith("/api/projects/berlin/people")) return Response.json({ people });
    if (input.startsWith("/api/maps/fixture/search")) return Response.json(found);
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  const slot = host.document.body.appendChild(host.document.createElement("div"));
  slot.setAttribute("id", "header-actions-start");
  root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  modelChoice.resetForTests();
  delete proto.getBoundingClientRect;
  delete proto.scrollIntoView;
  host.uninstall();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** React's own handler on a node: the host fires no input and no key events of its own. */
const handler = (el: HostElement, name: string) =>
  (el as unknown as Record<string, Record<string, (event: unknown) => void>>)[Object.keys(el).find((k) => k.startsWith("__reactProps$"))!][name];
const all = (selector: string) => host.document.querySelectorAll(selector);
const words = (node: HostNode): string[] =>
  node instanceof HostElement ? node.childNodes.flatMap(words) : [node.textContent].filter((t) => t.trim() !== "");
const said = (node: HostNode) => words(node).join(" ").replace(/\s+/g, " ").trim();
/** The open sheet: a menu by its role, a list under a search field by what holds the list. */
const sheet = (): HostElement | null => {
  const menu = all('[role="menu"]')[0];
  if (menu) return menu;
  const list = all('[role="listbox"]')[0];
  return list?.parentElement ?? null;
};

async function open(state: State): Promise<HostElement> {
  if (state.phone) {
    Object.assign(host.document.documentElement, { clientWidth: 390, clientHeight: 844 });
    Object.assign(host.window, { matchMedia: (query: string) => ({ matches: query === NARROW_WINDOW, addEventListener: nothing, removeEventListener: nothing }) });
  }
  await act(async () => root.render(state.draw()));
  await settle();
  const triggers = all("button").filter((b) => b.hasAttribute("aria-haspopup") || b.getAttribute("role") === "combobox");
  const trigger = state.trigger ? triggers.find((b) => b.getAttribute("aria-label") === state.trigger) : triggers[0];
  if (state.trigger && !trigger) throw new Error(`no trigger named ${state.trigger}`);
  if (trigger) await act(async () => trigger.click());
  if (state.type !== undefined) {
    const field = all("input").at(-1)!;
    await act(async () => handler(field, "onChange")({ target: { value: state.type } }));
    // A map search asks for places only once it is submitted.
    if (!trigger) await act(async () => handler(field, "onKeyDown")({ key: "Enter", preventDefault: nothing }));
    await settle();
    await settle();
  }
  for (const name of state.press ?? []) {
    const row = sheet()!.descendants().filter(isRow).find((r) => said(r).startsWith(name));
    if (!row) throw new Error(`no row that starts with ${name}`);
    await act(async () => row.click());
  }
  const drawn = sheet();
  if (!drawn) throw new Error("the menu did not open");
  return drawn;
}

/** The tick a row carries, drawn as the kit's check. A radio row draws one
 * always and says whether it holds; whether it is seen is the browser's to say. */
const ticked = (row: HostElement) =>
  row.querySelectorAll("path").some((p) => p.getAttribute("d") === TICK) && row.getAttribute("aria-checked") !== "false";

/** What the open menu says, line by line. */
function lines(drawn: HostElement): string[] {
  const out: string[] = [];
  const walk = (node: HostNode) => {
    if (!(node instanceof HostElement)) {
      const text = said(node);
      if (text) out.push(`words: ${text}`);
      return;
    }
    if (!isRow(node)) { node.childNodes.forEach(walk); return; }
    const held = node.disabled || node.getAttribute("aria-disabled") === "true";
    const marks = [held && "held", ticked(node) && "ticked", node.getAttribute("aria-expanded") === "true" && "open"].filter(Boolean);
    const title = node.getAttribute("title");
    out.push(`${["row", ...marks].join(", ")}: ${said(node)}${title ? ` (${title})` : ""}${node.hasAttribute("href") ? ` -> ${node.getAttribute("href")}` : ""}`);
  };
  walk(drawn);
  return out;
}

describe("the menus, drawn", () => {
  it("are sixteen", () => {
    expect(Object.keys(MENUS)).toHaveLength(16);
    // Menu by menu, no state is written down that is not drawn, and none is drawn that is not written down.
    const states = (of: Record<string, object>) => Object.entries(of).map(([menu, held]) => [menu, Object.keys(held)]);
    expect(states(RECORD)).toEqual(states(MENUS));
  });

  for (const [menu, states] of Object.entries(MENUS)) {
    it.each(Object.keys(states))(`${menu}: keeps every row, reason, tick and count, %s`, async (state) => {
      expect(lines(await open(states[state]))).toEqual((RECORD as Record<string, Record<string, string[]>>)[menu][state]);
    });
  }
});

/* ---- who draws them ---- */

/** The app's base, which every element stands on and the kit draws over. */
const BASE: Record<string, string> = {
  "src/app/globals.css *": "the reset takes the browser's room off everything",
  "src/app/globals.css a": "a link's ink, over which a row that is a link sets its own",
  "src/app/globals.css a:hover": "the same under the pointer",
  "src/app/globals.css button": "takes the browser's look off a button",
  "src/app/globals.css :focus-visible": "the one focus ring",
  "src/app/globals.css [data-published-view]": "the published page itself, which is no menu",
  "src/app/look.css [data-look-default]": "a picture's own scope, which is no menu",
};
const nameOf = (rule: CssRule) => `${rule.file} ${rule.selector}`;
const EVERY = rulesOutsideTheKit();
const OUTSIDE = EVERY.filter((rule) => !(nameOf(rule) in BASE));

/** Where a menu's rows may break the rule of the icons and of the red row. */
const FORMATS = /^(GeoParquet|GeoJSON|CSV)/;
const EXCEPT: Record<string, (state: string) => DressExceptions> = {
  // A layer's three files are buttons beside its name, not rows of the menu.
  "Builder Export": () => ({ notRows: (row) => FORMATS.test(row.textContent) }),
  // The files a row unfolds stand under it, indented, without an icon.
  Layer: (state) => ({ bare: (row) => FORMATS.test(row.textContent), asksAgain: state.includes("asked again") }),
  Connection: (state) => ({ asksAgain: state.includes("asked again") }),
};

/** What a menu keeps drawing for itself, and why. */
const KEPT: Record<string, Record<string, string>> = {
  "Project filter": {
    "scope/ScopeFilter.module.css .activeRow dresses a row: background": "the picked row stands on green, because its tick alone does not scan in a long list",
  },
  "Workflow input picker": {
    "ui/Field.module.css .box draws a line: border": "a search's box has an edge where it stands alone; in a sheet the field kit takes it away, which the next check holds",
  },
};

/** Every problem of a menu over its states, each named once. */
async function problemsOf(menu: string): Promise<string[]> {
  const found = new Set<string>();
  for (const [state, way] of Object.entries(MENUS[menu])) {
    for (const problem of dressProblems(await open(way), OUTSIDE, EXCEPT[menu]?.(state))) found.add(problem);
    await act(async () => root.render(null));
  }
  return [...found];
}

describe("one sheet and one row", () => {
  it.each(Object.keys(MENUS))("%s is the kit's menu, but for what is named here", async (menu) => {
    expect((await problemsOf(menu)).sort()).toEqual(Object.keys(KEPT[menu] ?? {}).sort());
  });

  it("gives a search in a sheet no edge: the one line under it is the menu kit's", async () => {
    const drawn = await open(MENUS["Workflow input picker"]["an input that is set"]);
    const field = "src/components/ui/Field.module.css";
    const [box, ...more] = drawn.descendants().filter((el) => el.className.split(" ").includes(moduleClass("box", field)));
    expect([more.length, box.getAttribute("data-inner")]).toEqual([0, "true"]);
    expect(EVERY.filter((rule) => rule.file === field && !rule.selector.includes(" ") && rule.selector.startsWith(".box") && /(^|;)\s*border:/.test(rule.body))
      .map((rule) => [rule.selector, /border:\s*([^;]+)/.exec(rule.body)?.[1]])).toEqual([[".box", "1px solid var(--border)"], [".box[data-inner]", "0"]]);
    expect(drawn.descendants().filter((el) => el.getAttribute("role") === "separator")).toHaveLength(1);
  });

  it("reads every rule it goes through: one it cannot read could dress a row unseen", () => {
    expect(EVERY.length).toBeGreaterThan(1000);
    expect(EVERY.filter((rule) => !isRead(rule)).map(nameOf)).toEqual([]);
    const unread = (css: string) => cssRulesOf(css, "src/seed.module.css").filter((rule) => !isRead(rule)).map((rule) => rule.selector);
    // A rule inside another, whichever stands first in it, and one that a condition inside a rule holds.
    expect(unread(".menu { color: var(--fg); &:hover { background: var(--bg-hover); } }")).toEqual(["&:hover"]);
    expect(unread(".menu { .row { background: var(--bg-hover); } color: var(--fg); }")).toEqual([".row"]);
    expect(unread(".row { @media (hover: hover) { background: var(--bg-hover); } }")).toEqual([".row"]);
    expect(unread("@media (hover: hover) { .row { background: var(--bg-hover); } }")).toEqual([]);
  });

  it("stands on the app's base, and on no more of it than is named here", async () => {
    const reached = new Set<string>();
    for (const [menu, state] of [["Dataset Export", "a table with geometry"], ["Layer", "at rest"]] as const) {
      const drawn = await open(MENUS[menu][state]);
      for (const el of [drawn, ...drawn.descendants()]) for (const rule of EVERY) if (mayReach(rule, el)) reached.add(nameOf(rule));
      await act(async () => root.render(null));
    }
    expect(Object.keys(BASE).filter((name) => !reached.has(name))).toEqual([]);
  });

  it("keeps a row's inks and ground in the kit: no stylesheet sets them past the row", () => {
    expect(rowPainters(EVERY)).toEqual([]);
    expect(rowPainters(cssRulesOf(".menu { --row-ground: var(--bg-hover); }\n.quiet { --row-gap: 4px; }", "src/seed.module.css"))).toEqual(["src/seed.module.css .menu"]);
  });

  /* A menu of a test's own: the kit's sheet, two rows with an icon, the line and Delete, each part open to a seed. */
  const OWN = "src/components/seed.module.css";
  const of = (names: string) => names.split(" ").map((name) => (name.startsWith("own-") ? moduleClass(name.slice(4), OWN) : moduleClass(name, KIT))).join(" ");
  const icon = <svg><path d="M3 6h18" /></svg>;
  async function seeded(css: string, { file = OWN, sheet: sheetClass = "sheet", row = "item", rule = <span role="separator" className={of("line")} />, second = icon as ReactNode } = {}) {
    await act(async () => root.render(
      <span role="menu" className={of(sheetClass)}>
        <button role="menuitem" className={of(row)}>{icon}Rename</button>
        <button role="menuitem" className={of(row)}>{second}Copy</button>
        {rule}
        <button role="menuitem" className={of(row)} data-danger>{icon}Delete</button>
      </span>,
    ));
    return dressProblems(sheet()!, cssRulesOf(css, file));
  }

  it("passes a menu that is the kit's, and rules that reach nothing in it", async () => {
    expect(await seeded(".menu { min-width: 200px; }\n.item:hover { background: var(--bg-hover); }", { sheet: "sheet own-menu" })).toEqual([]);
  });

  it("fails on a second sheet", async () => {
    expect(await seeded(".menu { background: var(--surface-menu-fill); box-shadow: var(--surface-menu-shadow); }", { sheet: "own-menu" })).toEqual([
      "the sheet is not the kit's", "seed.module.css .menu dresses the sheet: background, box-shadow",
    ]);
  });

  it("fails on a grey highlight, from the row's own class or from its place in the sheet", async () => {
    expect(await seeded(".row:hover { background: var(--bg-hover); }", { row: "item own-row" }))
      .toEqual(["seed.module.css .row:hover dresses a row: background"]);
    expect(await seeded('.menu :is(a, button):focus-visible, .menu > [role="menuitem"][data-active] { background: var(--bg-hover); }', { sheet: "sheet own-menu" })).toEqual([
      "seed.module.css .menu :is(a, button):focus-visible dresses a row: background",
      'seed.module.css .menu > [role="menuitem"][data-active] dresses a row: background',
    ]);
  });

  it("fails on the two highlights the filter and the picker once drew for themselves", async () => {
    expect(await seeded('.menu [role="menuitem"]:hover { background: var(--accent-dim); color: var(--accent); }', { sheet: "sheet own-menu" }))
      .toEqual(['seed.module.css .menu [role="menuitem"]:hover dresses a row: background, color']);
    expect(await seeded(".row[data-active] { background: var(--bg-hover); }", { row: "item own-row" }))
      .toEqual(["seed.module.css .row[data-active] dresses a row: background"]);
  });

  it("fails on a highlight by the row's role, in either kind of quotes, and in a stylesheet of the whole app", async () => {
    expect(await seeded(".menu [role='menuitem']:hover { background: var(--bg-hover); }", { sheet: "sheet own-menu" }))
      .toEqual(['seed.module.css .menu [role="menuitem"]:hover dresses a row: background']);
    expect(await seeded('.menu [role="menu"] { background: var(--bg-hover); } [role="menuitem"]:hover { background: var(--bg-hover); }', { file: "src/app/globals.css" }))
      .toEqual(['src/app/globals.css [role="menuitem"]:hover dresses a row: background']);
  });

  it("fails on the kit's own line in another tone or with another room", async () => {
    expect(await seeded('.menu [role="separator"] { border-color: var(--border); margin: 0; }', { sheet: "sheet own-menu" }))
      .toEqual(['seed.module.css .menu [role="separator"] dresses the line: border-color, margin']);
  });

  it("fails on a line in the old tone, drawn as an edge or as a thin box", async () => {
    expect(await seeded(".rule { border-top: 1px solid var(--border); }", { rule: <hr className={of("own-rule")} /> })).toEqual([
      "it draws a line that is not the kit's", "seed.module.css .rule draws a line: border-top", "Delete is red with no line above it",
    ]);
    expect(await seeded(".rule { height: 1px; background: var(--border); }", { rule: <div className={of("own-rule")} /> })).toEqual([
      "seed.module.css .rule draws a line: height", "Delete is red with no line above it",
    ]);
  });

  it("fails on a trash row without a line, and on an icon only some rows have", async () => {
    expect(await seeded("", { rule: <></> })).toEqual(["Delete is red with no line above it"]);
    expect(await seeded("", { second: null })).toEqual(["icons on only some rows: none on Copy"]);
  });
});

/* ---- where they are ---- */

/** Every file that opens a menu or a list, with how many it opens. The
 * sixteen, and the list that answers a form's field and is none of them. */
const OPENERS: Record<string, { opens: number; menu: string }> = {
  "ExportMenu.tsx": { opens: 1, menu: "Dataset Export" },
  "builder/export/ExportControl.tsx": { opens: 1, menu: "Builder Export" },
  "projects/ProjectHeadActs.tsx": { opens: 1, menu: "Project" },
  "projects/NewInProject.tsx": { opens: 1, menu: "New in a project" },
  "connections/ConnectionMenu.tsx": { opens: 1, menu: "Connection" },
  "builder/layer-row/LayerRowMenu.tsx": { opens: 1, menu: "Layer" },
  "widgets/WidgetRail.tsx": { opens: 1, menu: "Widget" },
  "builder/widget-row/WidgetRowMenu.tsx": { opens: 1, menu: "Widget row" },
  "scope/ScopeFilter.tsx": { opens: 1, menu: "Project filter" },
  "sharing/ShareDialog.tsx": { opens: 2, menu: "Role in Share" },
  "builder/assistant/ModelMenu.tsx": { opens: 1, menu: "Assistant's model" },
  "sql/SnippetsMenu.tsx": { opens: 1, menu: "SQL snippets" },
  "sql/ResultsPane.tsx": { opens: 1, menu: "SQL results, Download" },
  "builder/search/SearchControl.tsx": { opens: 1, menu: "Map search" },
  "workflow-canvas/InputPicker.tsx": { opens: 1, menu: "Workflow input picker" },
  "map/coordinates-menu.tsx": { opens: 1, menu: "A place on the map" },
};

/** How many menus and lists a file's text opens. */
const opensIn = (text: string) => text.match(/<Menu(?=[\s>])|role=(\{\s*)?["'`](menu|listbox)["'`]/g)?.length ?? 0;

it("no menu stands outside the sixteen", () => {
  const found: Record<string, number> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const at = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(at);
      else if (/\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) && at !== "src/components/ui/Menu.tsx") {
        const opens = opensIn(readFileSync(at, "utf8"));
        if (opens) found[at.replace("src/components/", "")] = opens;
      }
    }
  };
  walk("src");
  // Seeded: a role is one in quotes of any kind, in braces or not.
  expect([`<ul role="listbox">`, `<div role={'menu'}>`, "<div role={ `menu` }>", `<MenuRow role="menuitem">`].map(opensIn)).toEqual([1, 1, 1, 0]);
  // Share's second list holds the people a search finds: it answers the field above it.
  expect(found).toEqual(Object.fromEntries(Object.entries(OPENERS).map(([file, { opens }]) => [file, opens])));
  expect(Object.values(OPENERS).map(({ menu }) => menu).sort()).toEqual(Object.keys(MENUS).sort());
});

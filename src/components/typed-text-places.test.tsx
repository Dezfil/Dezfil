import { act, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportImageDefinition } from "@/lib/export/image-definition";
import type { LayerField } from "@/lib/layer-fields";
import type { LayerFilter } from "@/lib/viz";
import { closePrivateState } from "./auth/private-state";
import { mountForm } from "./testing/field-host";
import { aLayer } from "./testing/a-map";
import { FilterSection } from "./builder/FilterSection";
import { LegendTab } from "./builder/LegendTab";
import { OperationPicker } from "./builder/drawer/OperationPicker";
import { TablePicker } from "./builder/drawer/TablePicker";
import { CatalogTableBrowser } from "./builder/add-layer/CatalogTableBrowser";
import { ExportOptionsRail } from "./builder/export/ExportOptionsRail";
import { BreakInput } from "./builder/style-panel/rows";
import { CellSizeRow } from "./builder/style-panel/size-rows";
import { SizeControl } from "./builder/style-panel/SizeControl";
import { emptyDraft, nextDraft, type Draft } from "./builder/widget-editor/draft";
import { WidgetDraftEditor } from "./builder/widget-editor/WidgetDraftEditor";
import { ProjectCrumbTail } from "./shell/ProjectCrumbTail";
import { CrumbName } from "./WorkflowScreen";
import type { TableListing } from "./api";

/**
 * Escape in the fields where typed text used to stay and be saved later, or
 * to close the window around it: each is mounted as the app mounts it, typed
 * in, and left after Escape. `saved` holds what the place would send.
 */
vi.mock("./widgets/SortableCards", async () => {
  const { Fragment, createElement } = await import("react");
  return { SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => createElement(Fragment, { key: id }, render(id, false))) };
});

let page: ReturnType<typeof mountForm>;
const saved = vi.fn();
beforeEach(() => {
  page = mountForm();
  saved.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (input: string) => Response.json(String(input).includes("stats")
    ? { field: "opened", kind: "time", numeric: false, min: "2024-01-01", max: "2024-12-31", bins: [] }
    : { recipes: [] })));
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

const fieldNamed = (label: string) => {
  const found = [...page.all("input"), ...page.all("textarea")].find((each) => each.getAttribute("aria-label") === label);
  if (!found) throw new Error(`no field is called ${label}`);
  return found;
};
/** A field whose name stands in the label around it. */
const fieldUnder = (words: string) => page.all("label").find((label) => label.textContent.startsWith(words))!.descendants()
  .find((each) => each.tagName === "INPUT" || each.tagName === "TEXTAREA")!;

/** Type, press Escape, leave the field. The key has to be taken: nothing around the field may close. */
async function takeBack(find: () => ReturnType<typeof fieldNamed>, typed: string) {
  await page.typeIn(find(), typed);
  expect(find().value).toBe(typed);
  expect(await page.pressKey("Escape"), "the key went on to the window around the field").toBe(true);
  const back = find().value;
  await page.leave(find(), page.document.body);
  await page.settle();
  return back;
}
const next = () => page.pressKey("Escape");

describe("Escape in the builder's fields", () => {
  it("a class boundary", async () => {
    await page.render(<BreakInput value={1200.5} disabled={false} name="Boundary 1" refusalId="why" onCommit={saved} />);
    expect(await takeBack(() => fieldNamed("Boundary 1"), "6")).toBe("1,200.5");
    // Its row hears the stored boundary, which it does not save, and drops a reason.
    expect(new Set(saved.mock.calls.flat())).toEqual(new Set([1200.5]));
  });

  it("the cell size", async () => {
    await page.render(<CellSizeRow cellKm={1.2345} min={0.05} max={200} onChange={saved} />);
    expect(await takeBack(() => fieldNamed("Cell size value"), "800 m")).toBe("1.23 km");
    expect(saved).not.toHaveBeenCalled();
  });

  /** A size as the panel has it: drawn while it is typed, saved when left. */
  function Sizes({ drawn }: { drawn: (range: [number, number]) => void }) {
    const [scale, setScale] = useState({ attribute: "pop", domain: [1, 100] as [number, number], range: [4, 20] as [number, number] });
    return <SizeControl label="Size" field={["style.pointRadius", "style.pointRadiusBy"]} fixed={4} fixedMin={1} fixedMax={50} fixedStep={1} rangeCap={60} scale={scale} fields={[]} disabled={false}
      defaultRange={[4, 20]} resolveScale={async () => null} onFixed={() => {}} onScale={(given) => { saved(given.range); }}
      onScalePreview={(given) => drawn(given.range)} onScaleCommit={async (given) => { saved(given.range); setScale(given as typeof scale); return true; }} />;
  }
  const ends = () => [fieldNamed("Size minimum").value, fieldNamed("Size maximum").value];

  it("a size by data, which the map draws while it is typed", async () => {
    const drawn = vi.fn();
    await page.render(<Sizes drawn={drawn} />);
    expect(await takeBack(() => fieldNamed("Size maximum"), "45")).toBe("20");
    expect(drawn.mock.calls).toEqual([[[4, 45]], [[4, 20]]]);
    expect(saved).not.toHaveBeenCalled();
  });

  it("a size typed past the other end, which moves neither", async () => {
    const drawn = vi.fn();
    await page.render(<Sizes drawn={drawn} />);
    await page.typeIn(fieldNamed("Size minimum"), "30");
    expect(ends()).toEqual(["30", "20"]);
    expect(await next(), "the refused text went on to the window").toBe(true);
    expect(ends()).toEqual(["4", "20"]);
    expect(await next(), "nothing is typed any more").toBe(false);
    await page.leave(fieldNamed("Size minimum"), page.document.body);
    expect([drawn.mock.calls, saved.mock.calls]).toEqual([[], []]);
  });

  it.each([
    ["number", { name: "depth", type: "BIGINT", numeric: true, kind: "number" }, { field: "depth", kind: "range", min: 10, max: null }, "depth minimum", "10", { min: 25 }, "25", "40"],
    ["date", { name: "opened", type: "DATE", numeric: false, kind: "time" }, { field: "opened", kind: "timerange", min: "2024-03-01", max: null }, "opened start", "1 Mar 2024", { min: "2024-05-01" }, "1 May 2024", "2024-06-01"],
  ])("a filter's %s goes back to the one that was saved last, wherever that was changed", async (kind, field, first, label, before, change, after, typed) => {
    if (kind === "number") vi.stubGlobal("fetch", vi.fn(async () => Response.json({ field: "depth", kind: "numeric", numeric: true, min: 0, max: 100, bins: [] })));
    let elsewhere: () => void = () => {};
    function Section() {
      const [filters, setFilters] = useState<LayerFilter[]>([first as LayerFilter]);
      elsewhere = () => setFilters([{ ...first, ...change } as LayerFilter]);
      return <FilterSection layer={aLayer({ filters })} fields={[field as LayerField]} onFilters={async (given) => { saved(given[0]); return true; }} />;
    }
    await page.render(<Section />);
    await page.settle();
    expect(fieldNamed(label).value).toBe(before);
    await page.typeIn(fieldNamed(label), typed);
    // An undo, the assistant or another window: what is typed stays, and
    // Escape gives the bound that is stored by now.
    await act(async () => elsewhere());
    await page.settle();
    expect(fieldNamed(label).value).toBe(typed);
    expect(await next()).toBe(true);
    expect(fieldNamed(label).value).toBe(after);
    expect(await next(), "nothing is typed any more").toBe(false);
    expect(await takeBack(() => fieldNamed(label), typed)).toBe(after);
  });

  it("the dates of a filter", async () => {
    const opened = { name: "opened", type: "DATE", numeric: false, kind: "time" } as LayerField;
    const first: LayerFilter = { field: "opened", kind: "timerange", min: "2024-03-01", max: null };
    function Section() {
      const [filters, setFilters] = useState<LayerFilter[]>([first]);
      return <FilterSection layer={aLayer({ filters })} fields={[opened]} onFilters={async (given) => { saved(given[0]); setFilters(given); return true; }} />;
    }
    await page.render(<Section />);
    await page.settle();
    expect(await takeBack(() => fieldNamed("opened start"), "2024-06-01")).toBe("1 Mar 2024");
    expect(await takeBack(() => fieldNamed("opened end"), "2024-09-01")).toBe("");
    for (const [filter] of saved.mock.calls) expect(filter).toEqual(first);
  });

  it("the search for a field to filter by, with the list it stands in", async () => {
    await page.render(<FilterSection layer={aLayer({ filters: [] })} fields={[{ name: "type", type: "VARCHAR", numeric: false, kind: "text" } as LayerField]} onFilters={async () => true} />);
    await page.settle();
    await page.press(page.button("+ Add filter"));
    await page.typeIn(fieldNamed("Search fields"), "ty");
    expect(await next()).toBe(true);
    expect(page.all('input[aria-label="Search fields"]')).toEqual([]);
  });

  it("the texts of the legend, on the map as in the tab", async () => {
    const live = vi.fn();
    const layer = aLayer({ id: "a", name: "Harbours", legendTitle: "Stored title", inLegend: true });
    await page.render(<LegendTab layers={[layer]} corner={null} legendOrder={null} focus={null} onLive={live} onTitle={saved} onLabels={saved} onAttrs={saved}
      onCorner={() => {}} onToggle={() => {}} onReorder={() => {}} onResetOrder={() => {}} />);
    const title = () => fieldNamed("Legend title, Harbours");
    expect(await takeBack(title, "TIPPFEHLER")).toBe("Stored title");
    expect(live.mock.calls.at(-1)?.[1]).toEqual({ legendTitle: "Stored title" });
    expect(saved).not.toHaveBeenCalled();
  });

  it("the texts of a widget, and its title goes on following the field", async () => {
    let now: Draft;
    function Editor() {
      const [draft, setDraft] = useState<Draft>(nextDraft(emptyDraft(), { type: "formula" }, "a"));
      now = draft;
      return <WidgetDraftEditor draft={draft} valid layers={[]} categoryFields={[]} numericFields={[]} fieldsKnown onCancel={() => {}} save={saved}
        patchDraft={(patch) => setDraft((d) => nextDraft(d, patch, "a"))} />;
    }
    await page.render(<Editor />);
    const suggested = now!.title;
    expect(await takeBack(() => fieldUnder("Title"), "My count")).toBe(suggested);
    expect(now!.titled).toBe(false);
    expect(await takeBack(() => fieldUnder("Unit"), "km/h")).toBe("");
    expect(now!.unit).toBeNull();
    expect(await takeBack(() => fieldUnder("Note"), "All of them")).toBe("");
  });

  it("the title of an exported image", async () => {
    function Rail() {
      const [def, setDef] = useState<ExportImageDefinition>({ size: { width: 1920, height: 1440 }, title: null, legend: { visible: false, corner: "bottom-left", size: "m" }, widgets: [] } as unknown as ExportImageDefinition);
      const props = { def, setDef, aspect: "4:3", onAspect() {}, onWidth() {}, onLegendCorner: (d: ExportImageDefinition) => d, aspectLabel: "4:3", mapStep: "m", onMapStep() {}, mapStepReasons: {}, legendPresent: false, widgets: [], basemapKind: "vector" };
      return <ExportOptionsRail {...(props as unknown as Parameters<typeof ExportOptionsRail>[0])} />;
    }
    await page.render(<Rail />);
    expect(await takeBack(() => fieldNamed("Image title"), "Harbours of 2024")).toBe("");
    // Enter keeps nothing here, so the title from before still comes back.
    await page.typeIn(fieldNamed("Image title"), "Harbours of 2025");
    await page.pressKey("Enter");
    expect(await next()).toBe(true);
    expect(fieldNamed("Image title").value).toBe("");
    expect(await next()).toBe(false);
  });
});

describe("Escape in a search", () => {
  const tables = [{ id: "t", name: "harbours", qualifiedName: "harbours", rowCount: 3, geometryColumn: "geom", geometryType: "POINT", projectIds: [], createdAt: "2026-01-01T00:00:00Z", source: "upload", owner: { name: "Ada", sqlName: "ada" } }] as unknown as TableListing[];

  it("of the tools empties it", async () => {
    await page.render(<OperationPicker operations={[]} error={null} onPick={() => {}} />);
    expect(await takeBack(() => fieldNamed("Search operations"), "buffer")).toBe("");
    fieldNamed("Search operations").focus();
    expect(await next(), "an empty search keeps the panel open").toBe(false);
  });

  it("of a tool's tables closes the open list first", async () => {
    await page.render(<TablePicker tables={tables} recipes={[]} accepts={["point"]} value={null} onPick={() => {}} label="Layer" />);
    const search = () => fieldNamed("Search tables for Layer");
    await page.press(search());
    await page.typeIn(search(), "har");
    expect(await next()).toBe(true);
    expect([page.all("[data-table-rows]").length, search().value]).toEqual([0, "har"]);
    expect(await next()).toBe(true);
    expect(search().value).toBe("");
    expect(await next()).toBe(false);
  });

  it("of the tables in Add layer empties it", async () => {
    const listing = { world: { projects: [], all: tables }, worldError: null, offered: tables, offeredError: null, scope: { kind: "all" as const }, onScope() {}, onRetry() {} };
    await page.render(<CatalogTableBrowser listing={listing as never} selected={null} onPick={() => {}} onUpload={() => {}} />);
    await page.settle();
    expect(await takeBack(() => fieldNamed("Search tables"), "har")).toBe("");
  });
});

describe("Escape in a name edited in its place", () => {
  it.each([
    ["a workflow", "Workflow name", () => <CrumbName name="Ferries" onRename={saved} />],
    ["a project", "Project name", () => <ProjectCrumbTail projectId="p" name="Ferries" onRename={saved} />],
  ])("of %s shows the old name again and keeps the key", async (_what, label, node) => {
    const slot = page.document.createElement("div");
    slot.setAttribute("id", "header-crumb-slot");
    page.document.body.appendChild(slot);
    await page.render(node());
    await page.press(page.button("Ferries"));
    await page.typeIn(fieldNamed(label), "Boats");
    expect(await next()).toBe(true);
    expect(page.button("Ferries")).toBeTruthy();
    expect(saved).not.toHaveBeenCalled();
  });
});

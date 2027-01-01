import { describe, expect, it } from "vitest";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { LayerViz } from "@/lib/viz";
import type { MapWidget } from "@/lib/widgets";
import { aLayer, aMap } from "../../testing/a-map";
import { panelSections, styleChanges, vizChanges } from "./layer-fields";
import { layerFieldChanges, mapChanges, refusedWords, stillHere, typedNameChange, type HeldMap } from "./map-changes";

const after = (held: Partial<MapWithLayers>, rest: Partial<HeldMap> = {}) => mapChanges({ saved: aMap(), held: aMap(held), typed: {}, open: null, ...rest });
const afterLayer = (over: Partial<Layer>, rest: Partial<HeldMap> = {}) => after({ layers: [aLayer(over)] }, rest);
const rows = (changes: ReturnType<typeof mapChanges>) => changes.map((c) => [c.name, c.facts.join(" ")]);
const widget = (over: Partial<MapWidget> = {}): MapWidget => ({
  id: "w", type: "formula", layerId: "collisions", title: "Collisions by hour", field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true, ...over,
});

describe("what a reload would drop", () => {
  it("is nothing on a map that is as the server has it", () => {
    expect(after({})).toEqual([]);
    // The place and zoom, and who changed it when, are not a person's edits.
    expect(after({ viewport: { lng: 1, lat: 1, zoom: 3 }, updatedAt: "later" })).toEqual([]);
    expect(mapChanges({ saved: null, held: aMap(), typed: {}, open: null })).toEqual([]);
  });

  it("names a layer's changes one by one, with the text to copy", () => {
    const style = aLayer().style;
    const changes = afterLayer({
      sql: "\n  SELECT *\nFROM lane_gaps", legendTitle: "Crashes", legendLabelsByKey: { "fill:n:1/3": "Few", "fill:n:3/3": "Many" },
      style: { ...style, pointRadius: 6, opacity: 0.9, fill: { type: "constant", color: { r: 1, g: 2, b: 3, a: 1 } } },
      visible: false, tooltip: ["a"],
    });
    expect(rows(changes)).toEqual([
      ["Collisions: SQL", "SELECT *"],
      ["Collisions: legend title", "Crashes"],
      ["Collisions: legend labels", "Few, Many"],
      ["Collisions: style", "Fill color changed, point size 4 to 6, layer opacity 1 to 0.9."],
      ["Collisions", "Hidden on the map. Tooltip changed."],
    ]);
    expect(changes.map((c) => [c.copyLabel, c.copy])).toEqual([
      ["Copy SQL", "\n  SELECT *\nFROM lane_gaps"], ["Copy title", "Crashes"], [undefined, "Few\nMany"], [undefined, undefined], [undefined, undefined],
    ]);
  });

  it("counts legend text that is still being typed", () => {
    expect(rows(after({}, { typed: { collisions: { legendTitle: "Cra" } } }))).toEqual([["Collisions: legend title", "Cra"]]);
    expect(rows(after({}, { typed: { collisions: { legendLabelsByKey: { "fill:kind:=bus": "Buses" } } } }))).toEqual([["Collisions: legend labels", "Buses"]]);
    expect(rows(after({}, { typed: { collisions: { legendAttrs: { fill: "Kind of trip" } } } }))).toEqual([["Collisions: legend labels", "Kind of trip"]]);
    expect(after({}, { typed: { collisions: { legendTitle: undefined, legendLabelsByKey: null } } })).toEqual([]);
  });

  it("finds a layer hidden and taken off the legend in both tabs", () => {
    expect(afterLayer({ visible: false, inLegend: false }).map((c) => [c.tab, c.name, c.facts.join(" "), c.layerId])).toEqual([
      ["legend", "Collisions: legend", "Taken off the legend.", "collisions"], ["layers", "Collisions", "Hidden on the map.", "collisions"],
    ]);
  });

  it("says what a layer is drawn as, in place of every setting that goes with it", () => {
    const cells: LayerViz = { type: "hexbin", cellKm: 1.2, aggregate: { fn: "count" } };
    expect(rows(afterLayer({ viz: cells }))).toEqual([["Collisions: style", "Drawn as Hex bins instead of Points."]]);
  });

  it("offers every text that is typed in a widget, and says for which kind where that is not the shown one", () => {
    const was = widget({ id: "n", type: "note", layerId: null, title: "About", note: "Old" });
    const number = widget({ id: "n", title: "About" });
    const open = (shown: MapWidget, others: MapWidget[]) => mapChanges({ saved: aMap({ widgets: [was] }), held: aMap({ widgets: [was] }), typed: {}, open: [{ ...shown, others }] })
      .map((c) => [c.name, c.facts.join(" "), c.copy]);
    expect(open(number, [{ ...was, note: "First line\nand more" }]))
      .toEqual([["Widget About", "Changed.", undefined], ["Widget About", "Typed for Note: “First line”.", "First line\nand more"]]);
    // Two texts of one kind go together, and the shown kind's own unit counts too.
    expect(open({ ...was, note: "New" }, [{ ...number, unit: "bridges", note: "by the city" }]))
      .toEqual([["Note About", "Changed.", "New"], ["Note About", "Typed for Number: “bridges”, “by the city”.", "bridges\nby the city"]]);
    expect(open({ ...number, unit: "bridges", note: "by the city" }, [])).toEqual([["Widget About", "Changed.", "bridges\nby the city"]]);
    // Nothing else is changed: the text alone is what would be lost.
    expect(open(was, [{ ...number, unit: "bridges" }])).toEqual([["Note About", "Typed for Number: “bridges”.", "bridges"]]);
    expect(open(was, [{ ...number, type: "category", field: "district" }])).toEqual([["Note About", "Settings chosen for Categories.", undefined]]);
    // What the server has is not lost with the page.
    expect(open(number, [was])).toEqual([["Widget About", "Changed.", undefined]]);
  });

  it("offers what was typed for a widget that is deleted here, beside the deletion", () => {
    const was = widget({ id: "n", type: "note", layerId: null, title: "About", note: "Old" }), number = { ...was, type: "formula" as const, layerId: "collisions", note: null };
    const gone = (typed: MapWidget, others: MapWidget[] = []) => mapChanges({ saved: aMap({ widgets: [was] }), held: aMap(), typed: {}, open: [{ ...typed, others, deleted: true }] })
      .map((c) => [c.name, c.facts.join(" "), c.copy]);
    const REMOVED = ["Note About", "Removed.", undefined];
    expect(gone({ ...was, note: "New" }, [{ ...number, unit: "bridges" }])).toEqual([REMOVED, ["Note About", "Typed for Note: “New”.", "New"], ["Note About", "Typed for Number: “bridges”.", "bridges"]]);
    expect(gone({ ...was, title: "Sources" }), "its title stands nowhere else").toEqual([REMOVED, ["Note About", "Typed for Note: “Sources”.", "Sources"]]);
    expect(gone(number, [was])).toEqual([REMOVED, ["Note About", "Settings chosen for Number.", undefined]]);
    expect(gone(was)).toEqual([REMOVED]);
    // One that the server never had is gone with the page, as it was meant to be.
    expect(mapChanges({ saved: aMap(), held: aMap(), typed: {}, open: [{ ...was, deleted: true }] })).toEqual([]);
  });

  it("calls a widget once in the card's sentence, however many of its kinds have a text", () => {
    const number = widget({ id: "n", title: "About", unit: "bridges" });
    expect(refusedWords(mapChanges({ saved: aMap(), held: aMap(), typed: {}, open: [{ ...number, others: [{ ...number, type: "note", layerId: null, unit: null, note: "New" }] }] })))
      .toBe("Your changes to the widget About are not saved. They are still here, marked unsaved.");
  });

  it("names the widgets, the open editor's among them, complete or not", () => {
    const saved = aMap({ widgets: [widget(), widget({ id: "n", type: "note", layerId: null, title: "Note", note: "Old" })] });
    const held = { ...saved, widgets: [widget({ id: "n", type: "note", layerId: null, title: "Note", note: "New text" }), widget({ id: "x", title: "By day" })] };
    const changes = mapChanges({ saved, held, typed: {}, open: null });
    expect(rows(changes)).toEqual([["Note", "Changed."], ["Widget By day", "Added."], ["Widget Collisions by hour", "Removed."]]);
    expect(changes[0].copy).toBe("New text");
    expect(rows(mapChanges({ saved, held: saved, typed: {}, open: [widget({ id: "widget-draft-preview", title: "", type: "category" })] }))).toEqual([["New widget", "Added."]]);
    expect(rows(mapChanges({ saved, held: saved, typed: {}, open: [widget({ title: "Per hour" })] }))).toEqual([["Widget Per hour", "Changed."]]);
    expect(rows(mapChanges({ saved, held: { ...saved, widgets: [...saved.widgets].reverse() }, typed: {}, open: null }))).toEqual([["Widgets", "In a new order."]]);
  });

  it("names what belongs to the map itself", () => {
    const two = [aLayer(), aLayer({ id: "gaps", name: "Lane gaps" })];
    const saved = aMap({ layers: two });
    const held = { ...saved, name: "Berlin crashes", basemap: "dark" as const, basemapLayers: { labels: false }, legendCorner: "top-left" as const,
      legendOrder: ["gaps", "collisions"], timeline: { layerId: "gaps", field: "at", speed: 1 }, widgetsPublished: false, layers: [...two].reverse() };
    expect(rows(mapChanges({ saved, held, typed: {}, open: null }))).toEqual([
      ["Layer order", "Changed."], ["Map name", "Renamed to “Berlin crashes”."], ["Basemap", "Changed."], ["Basemap: map layers", "Labels off."],
      ["Legend", "Moved to the top left."], ["Legend order", "In a new order."], ["Timeline", "Added."], ["Widgets on the published map", "Hidden."],
    ]);
  });

  it("is said in one sentence by the things it belongs to", () => {
    expect(refusedWords([])).toBe("Your last change is not saved.");
    expect(refusedWords([], 1)).toBe("The shape you drew is not saved yet, and will be when you reload.");
    expect(refusedWords([], 3)).toBe("The 3 shapes you drew are not saved yet, and will be when you reload.");
    expect(refusedWords(after({ name: "Berlin crashes" }), 2)).toBe("Your new name for it is not saved. The 2 shapes you drew are saved when you reload.");
    expect(refusedWords(after({ name: "Berlin crashes" }))).toBe("Your new name for it is not saved.");
    expect(refusedWords(afterLayer({ sql: "x", visible: false }))).toBe("Your changes to Collisions are not saved. They are still here, marked unsaved.");
    expect(refusedWords(after({ layers: [aLayer({ visible: false })], basemap: "dark", legendCorner: "top-left", widgets: [widget()], name: "B" })))
      .toBe("Your changes to Collisions, the widget Collisions by hour, the name and 2 more are not saved. They are still here, marked unsaved.");
  });

  it("calls a name that was typed in the publish panel what it is", () => {
    const typed = (name: string | null, map = aMap({ name: "Untitled map" })) => typedNameChange(name, map);
    expect(typed("Harbour")).toEqual([{ id: "typed-name", tab: null, name: "Map name", called: "the name", facts: ["Typed in Publish: “Harbour”."], copy: "Harbour", copyLabel: "Copy name" }]);
    expect(refusedWords(typed("Harbour"))).toBe("Your new name for it is not saved.");
    // The panel asks for a name only where a draft has none.
    for (const [name, map] of [[null], ["Harbour", aMap()], ["Harbour", aMap({ name: "Untitled map", published: true })]] as const) expect(typed(name, map)).toEqual([]);
  });

  it.each([
    [[], "Your last change is"],
    [after({ name: "Berlin crashes" }), "The new name is"],
    [after({ basemap: "dark" }), "The new basemap is"],
    [after({ widgets: [widget()] }), "Your changes to the widget Collisions by hour are"],
    [afterLayer({ sql: "SELECT 1" }), "Your SQL is"],
    [afterLayer({ legendTitle: "Per 100k" }), "The new legend title is"],
    [afterLayer({ legendLabelsByKey: { "fill:n:1/3": "Few" } }), "The new legend labels are"],
    [afterLayer({ name: "Crashes" }), "The new layer name is"],
    [afterLayer({ name: "Crashes", visible: false }), "Your changes to Crashes are"],
    [afterLayer({ visible: false }), "Your changes to Collisions are"],
    // Taken away, there is no new title to speak of.
    [mapChanges({ saved: aMap({ layers: [aLayer({ legendTitle: "Old" })] }), held: aMap(), typed: {}, open: null }), "Your changes to Collisions are"],
    [afterLayer({ sql: "SELECT 1", legendTitle: "Per 100k" }), "Your changes to Collisions are"],
  ])("says what a failed save left here, by its own name where it has one (%#)", (changes, words) => {
    expect(stillHere(changes)).toBe(`${words} still here, but only on this page.`);
  });
});

describe("the settings of a layer's look", () => {
  const points = aLayer().style;
  const label = { attribute: "name", size: 12, color: { r: 0, g: 0, b: 0, a: 1 }, haloWidth: 1, haloColor: { r: 0, g: 0, b: 0, a: 1 } };

  it("leaves out what the server fills in by itself", () => {
    const cells: LayerViz = { type: "hexbin", cellKm: 1, aggregate: { fn: "count" }, fill: points.fill, elevation: { aggregate: { fn: "count" }, height: 3000, domain: [0, 9] } };
    expect(vizChanges(cells, { type: "hexbin", cellKm: 2, aggregate: { fn: "count" }, elevation: { aggregate: { fn: "count" }, height: 3000 } }))
      .toEqual([{ path: "viz.cellKm", words: "cell size 1 km to 2 km" }]);
    const scale = { attribute: "n", domain: [0, 1] as [number, number], range: [1, 2] as [number, number] };
    expect(styleChanges({ ...points, pointRadiusBy: scale }, { ...points, pointRadiusBy: { ...scale, domain: [0, 5] } })).toEqual([]);
  });

  it("reads an absent label setting as its standard value, and labels as a whole when they come or go", () => {
    expect(styleChanges({ ...points, label }, { ...points, label: { ...label, density: 0.7, anchor: "top" } }).map((c) => c.words)).toEqual(["label anchor center to top", "label density 0.5 to 0.7"]);
    expect(styleChanges(points, { ...points, label })).toEqual([{ path: "style.label", words: "labels on" }]);
  });

  it("finds a place in the panel for every setting, whatever the layer is drawn as", () => {
    const kinds = ["point", "line", "polygon", null];
    const drawn: LayerViz[] = [{ type: "points" }, { type: "hexbin", cellKm: 1, aggregate: { fn: "count" } }, { type: "grid", cellKm: 1, aggregate: { fn: "count" } },
      { type: "heatmap", radiusPx: 1, intensity: 1, weight: null }, { type: "arc", origin: null, dest: null, height: 1 }, { type: "icon", glyph: "a" },
      { type: "cluster", radiusPx: 1, color: "fixed", showCounts: true }];
    const everything = panelSections("point", drawn[3]).viz;
    expect(everything).toContain("tooltip");
    for (const kind of kinds) for (const viz of drawn) {
      const sections = panelSections(kind, viz), held = Object.values(sections).flat();
      expect(new Set(held).size, `${kind} ${viz.type}`).toBe(held.length);
      const hovers = viz.type === "heatmap" ? [] : ["tooltip", "popup"];
      expect([...held, ...hovers].sort(), `${kind} ${viz.type}`).toEqual([...everything].sort());
    }
  });

  it("finds a changed layer setting under the path it is stored at", () => {
    expect(layerFieldChanges(aLayer(), aLayer({ filters: [{ field: "a", kind: "values", values: ["b"] }] })).map((f) => f.path)).toEqual(["filters"]);
  });
});

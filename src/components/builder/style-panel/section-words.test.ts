import { describe, expect, it } from "vitest";
import { normalizeStyle, type FillPaint, type LabelStyle, type LayerStyle, type SizeScale } from "@/lib/style/style";
import { defaultViz, type LayerFilter, type LayerViz } from "@/lib/viz";
import { fieldWords, fillWords, filterTally, filterWords, labelWords, openAtFirst, strokeWords, typeWords } from "./section-words";

const RED = { r: 200, g: 0, b: 0, a: 1 };
const byType: FillPaint = { type: "categorical", attribute: "type", map: [], other: RED } as unknown as FillPaint;
const byLanes: SizeScale = { attribute: "lanes", domain: [1, 4], range: [1, 8] };
const style = (over: Partial<LayerStyle> = {}): LayerStyle => ({ ...normalizeStyle({}), strokeWidth: 1.2, ...over });
const arc: LayerViz = { type: "arc", origin: null, dest: null, height: 1 } as unknown as LayerViz;
const line: LayerViz = { type: "line", origin: null, dest: null } as unknown as LayerViz;
const points = defaultViz("points"), cells = defaultViz("hexbin");
const label = (over: Partial<LabelStyle> = {}) => ({ attribute: "name", size: 12, ...over }) as LabelStyle;

/** One look, with a fill, an outline and a label, under every type: a type
 * draws some of it, and the rest is kept for another. */
describe("what the closed sections say of one look, by the type that draws it", () => {
  const byName: FillPaint = { ...byType, attribute: "name" } as FillPaint;
  const wanted: Record<LayerViz["type"], [type: string, fill: string, outline: string, label: string]> = {
    points: ["Polygons", "By name", "By type, by lanes", "name, 12"],
    hexbin: ["Hex bins", "By name", "Single color, 1.2", "On, 12"],
    grid: ["Grid", "By name", "Single color, 1.2", "On, 12"],
    icon: ["Icon", "By name", "None", "name, 12"],
    arc: ["Arc", "None", "By type, by lanes", "name, 12"],
    line: ["Line", "None", "By type, by lanes", "name, 12"],
    cluster: ["Cluster", "By name", "None", "None"],
    heatmap: ["Heatmap", "None", "None", "None"],
  };
  it.each(Object.entries(wanted) as [LayerViz["type"], string[]][])("%s", (type, words) => {
    const viz = defaultViz(type), look = style({ strokeBy: byType, strokeWidthBy: byLanes });
    expect([typeWords(type, "polygon"), fillWords(byName, viz), strokeWords(look, viz, false), labelWords(label(), viz)]).toEqual(words);
  });
});

describe("what a closed Outline or Stroke says", () => {
  it.each<[string, Partial<LayerStyle>, LayerViz, boolean, string]>([
    ["one color and a width", {}, points, false, "Single color, 1.2"],
    ["a width with more places than the slider shows", { strokeWidth: 1.2345 }, points, false, "Single color, 1.23"],
    ["a color by a field", { strokeBy: byType }, points, false, "By type, 1.2"],
    ["a width by a field", { strokeWidthBy: byLanes }, points, false, "Single color, by lanes"],
    ["both by a field", { strokeBy: byType, strokeWidthBy: byLanes }, points, false, "By type, by lanes"],
    ["no width", { strokeWidth: 0 }, points, false, "None"],
    ["no width, a color by a field", { strokeWidth: 0, strokeBy: byType }, points, false, "None"],
    ["no fixed width under a width by a field", { strokeWidth: 0, strokeWidthBy: byLanes }, points, false, "Single color, by lanes"],
    ["an arc of no width, which is drawn all the same", { strokeWidth: 0 }, arc, false, "Single color, 0"],
    ["a line between two places of no width", { strokeWidth: 0 }, line, false, "Single color, 0"],
    ["a width by a field that is none for all", { strokeWidthBy: { ...byLanes, range: [0, 0] } }, points, false, "None"],
    ["an arc of such a width", { strokeWidthBy: { ...byLanes, range: [0, 0] } }, arc, false, "Single color, by lanes"],
    ["raised shapes", { strokeBy: byType }, points, true, "Off in 3D"],
    ["raised cells", {}, cells, true, "Off in 3D"],
    ["raised shapes with no outline either", { strokeWidth: 0 }, points, true, "Off in 3D"],
    // Cells have one outline; what the points under them were styled by waits.
    ["cells", { strokeBy: byType, strokeWidthBy: byLanes }, cells, false, "Single color, 1.2"],
    ["cells with no outline", { strokeWidth: 0, strokeWidthBy: byLanes }, cells, false, "None"],
  ])("with %s", (_what, over, viz, raised, words) => {
    expect(strokeWords(style(over), viz, raised)).toBe(words);
  });
});

describe("what the other closed sections say", () => {
  const there = [{ name: "name" }, { name: "year" }, { name: "type" }], ofCells = [{ name: "value" }, { name: "count" }];
  it.each<[string, string, string]>([
    ["points", typeWords("points", "point"), "Points"],
    ["lines", typeWords("points", "line"), "Path"],
    ["areas", typeWords("points", "polygon"), "Polygons"],
    ["mixed shapes", typeWords("points", "mixed"), "Features"],
    ["data not read yet", typeWords("points", null), "Points"],
    ["hex bins, whatever the cells are made of", typeWords("hexbin", "polygon"), "Hex bins"],
    ["arcs", typeWords("arc", "point"), "Arc"],
    ["one fill", fillWords({ type: "constant", color: RED }, points), "Single color"],
    ["a fill by a field", fillWords(byType, points), "By type"],
    ["no label", labelWords(undefined, points), "None"],
    ["a label", labelWords(label({}), points), "name, 12"],
    ["a label with no field", labelWords(label({ attribute: undefined }), points), "None"],
    ["labelled cells", labelWords(label({ attribute: undefined }), cells), "On, 12"],
    ["cells without labels", labelWords(undefined, cells), "None"],
    ["automatic fields", fieldWords(null, there), "Automatic"],
    ["no field", fieldWords([], there), "None"],
    ["one field", fieldWords(["name"], there), "1 field"],
    ["three fields", fieldWords(["name", "year", "type"], there), "3 fields"],
    ["fields picked before the points became cells", fieldWords(["name", "year"], ofCells), "None"],
    ["one of the cells' own beside them", fieldWords(["name", "count"], ofCells), "1 field"],
    ["fields while the layer's are not read", fieldWords(["name", "year"], []), "2 fields"],
  ])("with %s", (_what, words, wanted) => {
    expect(words).toBe(wanted);
  });

  it("names the filtered fields, one time each, and counts the filters", () => {
    const on = (field: string) => ({ field, kind: "values", values: ["a"] }) as LayerFilter;
    expect([filterWords([]), filterTally([])]).toEqual(["None", null]);
    expect([filterWords([on("name")]), filterTally([on("name")])]).toEqual(["name", { shown: "1", said: "1 filter" }]);
    const three = [on("name"), on("year"), on("name")];
    expect([filterWords(three), filterTally(three)]).toEqual(["name, year", { shown: "3", said: "3 filters" }]);
  });
});

it.each<[string, Parameters<typeof openAtFirst>, string[]]>([
  ["points", ["point", points], ["viz", "fill"]],
  ["areas", ["polygon", points], ["viz", "fill"]],
  ["mixed shapes", ["mixed", points], ["viz", "fill"]],
  ["lines", ["line", points], ["viz", "stroke"]],
  ["cells", ["polygon", cells], ["viz", "fill"]],
  ["arcs, which their stroke colors", ["point", arc], ["viz", "stroke"]],
  ["data not read yet", [null, points], ["viz", "fill"]],
])("a short panel of %s starts with the type and the color open", (_what, [kind, viz], open) => {
  expect([...openAtFirst(kind, viz)]).toEqual(open);
});

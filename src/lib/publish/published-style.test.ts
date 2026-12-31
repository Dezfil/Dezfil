import { describe, expect, it } from "vitest";
import { publishedFunctionalCore } from "@/lib/field-dependencies";
import { defaultStyle } from "@/lib/style/defaults";
import { isValidStyle, representativeColor, type LayerStyle } from "@/lib/style/style";
import { defaultViz, effectiveStyle, type LayerViz } from "@/lib/viz";
import { publishedStyle } from "./published-style";

const RED = { r: 200, g: 20, b: 20, a: 1 }, BLUE = { r: 20, g: 20, b: 200, a: 0.5 };
const scale = (attribute: string) => ({ attribute, domain: [0, 10] as [number, number], range: [2, 20] as [number, number] });

/** A layer whose every channel follows a column, as points draw it. */
const painted: LayerStyle = {
  ...defaultStyle("POINT", 0),
  fill: { type: "categorical", attribute: "kind", palette: "p", map: [{ value: "bus", color: RED }, { value: "tram", color: BLUE }], other: BLUE },
  strokeBy: { type: "categorical", attribute: "line", palette: "p", map: [{ value: "U1", color: RED }], other: BLUE },
  pointRadiusBy: scale("riders"),
  strokeWidthBy: scale("trips"),
  heightBy: scale("floors"),
  label: { attribute: "stop", size: 12, color: RED, haloWidth: 1, haloColor: BLUE, priorityField: "rank" },
};

/** The columns the page may name for a layer: those it reads. */
const read = (viz: LayerViz) => publishedFunctionalCore(
  { id: "l", style: painted, viz, filters: [], tooltip: [], popup: [], publishedFields: null },
  { timeline: null, widgets: [], widgetsPublished: false },
);
const COLUMNS = ["kind", "line", "riders", "trips", "floors", "stop", "rank"];

describe("the style of a published layer", () => {
  it("is a valid style to start from", () => expect(isValidStyle(painted)).toBe(true));

  it.each(["heatmap", "cluster", "points", "icon", "arc", "line"] as const)("names the columns a %s layer reads and no other", (type) => {
    const viz = defaultViz(type), sent = JSON.stringify(publishedStyle(painted, viz));
    expect(COLUMNS.filter((c) => sent.includes(`"${c}"`))).toEqual(COLUMNS.filter((c) => read(viz).has(c)));
  });

  it.each(["hexbin", "grid"] as const)("names no column of a %s layer that its points are drawn or labeled by", (type) => {
    const viz = { ...defaultViz(type), fill: { type: "constant", color: RED } } as LayerViz;
    const sent = publishedStyle(painted, viz);
    expect(COLUMNS.filter((c) => JSON.stringify(sent).includes(`"${c}"`) || read(viz).has(c))).toEqual([]);
    expect(sent.label, "the cells' own values").toMatchObject({ size: 12 });
  });

  it.each(["heatmap", "cluster"] as const)("keeps what a %s layer draws with", (type) => {
    const sent = publishedStyle(painted, defaultViz(type));
    expect(isValidStyle(sent)).toBe(true);
    expect(sent.fill).toEqual({ type: "constant", color: representativeColor(painted) });
    expect(sent).toMatchObject({ fillOpacity: painted.fillOpacity, opacity: painted.opacity, pointRadius: painted.pointRadius });
    expect(JSON.stringify(sent)).not.toContain("tram");
  });

  const LINE = ["stroke", "strokeBy", "strokeOpacity", "strokeWidth", "strokeWidthBy", "opacity", "label"];
  it.each<[LayerViz["type"], string[]]>([
    ["points", Object.keys(painted)],
    ["icon", ["fill", "fillOpacity", "opacity", "pointRadius", "pointRadiusBy", "label"]],
    ["line", LINE], ["arc", LINE],
    ["hexbin", ["fill", "fillOpacity", "opacity", "stroke", "strokeOpacity", "strokeWidth"]],
    ["grid", ["fill", "fillOpacity", "opacity", "stroke", "strokeOpacity", "strokeWidth"]],
  ])("is the builder's own in all that a %s layer draws with", (type, settings) => {
    const sent = publishedStyle(painted, defaultViz(type)) as unknown as Record<string, unknown>, own = effectiveStyle(painted, defaultViz(type)) as unknown as Record<string, unknown>;
    expect(isValidStyle(sent)).toBe(true);
    for (const setting of settings) expect(sent[setting], setting).toEqual(own[setting]);
  });
});

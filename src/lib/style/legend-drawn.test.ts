import { describe, expect, it } from "vitest";
import { legendItems } from "@/components/map/LegendPanel";
import { clusterMarks } from "@/components/map/cluster-marks";
import type { ClusterViz, LayerViz } from "../viz";
import { effectiveStyle } from "../viz";
import { defaultStyle } from "./defaults";
import { constantSwatch, legendFor } from "./legend";
import type { FillPaint, LayerStyle, RgbaColor, SizeScale } from "./style";

/**
 * What the legend lists beside what the map draws, for every map type. The
 * expected lines were written down from pictures of these very layers on a
 * map, never from the code that makes the legend: a key for something that is
 * not on the map, or a mark without a key, is a line too many or one missing.
 */

const c = (r: number, g: number, b: number): RgbaColor => ({ r, g, b, a: 1 });
const YELLOW = c(250, 220, 90), ORANGE = c(240, 150, 60), RED = c(200, 80, 60);
const PALE = c(170, 200, 250), BLUE = c(90, 140, 220), NAVY = c(30, 70, 150), GREEN = c(10, 170, 110);
const classed = (attribute: string, breaks: number[], colors: RgbaColor[]): FillPaint => ({ type: "quantile", attribute, palette: "custom", method: "custom", breaks, colors }) as FillPaint;
const kinds = (values: string[], colors: RgbaColor[]): FillPaint => ({ type: "categorical", attribute: "kind", palette: "custom", map: values.map((value, i) => ({ value, color: colors[i] })), other: c(150, 150, 150) });
const by = (attribute: string, domain: [number, number], range: [number, number]): SizeScale => ({ attribute, domain, range });
const people = classed("residents_total", [3000, 6000], [YELLOW, ORANGE, RED]);
const outline = { strokeBy: classed("floors", [6], [PALE, BLUE]), strokeWidthBy: by("floors", [1, 12], [1, 6]) };
const OD = { origin: { kind: "lonlat", lon: "lon1", lat: "lat1" }, dest: { kind: "lonlat", lon: "lon2", lat: "lat2" }, height: 1 } as const;
const cells = (attribute: string, breaks: number[], colors: RgbaColor[]) => classed(attribute, breaks, colors);

interface Drawing {
  geometry: "POINT" | "LINESTRING" | "POLYGON";
  style: Partial<LayerStyle>;
  viz: LayerViz;
  /** The lowest and highest number of the bubbles in the picture. */
  ends?: readonly [number, number];
  /** Heading, name and text of each line, as the picture asks for them. */
  lines: string[];
}

const DRAWN: Record<string, Drawing> = {
  "points with an outline and a size": {
    geometry: "POINT", viz: { type: "points" },
    style: { fill: classed("passengers", [500, 1500], [YELLOW, ORANGE, RED]), strokeBy: kinds(["bus", "tram"], [PALE, BLUE]), pointRadiusBy: by("passengers", [20, 5000], [4, 14]), strokeWidth: 2 },
    lines: ["fill, Passengers: ≤ 500", "fill, Passengers: 500 – 1,500", "fill, Passengers: > 1,500", "outline, Kind: bus", "outline, Kind: tram", "outline, Kind: other", "size, Passengers: 20 – 5,000"],
  },
  "flat shapes with an outline by class and by width": {
    geometry: "POLYGON", viz: { type: "points" }, style: { fill: people, ...outline },
    lines: ["fill, Residents total: ≤ 3,000", "fill, Residents total: 3,000 – 6,000", "fill, Residents total: > 6,000", "outline, Floors: ≤ 6", "outline, Floors: > 6", "width, Floors: 1 – 12"],
  },
  // The picture shows walls and roofs in the fill's colors and no line around them.
  "the same shapes raised": {
    geometry: "POLYGON", viz: { type: "points" }, style: { fill: people, ...outline, heightBy: by("floors", [1, 12], [0, 3000]) },
    lines: ["fill, Residents total: ≤ 3,000", "fill, Residents total: 3,000 – 6,000", "fill, Residents total: > 6,000", "height, Floors: 1 – 12"],
  },
  "shapes raised by the column that colors them": {
    geometry: "POLYGON", viz: { type: "points" }, style: { fill: people, heightBy: by("residents_total", [200, 10000], [0, 3000]) },
    lines: ["fill, Residents total: ≤ 3,000", "fill, Residents total: 3,000 – 6,000", "fill, Residents total: > 6,000", "height, Residents total: 200 – 10,000"],
  },
  // A path has no inside, whatever its fill is set to.
  "paths whose fill has classes too": {
    geometry: "LINESTRING", viz: { type: "points" }, style: { fill: classed("traffic", [3000], [YELLOW, ORANGE]), strokeBy: kinds(["rail", "path"], [PALE, BLUE]), strokeWidthBy: by("traffic", [800, 9100], [2, 8]) },
    lines: ["stroke, Kind: rail", "stroke, Kind: path", "stroke, Kind: other", "width, Traffic: 800 – 9,100"],
  },
  "shapes drawn only as outlines": {
    geometry: "POLYGON", viz: { type: "points" }, style: { fill: people, ...outline, fillOpacity: 0 },
    lines: ["outline, Floors: ≤ 6", "outline, Floors: > 6", "width, Floors: 1 – 12"],
  },
  "raised hexagons by their count": {
    geometry: "POLYGON", style: {},
    viz: { type: "hexbin", cellKm: 1, aggregate: { fn: "count" }, fill: cells("value", [1, 2, 3], [NAVY, BLUE, ORANGE, YELLOW]), elevation: { aggregate: { fn: "count" }, height: 2500, domain: [1, 5] } },
    lines: ["fill, Count: ≤ 1", "fill, Count: 1 – 2", "fill, Count: 2 – 3", "fill, Count: > 3", "height, Count: 1 – 5"],
  },
  "flat grid cells by a sum": {
    geometry: "POLYGON", style: {},
    viz: { type: "grid", cellKm: 1.5, aggregate: { fn: "sum", attribute: "passengers" }, fill: cells("value", [270, 800], [NAVY, BLUE, YELLOW]) },
    lines: ["fill, Sum of passengers: ≤ 270", "fill, Sum of passengers: 270 – 800", "fill, Sum of passengers: > 800"],
  },
  // The bubbles run from purple, "2" and the single points, to one yellow "14".
  "clusters colored by their count": {
    geometry: "POINT", viz: { type: "cluster", radiusPx: 45, color: { fn: "count" }, showCounts: true }, ends: [1, 14],
    style: { fill: classed("passengers", [500, 1500], [YELLOW, ORANGE, RED]) },
    lines: ["color, Point count: 1 to 14", "size, Point count: fewer – more"],
  },
  "clusters in one color": {
    geometry: "POINT", viz: { type: "cluster", radiusPx: 45, color: "fixed", showCounts: true },
    style: { fill: { type: "constant", color: YELLOW } },
    lines: ["size, Point count: fewer – more"],
  },
  // A glyph has a color and a size. It has no outline.
  "icons that had an outline as points": {
    geometry: "POINT", viz: { type: "icon", glyph: "bus" },
    style: { fill: kinds(["bus", "tram"], [ORANGE, RED]), strokeBy: classed("passengers", [1000], [PALE, BLUE]), pointRadiusBy: by("passengers", [20, 5000], [6, 16]), strokeWidthBy: by("passengers", [20, 5000], [1, 4]) },
    lines: ["fill, Kind: bus", "fill, Kind: tram", "fill, Kind: other", "size, Passengers: 20 – 5,000"],
  },
  // With the fill off nothing of a glyph is painted, and no icon is on the map.
  "icons whose fill is off": {
    geometry: "POINT", viz: { type: "icon", glyph: "bus" },
    style: { fill: kinds(["bus", "tram"], [ORANGE, RED]), fillOpacity: 0, pointRadiusBy: by("passengers", [20, 5000], [6, 16]) },
    lines: [],
  },
  // Clusters are painted whole then, for they have nothing else to be seen by.
  "clusters whose fill is off": {
    geometry: "POINT", viz: { type: "cluster", radiusPx: 45, color: { fn: "count" }, showCounts: true }, ends: [1, 14],
    style: { fillOpacity: 0, strokeWidth: 2 },
    lines: ["color, Point count: 1 to 14", "size, Point count: fewer – more"],
  },
  // Every arc leaves in the color of its class and arrives green; none is black.
  "arcs by class to one color": {
    geometry: "POINT", viz: { type: "arc", ...OD, targetColor: GREEN }, style: { strokeBy: classed("riders", [350, 700], [PALE, BLUE, NAVY]), strokeWidth: 3 },
    lines: ["stroke, Riders: ≤ 350", "stroke, Riders: 350 – 700", "stroke, Riders: > 700", "stroke, Riders: destination"],
  },
  "lines from one color to another": {
    geometry: "POINT", viz: { type: "line", ...OD, targetColor: GREEN }, style: { stroke: RED, strokeWidthBy: by("riders", [50, 1000], [1, 8]) },
    lines: ["stroke, Origin to destination: origin", "stroke, Origin to destination: destination", "width, Riders: 50 – 1,000"],
  },
  "arcs by class alone": {
    geometry: "POINT", viz: { type: "arc", ...OD }, style: { strokeBy: classed("riders", [350], [PALE, BLUE]) },
    lines: ["stroke, Riders: ≤ 350", "stroke, Riders: > 350"],
  },
};

function linesOf(drawing: Drawing): string[] {
  const style = effectiveStyle({ ...defaultStyle(drawing.geometry), ...drawing.style }, drawing.viz);
  const legend = legendFor(style, drawing.viz, { geometryType: drawing.geometry, ends: drawing.ends ?? null });
  return [
    ...(legend?.paints ?? []).flatMap((paint) => (paint.ramp ? [paint.ramp.labels.join(" to ")] : paint.entries.map((entry) => entry.label)).map((text) => `${paint.heading}, ${paint.words}: ${text}`)),
    ...(legend?.sizes ?? []).map((size) => `${size.heading}, ${size.words}: ${size.labels.join(" – ")}`),
  ];
}

describe("the legend lists what is drawn, and nothing else", () => {
  it.each(Object.entries(DRAWN))("%s", (_name, drawing) => {
    expect(linesOf(drawing)).toEqual(drawing.lines);
  });

  it("in the colors of the arcs, not in the one that no arc has", () => {
    const { style, viz } = DRAWN["arcs by class to one color"];
    const legend = legendFor({ ...defaultStyle("POINT"), ...style }, viz, { geometryType: "POINT" });
    expect(legend?.paints.flatMap((paint) => paint.entries.map((entry) => entry.color))).toEqual([PALE, BLUE, NAVY, GREEN]);
  });

  it("the six colors of the clusters as six steps, from purple to yellow", () => {
    const { style, viz } = DRAWN["clusters colored by their count"];
    const ramp = legendFor({ ...defaultStyle("POINT"), ...style }, viz, { geometryType: "POINT", ends: [1, 14] })?.paints[0]?.ramp;
    expect(ramp?.stepped).toBe(true);
    expect(ramp?.colors).toHaveLength(6);
    const [first, last] = [ramp!.colors[0], ramp!.colors[5]];
    expect(first.r + first.g + first.b).toBeLessThan(250);
    expect(last.r).toBeGreaterThan(200);
    expect(last.b).toBeLessThan(80);
  });

  it("clusters that are all alike in the one color they have", () => {
    const { style, viz } = DRAWN["clusters colored by their count"];
    const ramp = legendFor({ ...defaultStyle("POINT"), ...style }, viz, { ends: [3, 3] })?.paints[0]?.ramp;
    expect([ramp?.colors.length, ramp?.labels]).toEqual([1, ["3", "3"]]);
  });

  it("clusters by words while the map has not drawn them", () => {
    const { style, viz } = DRAWN["clusters colored by their count"];
    expect(legendFor({ ...defaultStyle("POINT"), ...style }, viz)?.paints[0]?.ramp?.labels).toEqual(["fewer", "more"]);
  });

  // The bubbles have the color the panel shows for the layer: the first of the
  // kinds, the middle one of the classes.
  it.each<[string, FillPaint, RgbaColor]>([
    ["kinds", kinds(["bus", "tram"], [ORANGE, RED]), ORANGE],
    ["classes", classed("passengers", [500, 1500], [YELLOW, RED, NAVY]), RED],
    ["one color", { type: "constant", color: BLUE }, BLUE],
  ])("clusters in one color in the one they are drawn in, for points colored by %s", (_what, fill, color) => {
    const { viz } = DRAWN["clusters in one color"];
    const style = { ...defaultStyle("POINT"), fill };
    const { layers } = clusterMarks({ id: "l", style, viz: viz as ClusterViz, geojson: { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [13, 52] }, properties: {} }] } }, undefined,
      { zoom: 4, dims: null, ranges: null, trigger: "", markScale: 1, interactive: false, tone: "light", countFont: null } as never);
    const { getFillColor } = (layers[0] as { props: { getFillColor: (bubble: object) => number[] } }).props;
    expect(getFillColor({ value: null }).slice(0, 3)).toEqual([color.r, color.g, color.b]);
    expect(legendFor(style, viz, { geometryType: "POINT" })?.sizes[0].color).toEqual(color);
  });

  it("the size of clusters, icons and points in the one color they have", () => {
    const sized = (viz: LayerViz) => legendFor({ ...defaultStyle("POINT"), fill: { type: "constant", color: RED }, pointRadiusBy: by("passengers", [20, 5000], [6, 16]) }, viz, { geometryType: "POINT" })?.sizes[0]?.color;
    expect([sized(DRAWN["clusters in one color"].viz), sized({ type: "icon", glyph: "bus" }), sized({ type: "points" })]).toEqual([RED, RED, RED]);
  });
});

describe("a layer in one color", () => {
  const plain = { ...defaultStyle("POLYGON"), fill: { type: "constant", color: RED } as FillPaint, stroke: NAVY, strokeWidth: 2 };
  it("shows the outline's where the inside is not filled", () => {
    expect(constantSwatch(plain, { type: "points" }, "POLYGON")).toEqual(RED);
    expect(constantSwatch({ ...plain, fillOpacity: 0 }, { type: "points" }, "POLYGON")).toEqual(NAVY);
  });
  const CLEAR = { type: "constant", color: { ...RED, a: 0 } } as FillPaint;
  it("shows the outline's where the fill's own color is clear", () => {
    expect(constantSwatch({ ...plain, fill: CLEAR }, { type: "points" }, "POLYGON")).toEqual(NAVY);
  });
  // The picture shows a net of lines, and the layer below inside of it.
  it.each(["hexbin", "grid"] as const)("shows the outline's for a %s drawn only as outlines", (type) => {
    const flat = { type, cellKm: 1, aggregate: { fn: "count" }, fill: cells("value", [1, 2], [NAVY, BLUE, YELLOW]) } as LayerViz;
    const lines = { ...plain, fillOpacity: 0 };
    expect([legendFor(effectiveStyle(lines, flat), flat), constantSwatch(effectiveStyle(lines, flat), flat)]).toEqual([null, NAVY]);
    expect(constantSwatch(effectiveStyle({ ...plain, fill: CLEAR }, { ...flat, fill: undefined } as LayerViz), { ...flat, fill: undefined } as LayerViz)).toEqual(NAVY);
    expect(legendItems([{ name: "Net", visible: true, style: effectiveStyle(lines, flat), viz: flat, geometryType: "POLYGON" }])).toHaveLength(1);
    // Raised cells have no lines, and none of zero width has any.
    expect(constantSwatch(lines, { ...flat, elevation: { aggregate: { fn: "count" }, height: 100, domain: [1, 5] } } as LayerViz)).toBeNull();
    expect(constantSwatch({ ...lines, strokeWidth: 0 }, flat)).toBeNull();
  });
  it("shows none where nothing is drawn", () => {
    expect(constantSwatch({ ...plain, fillOpacity: 0, strokeOpacity: 0 }, { type: "points" }, "POLYGON")).toBeNull();
  });
  it("shows the stroke's for paths whose unseen fill has classes", () => {
    expect(constantSwatch({ ...plain, fill: people }, { type: "points" }, "LINESTRING")).toEqual(NAVY);
  });
});

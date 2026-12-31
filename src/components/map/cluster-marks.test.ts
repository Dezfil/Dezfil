import { describe, expect, it } from "vitest";
import { defaultStyle } from "@/lib/style/defaults";
import { PALETTES, sequentialColors } from "@/lib/style/palettes";
import type { LayerStyle, RgbaColor } from "@/lib/style/style";
import type { ClusterBubble } from "@/lib/cluster";
import type { ClusterViz } from "@/lib/viz";
import { clusterMarks, type ClusterSurface } from "./cluster-marks";

/** Three places: 14 points in one, 3 in the next, and one alone. */
const place = (lon: number, passengers: number) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lon, 10] }, properties: { passengers } });
const geojson = { type: "FeatureCollection", features: [...Array(14).fill(0).map(() => place(-100, 5)), ...Array(3).fill(0).map(() => place(0, 100)), place(100, 40)] };
const surface: ClusterSurface = { zoom: 2, dims: null, ranges: null, trigger: "", markScale: 1, interactive: true, tone: "light", countFont: "Inter" };
const viz: ClusterViz = { type: "cluster", radiusPx: 40, color: { fn: "count" }, showCounts: true };
type Drawn = { props: { data: ClusterBubble[]; getFillColor: (b: ClusterBubble) => number[]; getColor: (b: ClusterBubble) => number[]; outlineWidth?: number } };
const draw = (over: Partial<ClusterViz> = {}, style: Partial<LayerStyle> = {}, on: Partial<ClusterSurface> = {}) => {
  const { layers, ends } = clusterMarks({ id: "stops", geojson, style: { ...defaultStyle("POINT"), ...style }, viz: { ...viz, ...over } }, undefined, { ...surface, ...on });
  return { marks: layers[0] as Drawn, counts: layers[1] as Drawn, ends };
};

/** Contrast as WCAG 2 has it, written out again here. */
function contrast(a: number[], b: number[]): number {
  const light = ([r, g, blue]: number[]) => [r, g, blue].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
const over = ([r, g, b, a]: number[], ground: number[]) => [r, g, b].map((v, i) => (v * a) / 255 + ground[i] * (1 - a / 255));

describe("the counts on clusters", () => {
  const colors = PALETTES.flatMap((palette) => sequentialColors(8, palette.name)).concat([{ r: 255, g: 255, b: 255, a: 1 }, { r: 0, g: 0, b: 0, a: 1 }, { r: 119, g: 119, b: 119, a: 1 }]);

  it.each<["light" | "dark", number[]]>([["light", [250, 250, 250]], ["dark", [20, 22, 24]]])("read on every color of every palette, on a %s map", (tone, ground) => {
    for (const color of colors) for (const a of [1, 0.72]) {
      const { marks, counts } = draw({ color: "fixed" }, { fill: { type: "constant", color: { ...color, a } as RgbaColor }, fillOpacity: 1 }, { tone });
      const [bubble] = counts.props.data;
      const drawn = over(marks.props.getFillColor(bubble), ground);
      // What shines through a clear bubble is the basemap, which no code can know to the shade.
      expect(contrast(counts.props.getColor(bubble), drawn), `${JSON.stringify(color)} at ${a}`).toBeGreaterThan(a === 1 ? 4.5 : 4.4);
    }
  });

  it("read on each step of the ramp, without a rim that fills them", () => {
    const { marks, counts } = draw();
    for (const bubble of counts.props.data) expect(contrast(counts.props.getColor(bubble), over(marks.props.getFillColor(bubble), [250, 250, 250]))).toBeGreaterThan(4.5);
    expect(counts.props.outlineWidth).toBe(0);
  });
});

describe("the color of a cluster", () => {
  const alphas = ({ marks }: ReturnType<typeof draw>) => new Set(marks.props.data.map((bubble) => marks.props.getFillColor(bubble)[3]));

  it("is whole where the layer's fill is off, for nothing else of a cluster is seen", () => {
    const ink = { r: 10, g: 20, b: 30, a: 1 };
    for (const color of ["fixed", { fn: "count" }] as ClusterViz["color"][]) {
      expect(alphas(draw({ color }, { fillOpacity: 0 }))).toEqual(new Set([255]));
      expect(alphas(draw({ color }, { fill: { type: "constant", color: { ...ink, a: 0 } }, fillOpacity: 1 }))).toEqual(new Set([255]));
    }
    expect(draw({ color: "fixed" }, { fill: { type: "constant", color: ink }, fillOpacity: 0 }).marks.props.getFillColor({ value: 1 } as ClusterBubble)).toEqual([10, 20, 30, 255]);
  });

  it("is as clear as the fill where that is on", () => {
    for (const color of ["fixed", { fn: "count" }] as ClusterViz["color"][]) expect(alphas(draw({ color }, { fillOpacity: 0.4 }))).toEqual(new Set([102]));
  });
});

describe("the ends of the clusters' colors", () => {
  it("are the lowest and the highest number among the bubbles on the map", () => {
    expect(draw().ends).toEqual([1, 14]);
    expect(draw({ color: { fn: "sum", attribute: "passengers" } }).ends).toEqual([40, 300]);
  });
  it("follow the filters", () => {
    const dims = [{ kind: "range", field: "passengers", range: [0, 50] }] as ClusterSurface["dims"];
    expect(draw({}, {}, { dims, ranges: [[30, 50]], trigger: "x" }).ends).toEqual([1, 1]);
  });
  it("are none where all have one color", () => {
    expect(draw({ color: "fixed" }).ends).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { AGG_ELEV, type LayerViz } from "@/lib/viz";
import { defaultStyle } from "@/lib/style/defaults";
import type { LabeledFeature } from "@/lib/style/deck-style";
import type { LayerStyle } from "@/lib/style/style";
import { clusterCountSublayer, mvtRenderSubLayers } from "./text-sublayer";
import { withLabelLayer } from "./label-marks";

/**
 * A layer's names stand above its own shapes. A name lies in the plane of the
 * screen at the depth of its point, so on a tilted map the ground in front of
 * the point is nearer than the name's lower half and cut it off, and a raised
 * shape swallowed the name whole, which stood on the ground inside it.
 */

const label = { attribute: "name", size: 12, color: { r: 0, g: 0, b: 0, a: 1 }, haloWidth: 1, haloColor: { r: 255, g: 255, b: 255, a: 1 } };
const block = (floors: unknown, over: Record<string, unknown> = {}) =>
  ({ type: "Feature", properties: { name: "Block 1A", floors, __anchor: [13.4, 52.5], ...over }, geometry: { type: "Polygon", coordinates: [] } }) as unknown as LabeledFeature;
const stop = { type: "Feature", properties: { name: "Stop 1", floors: 10 }, geometry: { type: "Point", coordinates: [13.4, 52.5] } } as unknown as LabeledFeature;
const ON_TOP = { depthCompare: "always", depthWriteEnabled: false };

function textOf(features: LabeledFeature[], style: Partial<LayerStyle>, viz: LayerViz = { type: "points" }) {
  const drawn = withLabelLayer({ id: "blocks", style: { ...defaultStyle("POLYGON"), label, ...style }, viz }, "marks" as never, features, {
    markScale: 1, labelFont: "Inter", tone: "light", cellMeters: null, windowing: null, suffix: "", stack: { place: 0, count: 1 },
  }) as unknown as [string, { props: { getPosition: (f: LabeledFeature) => number[]; parameters: object; updateTriggers: Record<string, unknown> } }];
  return drawn[1].props;
}
const byFloors = { heightBy: { attribute: "floors", domain: [0, 20] as [number, number], range: [0, 1000] as [number, number] } };

describe("the names of a layer", () => {
  it("are never cut by what lies nearer, and hide nothing behind them", () => {
    expect(textOf([block(10)], {}).parameters).toEqual(ON_TOP);
  });

  it("stand on the roof of a raised shape", () => {
    const { getPosition, updateTriggers } = textOf([block(10)], byFloors);
    expect(getPosition(block(10))).toEqual([13.4, 52.5, 500]);
    expect(getPosition(block(null))).toEqual([13.4, 52.5, 0]);
    expect(updateTriggers.getPosition).toEqual([byFloors.heightBy]);
  });

  it("stand on the top of a raised cell", () => {
    const cells: LayerViz = { type: "hexbin", cellKm: 1, aggregate: { fn: "count" }, elevation: { aggregate: { fn: "count" }, height: 2000, domain: [0, 40] } };
    const cell = block(null, { [AGG_ELEV]: 10 });
    expect(textOf([cell], {}, cells).getPosition(cell)).toEqual([13.4, 52.5, 500]);
  });

  it("stay on the ground over flat shapes, and over points that keep a height they do not rise by", () => {
    expect(textOf([block(10)], {}).getPosition(block(10))).toEqual([13.4, 52.5, 0]);
    expect(textOf([stop], byFloors).getPosition(stop)).toEqual([13.4, 52.5, 0]);
  });

  it("follow the same rule in tiles and in the counts of clusters", () => {
    const tile = mvtRenderSubLayers(label, () => "marks", "Inter")({ id: "t", data: [stop] }) as unknown as [string, { props: { parameters: object } }];
    expect(tile[1].props.parameters).toEqual(ON_TOP);
    const counts = clusterCountSublayer("c", [], { markScale: 1, opacity: 1, tone: "light", fontFamily: "Inter", colorOf: () => ({ r: 0, g: 0, b: 0, a: 1 }), triggers: { text: [], ink: [] } });
    expect(counts.props.parameters).toEqual(ON_TOP);
  });
});

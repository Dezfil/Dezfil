import type { FilterContext } from "@deck.gl/core";
import { describe, expect, it } from "vitest";
import { defaultStyle } from "@/lib/style/defaults";
import { drawnChannels, readAsOutlines } from "@/lib/style/drawn";
import type { LayerStyle } from "@/lib/style/style";
import type { LayerViz } from "@/lib/viz";
import { pickWholeShape, readBy, shapeLayer, type ShapeLayer } from "./shape-layer";
import { createTiledLayer } from "./tiled-layer";

/**
 * Areas of which one sees only the outlines are read on their lines. Their areas stay in the layer for the one
 * question that is about the whole shape: which one a click chooses. What the
 * pointer then finds on a map is held by the browser suite.
 */

const outlines: LayerStyle = { ...defaultStyle("POLYGON"), fillOpacity: 0, strokeWidth: 1 };
const COUNT = { fn: "count" as const };
const by = { attribute: "n", domain: [0, 1] as [number, number], range: [0, 3] as [number, number] };

describe("a layer of which one sees only the outlines", () => {
  it.each<[string, Partial<LayerStyle>, LayerViz | undefined, boolean]>([
    ["a clear fill inside a line", {}, undefined, true],
    ["a fill whose own color is clear", { fillOpacity: 1, fill: { type: "constant", color: { r: 0, g: 0, b: 0, a: 0 } } }, undefined, true],
    ["a line whose width follows a column", { strokeWidth: 0, strokeWidthBy: by }, undefined, true],
    ["cells with a clear fill", {}, { type: "hexbin", cellKm: 1, aggregate: COUNT }, true],
    ["a fill too faint to be seen", { fillOpacity: 0.02 }, undefined, true],
    ["a fill whose own color makes it as faint", { fillOpacity: 0.4, fill: { type: "constant", color: { r: 0, g: 0, b: 0, a: 0.1 } } }, undefined, true],
    ["cells with a fill too faint to be seen", { fillOpacity: 0.04 }, { type: "grid", cellKm: 1, aggregate: COUNT }, true],
    ["the faintest fill one sees", { fillOpacity: 0.05 }, undefined, false],
    ["a painted fill", { fillOpacity: 0.1 }, undefined, false],
    ["a fill too faint to be seen, and no line", { fillOpacity: 0.02, strokeWidth: 0 }, undefined, false],
    ["no line either", { strokeWidth: 0 }, undefined, false],
    ["raised shapes, which have walls", { heightBy: by }, undefined, false],
    ["clusters, which are painted by their own colors", {}, { type: "cluster", radiusPx: 40, color: "fixed", showCounts: true }, false],
  ])("is or is not %s", (_what, style, viz, wanted) => {
    expect(readAsOutlines({ ...outlines, ...style }, viz)).toBe(wanted);
  });

  /** Whether deck is let near a part of the layer, in a picture or in a pick. */
  const asks = (layer: ShapeLayer, part: string, isPicking: boolean) =>
    layer.filterSubLayer({ layer: { id: `L-polygons-${part}` }, isPicking, renderPass: "" } as unknown as FilterContext);

  it("keeps its areas from the pointer, except where a click chooses a shape", () => {
    const layer = shapeLayer({ id: "L", data: [], onLines: true });
    layer.state = {} as never;
    const found = { object: {} } as never;
    let within: boolean[] = [];
    const overlay = { pickObject: () => { within = ["fill", "stroke", "reach"].map((part) => asks(layer, part, true)); return found; } };
    expect([asks(layer, "fill", true), asks(layer, "fill", false), asks(layer, "reach", true)]).toEqual([false, false, true]);
    expect(pickWholeShape(overlay as never, { x: 1, y: 2 })).toBe(found);
    // By its area and its drawn line, as any shape: the wide line would win
    // over the shape beside it that the click lies in.
    expect(within).toEqual([true, true, false]);
    layer._updateAutoHighlight({ picked: true } as never);
    pickWholeShape(overlay as never, { x: 1, y: 2 });
    expect(within, "while the pointer lights a shape").toEqual([true, true, false]);
    expect(asks(layer, "fill", true)).toBe(false);
  });

  it("draws its lines once in a picture, and once for the pointer", () => {
    // The second, wide set of lines costs as much as the first: it is there
    // for a pick, and in a picture only while a shape is lit by it.
    const inPicture = (layer: ShapeLayer) => [asks(layer, "stroke", false), asks(layer, "reach", false)];
    const layer = shapeLayer({ id: "L", data: [], onLines: true });
    layer.state = {} as never;
    expect([asks(layer, "stroke", true), asks(layer, "reach", true)]).toEqual([false, true]);
    expect(inPicture(layer)).toEqual([true, false]);
    layer._updateAutoHighlight({ picked: true } as never);
    expect(inPicture(layer)).toEqual([true, true]);
    layer._updateAutoHighlight({ picked: false } as never);
    expect(inPicture(layer)).toEqual([true, false]);
    // In a tile the shape that is lit is named.
    expect(inPicture(shapeLayer({ id: "L", data: [], onLines: true, highlightedObjectIndex: 0 }))).toEqual([true, true]);
    expect(inPicture(shapeLayer({ id: "L", data: [], onLines: true, highlightedObjectIndex: -1 }))).toEqual([true, false]);
  });

  it("still draws a faint fill, and lights its lines alone", () => {
    const faint = { ...outlines, fillOpacity: 0.02 }, points = { type: "points" } as const;
    expect([readBy(outlines, points), readBy(faint, points), readBy({ ...outlines, fillOpacity: 0.5 }, points)]).toEqual([
      { onLines: true, faintFill: false }, { onLines: true, faintFill: true }, { onLines: false, faintFill: false }]);
    expect(drawnChannels(faint, points, "POLYGON")).toContain("fill");
    const layer = shapeLayer({ id: "L", data: [], ...readBy(faint, points) });
    expect([asks(layer, "fill", false), asks(layer, "fill", true), asks(layer, "reach", true)]).toEqual([true, false, true]);
  });

  it("is let go of again after a pick that fails", () => {
    expect(() => pickWholeShape({ pickObject: () => { throw new Error("lost"); } } as never, { x: 1, y: 2 })).toThrow("lost");
    expect(asks(shapeLayer({ id: "L", data: [], onLines: true }), "fill", true)).toBe(false);
  });

  it("is only so by its own rule: a painted layer answers with its areas", () => {
    expect(asks(shapeLayer({ id: "L", data: [], onLines: false }), "fill", true)).toBe(true);
  });

  it("follows the same rule where it comes in tiles", () => {
    const tiled = (style: LayerStyle) => createTiledLayer({ id: "L", style, viz: { type: "points" }, tiles: { url: "/t/{z}/{x}/{y}", minZoom: 0, maxZoom: 3 } } as never, { interactive: true, markScale: 1, labelTone: "light" });
    const part = (style: LayerStyle) => (tiled(style).props as unknown as { renderSubLayers?: (props: object) => ShapeLayer }).renderSubLayers?.({ id: "L", data: [] });
    expect(asks(part(outlines)!, "fill", true)).toBe(false);
    expect(part({ ...outlines, fillOpacity: 1 })?.props.onLines ?? false).toBe(false);
  });
});

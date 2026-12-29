import { expect, it } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import type { AggregatedViz } from "@/lib/viz";
import { aLayer, aMap } from "../../testing/a-map";
import { asDrawn } from "./as-drawn";

const fill = aLayer().style.fill;
const cells = { type: "hexbin", cellKm: 1, aggregate: { fn: "count" }, fill } as AggregatedViz;
/** The layer as the stage draws it, with one refused change on the page. */
function drawn(change: Partial<Layer>, stored: Partial<Layer> = {}) {
  const saved = aMap({ layers: [aLayer(stored), aLayer({ id: "gaps" })] });
  const map = aMap({ ...saved, layers: [aLayer({ ...stored, ...change }), saved.layers[1]] });
  const lanes = [{ lane: "layer:collisions" as const, layerId: "collisions", count: 1, reason: null, nth: 1, trying: false }];
  return { is: asDrawn(map, { saved, held: map, lanes })!.layers[0], was: saved.layers[0], held: map.layers[0] };
}

it("draws what the page can draw by itself as it is on the page", () => {
  for (const change of [{ style: { ...aLayer().style, opacity: 0.3 } }, { legendTitle: "New" }, { visible: false }]) {
    const { is, held } = drawn(change);
    expect(is).toBe(held);
  }
  const { is, held } = drawn({ viz: { ...cells, fill: { ...fill } } }, { viz: cells });
  expect(is).toBe(held);
});

it("keeps the stored look where only the server's data could draw the new one", () => {
  // Cells of another size have no colors until the server has counted them.
  const bare = { ...cells, fill: undefined };
  for (const [change, stored] of [
    [{ viz: { ...bare, cellKm: 2 } as AggregatedViz }, { viz: cells }],
    [{ viz: cells }, {}],
    [{ style: { ...aLayer().style, fill: { type: "categorical", attribute: "kind", categories: [], other: { r: 0, g: 0, b: 0, a: 1 } } as unknown as Layer["style"]["fill"] } }, {}],
  ] as [Partial<Layer>, Partial<Layer>][]) {
    const { is, was, held } = drawn({ ...change, name: "New name" }, stored);
    expect([is.viz, is.style, is.name]).toEqual([was.viz, was.style, held.name]);
  }
});

it("leaves a map alone on which nothing was refused", () => {
  const map = aMap();
  expect([asDrawn(map, null), asDrawn(null, null)]).toEqual([map, null]);
});

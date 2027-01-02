import { describe, expect, it } from "vitest";
import { cellsOf, PiercedFill } from "./pierced-fill";

/**
 * A shape with many holes is filled piece by piece: with the same area and
 * nothing over a hole, as one object, and without holding the page.
 */
type Ring = [number, number][];
const square = (x: number, y: number, side: number): Ring => [[x, y], [x + side, y], [x + side, y + side], [x, y + side], [x, y]];
/** A square of ten by ten with this many clearings a side, and a wavy edge. */
function forest(side: number, edge = 20_000): Ring[] {
  const step = 10 / side, outline: Ring = [];
  for (const [i, [x, y]] of square(0, 0, 10).slice(0, 4).entries()) {
    const [toX, toY] = square(0, 0, 10)[i + 1];
    for (let n = 0; n < edge / 4; n++) outline.push([x + ((toX - x) * n) / (edge / 4), y + ((toY - y) * n) / (edge / 4)]);
  }
  outline.push(outline[0]);
  const holes = Array.from({ length: side * side }, (_, i) => square((i % side) * step + step / 4, Math.floor(i / side) * step + step / 4, step / 2).reverse());
  return [outline, ...holes];
}

/** The triangles the layer makes of these shapes, on no screen. */
function filled(shapes: Ring[][]) {
  const state = {} as { polygonTesselator: { updateGeometry(opts: object): void; get(name: string): ArrayLike<number>; vertexStarts: number[]; indexStarts: number[] } };
  const host = Object.assign(Object.create(PiercedFill.prototype) as object, {
    context: { viewport: { isGeospatial: false }, device: { type: "webgl" } }, props: { coordinateSystem: "cartesian", colorFormat: "RGBA" }, state,
    setState: (next: object) => { Object.assign(state, next); }, use64bitPositions: () => false, getAttributeManager: () => ({ add() {}, remove() {} }),
  });
  PiercedFill.prototype.initializeState.call(host as never);
  const tesselator = state.polygonTesselator;
  tesselator.updateGeometry({ data: shapes, normalize: true, buffers: {}, getGeometry: (shape: unknown) => shape, positionFormat: "XY", fp64: false, dataChanged: true });
  const indices = tesselator.get("indices"), at = tesselator.get("positions");
  return shapes.map((_, shape) => {
    let area = 0;
    const centers: [number, number][] = [];
    for (let i = tesselator.indexStarts[shape]; i < tesselator.indexStarts[shape + 1]; i += 3) {
      const [a, b, c] = [0, 1, 2].map((n) => [at[indices[i + n] * 3], at[indices[i + n] * 3 + 1]]);
      const size = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
      area += size;
      if (size > 1e-9) centers.push([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]);
    }
    return { area, centers };
  });
}

describe("the fill of shapes with many holes", () => {
  it("covers the shape and none of its holes, and leaves the shapes beside it as they are", () => {
    const side = 20, step = 10 / side, [before, pierced, after] = filled([[square(20, 0, 2)], forest(side, 400), [square(30, 0, 3), square(31, 1, 1).reverse()]]);
    expect([before.area, after.area]).toEqual([expect.closeTo(4, 4), expect.closeTo(8, 4)]);
    expect(pierced.area).toBeCloseTo(75, 2);
    const within = (n: number) => { const part = (n % step) / step; return part > 0.2501 && part < 0.7499; };
    expect(pierced.centers.filter(([x, y]) => within(x) && within(y))).toEqual([]);
  });
  it("takes a moment for thousands of them", () => {
    const shape = forest(56), started = performance.now();
    const [{ area }] = filled([shape]);
    expect(area).toBeCloseTo(75, 1);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
  it("cuts only where there are many", () => {
    expect(cellsOf([square(0, 0, 10)])).toBeUndefined();
    expect(cellsOf(forest(14, 400))).toBeUndefined();
    expect(cellsOf(forest(20, 400))).toBe(2);
    expect(cellsOf([...Array<Ring>(400).fill([[1, 1], [1, 1]])])).toBeUndefined();
  });
});

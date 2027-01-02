import { SolidPolygonLayer } from "@deck.gl/layers";

/**
 * The fill of a layer's shapes, with the ones of many holes cut up first: a
 * forest with its clearings. Filling a shape joins each hole to the outline by
 * a look at every point of it, so three forests of three thousand clearings
 * held the whole page for seconds. In the cells of a grid each hole meets only
 * its neighbors. The pieces are one shape still, for the pointer and for its
 * color, and the outlines are drawn from the shape itself.
 */

/** With fewer holes than these a shape is filled as it is. */
const MANY_HOLES = 200;
const HOLES_IN_A_CELL = 12;

type Ring = readonly (readonly number[])[];
/** What the layer makes its triangles with, as far as it is used here. */
interface Tesselator {
  opts: { resolution?: number };
  normalizeGeometry(polygon: unknown): unknown;
}

/** The side of the cells to cut a shape into, in its own units, or nothing
 * where it has few holes. It is a power of two, so that the grid's lines are
 * exact numbers and no piece ends up on both sides of one. */
export function cellsOf(polygon: unknown): number | undefined {
  const [outline, ...holes] = polygon as Ring[];
  if (holes.length < MANY_HOLES || !Array.isArray(outline?.[0])) return undefined;
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of outline) {
    west = Math.min(west, x); east = Math.max(east, x);
    south = Math.min(south, y); north = Math.max(north, y);
  }
  const side = Math.max(east - west, north - south) / Math.sqrt(holes.length / HOLES_IN_A_CELL);
  return side > 0 && Number.isFinite(side) ? 2 ** Math.round(Math.log2(side)) : undefined;
}

export class PiercedFill extends SolidPolygonLayer {
  static layerName = "PiercedFill";

  initializeState(): void {
    super.initializeState();
    const tesselator = (this.state as unknown as { polygonTesselator: Tesselator }).polygonTesselator;
    const whole = tesselator.normalizeGeometry.bind(tesselator);
    tesselator.normalizeGeometry = (polygon) => {
      const cells = Array.isArray(polygon) ? cellsOf(polygon) : undefined;
      if (cells === undefined) return whole(polygon);
      const { opts } = tesselator;
      // The same cut deck makes for a globe, which a flat map asks for nowhere.
      tesselator.opts = { ...opts, resolution: cells };
      try {
        return whole(polygon);
      } catch {
        // A shape that cannot be cut is filled as it is, if slowly.
        tesselator.opts = opts;
        return whole(polygon);
      } finally {
        tesselator.opts = opts;
      }
    };
  }
}

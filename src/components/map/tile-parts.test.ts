import { describe, expect, it } from "vitest";
import { insideTile, strokesInTiles, strokesOf, type Ground, type TilePart } from "./tile-parts";

/** A square from one corner to the other, closed. */
const box = (x0: number, y0: number, x1: number, y1: number): Ground[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
/** What a tiler adds around a tile. */
const M = 0.02;

describe("a line cut at its tile's square", () => {
  it("stays as it is when nothing of it lies outside", () => {
    const ring = box(0.2, 0.2, 0.8, 0.8);
    expect(insideTile(ring)).toEqual([ring]);
    // An edge of the data that runs along the tile's edge is one all the same.
    expect(insideTile(box(0, 0, 1, 1))).toEqual([box(0, 0, 1, 1)]);
  });

  it("loses what the tiler added: the margin and the cut at its end", () => {
    // An area that goes on to the right: only the cut closes it there.
    expect(insideTile(box(0.5, 0.25, 1 + M, 0.75))).toEqual([
      [[0.5, 0.25], [1, 0.25]],
      [[1, 0.75], [0.5, 0.75], [0.5, 0.25]],
    ]);
  });

  it("is nothing for an area that covers the tile whole", () => {
    expect(insideTile(box(-M, -M, 1 + M, 1 + M))).toEqual([]);
  });

  it("comes back in as a stretch of its own", () => {
    expect(insideTile([[0.5, 0.5], [0.5, 1.5], [0.75, 1.5], [0.75, 0.5]])).toEqual([
      [[0.5, 0.5], [0.5, 1]],
      [[0.75, 1], [0.75, 0.5]],
    ]);
  });

  it("goes through a tile that holds none of its corners", () => {
    expect(insideTile([[-0.5, 0.5], [1.5, 0.5]])).toEqual([[[0, 0.5], [1, 0.5]]]);
  });
});

describe("a place put together from its tiles", () => {
  const polygon = (x: number, y: number, ring: Ground[]): TilePart => ({ x, y, z: 1, shape: { type: "Polygon", coordinates: [ring] } });
  /** The four tiles of zoom 1, each with its part of one square that lies
   * around the middle of the world, margins included. */
  const four = [
    polygon(0, 0, box(0.5, 0.5, 1 + M, 1 + M)),
    polygon(1, 0, box(-M, 0.5, 0.5, 1 + M)),
    polygon(0, 1, box(0.5, -M, 1 + M, 0.5)),
    polygon(1, 1, box(-M, -M, 0.5, 0.5)),
  ];

  it("has one edge around it, with no line where the tiles meet", () => {
    const { edges, lines, points } = strokesInTiles(four);
    expect([lines, points]).toEqual([[], []]);
    const corners = edges.flat();
    // Nothing runs along the seams, which are the two axes of the world.
    for (const line of edges) {
      expect(line.every(([lng]) => Math.abs(lng) < 1e-9)).toBe(false);
      expect(line.every(([, lat]) => Math.abs(lat) < 1e-9)).toBe(false);
    }
    expect(Math.min(...corners.map(([lng]) => lng))).toBe(-90);
    expect(Math.max(...corners.map(([lng]) => lng))).toBe(90);
    expect(Math.max(...corners.map(([, lat]) => lat))).toBeCloseTo(66.513, 3);
    // Every end at a seam has its counterpart in the next tile.
    const ends = edges.flatMap((line) => [line[0], line.at(-1)!]).filter(([lng, lat]) => Math.abs(lng) < 1e-9 || Math.abs(lat) < 1e-9);
    const spots = ends.map(([lng, lat]) => `${Math.round(lng)} ${Math.round(lat)}`).sort();
    expect(spots).toEqual(["-90 0", "-90 0", "0 -67", "0 -67", "0 67", "0 67", "90 0", "90 0"]);
  });

  it("keeps parts that do not touch, and is as whole as its tiles are there", () => {
    const apart: TilePart = { x: 0, y: 0, z: 1, shape: { type: "MultiPolygon", coordinates: [[box(0.1, 0.1, 0.2, 0.2)], [box(0.7, 0.7, 0.8, 0.8), box(0.74, 0.74, 0.76, 0.76)]] } };
    expect(strokesInTiles([apart]).edges).toHaveLength(3);
    expect(strokesInTiles(four.slice(0, 1)).edges).toHaveLength(2);
    expect(strokesInTiles([])).toEqual({ edges: [], lines: [], points: [] });
  });

  it("has a point once, from the tile it lies in", () => {
    const point = (x: number, at: Ground): TilePart => ({ x, y: 0, z: 1, shape: { type: "Point", coordinates: at } });
    expect(strokesInTiles([point(0, [1 + M / 2, 0.5]), point(1, [M / 2, 0.5])]).points).toHaveLength(1);
    // One on the seam itself belongs to the tile that begins there.
    expect(strokesInTiles([point(0, [1, 0.5]), point(1, [0, 0.5])]).points).toEqual([[0, expect.closeTo(66.513, 3)]]);
  });
});

describe("a geometry taken apart", () => {
  it.each([
    ["Polygon", { type: "Polygon", coordinates: [box(0, 0, 9, 9), box(3, 3, 6, 6)] }, [2, 0, 0]],
    ["MultiPolygon", { type: "MultiPolygon", coordinates: [[box(0, 0, 1, 1)], [box(3, 3, 6, 6), box(4, 4, 5, 5)]] }, [3, 0, 0]],
    ["LineString", { type: "LineString", coordinates: [[0, 0], [1, 1]] }, [0, 1, 0]],
    ["MultiLineString", { type: "MultiLineString", coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]] }, [0, 2, 0]],
    ["Point", { type: "Point", coordinates: [1, 2] }, [0, 0, 1]],
    ["MultiPoint", { type: "MultiPoint", coordinates: [[1, 2], [3, 4]] }, [0, 0, 2]],
    ["GeometryCollection", { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [1, 2] }, { type: "Polygon", coordinates: [box(0, 0, 1, 1)] }] }, [1, 0, 1]],
  ])("%s", (_type, shape, counts) => {
    const { edges, lines, points } = strokesOf(shape);
    expect([edges.length, lines.length, points.length]).toEqual(counts);
  });
});

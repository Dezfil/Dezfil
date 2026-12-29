import { describe, expect, it } from "vitest";
import { defaultStyle } from "@/lib/style/defaults";
import type { LayerStyle } from "@/lib/style/style";
import type { LayerViz } from "@/lib/viz";
import type { ClickedPlace, DrawnTile, Shape } from "./clicked-place";
import type { RenderedLayer } from "./MapCanvas";
import { markLayers } from "./mark-layers";
import { LIGHT_PX, placeMark, staysInRange, type PlaceMark } from "./place-mark";

/**
 * The mark of the clicked place for every kind of drawing: where its lines
 * run, how large its rings are, and what lies over what.
 */

const red = { r: 200, g: 40, b: 40, a: 1 };
const style = (over: Partial<LayerStyle> = {}): LayerStyle => ({ ...defaultStyle("POLYGON"), pointRadius: 6, strokeWidth: 2, stroke: red, strokeOpacity: 1, opacity: 1, ...over });
const drawn = (over: Partial<LayerStyle> = {}, viz?: LayerViz): RenderedLayer => ({ id: "L", name: "L", visible: true, geojson: {}, style: style(over), viz });
const at = (shape: Shape, properties: Record<string, unknown> = {}): ClickedPlace => ({ owner: "L", drawnAs: "points", source: {}, index: 0, properties, shape });
const mark = (place: ClickedPlace, layer: RenderedLayer, over: { alone?: boolean; markScale?: number; tone?: "light" | "dark"; tiles?: DrawnTile[] } = {}) =>
  placeMark(place, layer, { markScale: 1, tone: "light", alone: true, tiles: [], ...over });
const half = LIGHT_PX / 2;

const outer = [[0, 0], [9, 0], [9, 9], [0, 0]];
const hole = [[2, 1], [4, 1], [4, 2], [2, 1]];
const area: Shape = { type: "Polygon", coordinates: [outer, hole] };
const spot: Shape = { type: "Point", coordinates: [13, 52] };
const route: Shape = { type: "LineString", coordinates: [[0, 0], [1, 1], [2, 0]] };

describe("the mark of an area", () => {
  it("runs around it and around its holes, and every part of it", () => {
    expect(mark(at(area), drawn()).edges).toEqual([outer, hole]);
    expect(mark(at({ type: "MultiPolygon", coordinates: [[outer, hole], [hole]] }), drawn()).edges).toHaveLength(3);
    expect(mark(at(area), drawn())).toMatchObject({ rings: [], lines: [], arcs: [] });
  });

  it("runs around the top of a raised one, by its height now", () => {
    const heightBy = { attribute: "floors", domain: [0, 10] as [number, number], range: [0, 100] as [number, number] };
    expect(mark(at(area, { floors: 4 }), drawn({ heightBy })).edges[1]).toEqual(hole.map(([x, y]) => [x, y, 40]));
    expect(mark(at(area, { floors: null }), drawn({ heightBy })).edges[1]).toEqual(hole);
    const cells = { type: "hexbin", cellKm: 1, aggregate: { fn: "count" }, elevation: { aggregate: { fn: "count" }, height: 500, domain: [0, 10] } } as unknown as LayerViz;
    expect(mark(at(area, { elev: 5 }), drawn({}, cells)).edges[0][0]).toEqual([0, 0, 250]);
  });
});

describe("the ring around a point", () => {
  it("begins outside the mark, its outline with it", () => {
    expect(mark(at(spot), drawn())).toMatchObject({ rings: [{ at: [13, 52], radius: 6 + 1 + half }], upright: false });
    expect(mark(at({ type: "MultiPoint", coordinates: [[1, 1], [2, 2]] }), drawn()).rings).toHaveLength(2);
  });

  it("fits a size that follows the data, and the one drawn at the least", () => {
    const pointRadiusBy = { attribute: "size", domain: [0, 100] as [number, number], range: [0, 20] as [number, number] };
    const radius = (size: unknown) => mark(at(spot, { size }), drawn({ pointRadiusBy, strokeWidth: 0 })).rings[0].radius - half;
    expect([radius(25), radius(100), radius(null)]).toEqual([10, 20, 1]);
  });

  it("goes around the corners of an icon, and stands up with it", () => {
    const icon = { type: "icon", glyph: "marker" } as LayerViz;
    const { rings, upright } = mark(at(spot), drawn({}, icon));
    expect(upright).toBe(true);
    expect(rings[0].radius - half).toBeCloseTo(Math.hypot(6, 6), 5);
    const wide = { ...icon, customSvg: '<svg viewBox="0 0 30 10"></svg>' } as LayerViz;
    expect(mark(at(spot), drawn({}, wide)).rings[0].radius - half).toBeCloseTo(Math.hypot(6, 18), 5);
  });

  it("is there for a single point between clusters, and not once a cluster has taken it in", () => {
    const clusters = { type: "cluster", radiusPx: 40, color: "fixed", showCounts: true } as LayerViz;
    expect(mark(at(spot), drawn({ pointRadius: 2 }, clusters)).rings[0].radius).toBe(4 + 0.75 + half);
    expect(mark(at(spot), drawn({}, clusters), { alone: false }).rings).toEqual([]);
  });
});

describe("the mark of a line", () => {
  it("goes by the line's width now", () => {
    expect(mark(at(route), drawn())).toMatchObject({ lines: [{ path: route.coordinates, width: 2 }], upright: false });
    const strokeWidthBy = { attribute: "lanes", domain: [0, 4] as [number, number], range: [1, 9] as [number, number] };
    expect(mark(at(route, { lanes: 2 }), drawn({ strokeWidthBy })).lines[0].width).toBe(5);
    expect(mark(at(route), drawn({ strokeWidth: 0.1 })).lines[0].width).toBe(0.5);
  });

  it("between two places runs straight from one to the other, as wide on a tilted map", () => {
    const line = { type: "line", height: 0.4 } as unknown as LayerViz;
    expect(mark(at(route), drawn({}, line))).toMatchObject({ lines: [{ path: [[0, 0], [2, 0]], width: 2 }], upright: true, arcs: [] });
  });

  it("follows an arc between two places, with its two colors as they look on the map", () => {
    const arc = { type: "arc", height: 0.4, targetColor: { r: 0, g: 0, b: 200, a: 1 } } as unknown as LayerViz;
    expect(mark(at(route), drawn({}, arc)).arcs).toEqual([
      { source: [0, 0], target: [2, 0], width: 2, height: 0.4, sourceColor: [200, 40, 40, 255], targetColor: [0, 0, 200, 255] },
    ]);
    const color = (tone: "light" | "dark") => mark(at(route), drawn({ opacity: 0.5 }, arc), { tone }).arcs[0].sourceColor;
    expect(color("light")).toEqual([222, 142, 142, 255]);
    expect(color("dark")).toEqual([110, 30, 30, 255]);
  });
});

describe("the mark of a place in tiles", () => {
  const ring = (x0: number, x1: number) => ({ type: "Polygon", coordinates: [[[x0, 0.4], [x1, 0.4], [x1, 0.6], [x0, 0.6], [x0, 0.4]]] });
  const inTile = (id: number | undefined, geometry: Shape, name = "b") => ({ id, geometry, properties: { name } });
  /** Two tiles side by side: place 7 goes over their seam, and place 8, with
   * the same values, begins where it ends. */
  const tiles: DrawnTile[] = [
    { index: { x: 0, y: 0, z: 1 }, content: [inTile(7, ring(0.5, 1.02))] },
    { index: { x: 1, y: 0, z: 1 }, content: [inTile(8, ring(0.5, 0.9)), inTile(7, ring(-0.02, 0.5))] },
  ];
  const marked = (number: number | null, on = tiles) => mark(
    { ...at(area), source: "/t/1", shape: null, tile: { number, clicked: { x: 0, y: 0, z: 1, shape: ring(0.5, 1.02) } } },
    drawn(), { tiles: on },
  );
  const across = (one: PlaceMark) => {
    const lngs = one.edges.flat().map(([lng]) => lng);
    return [Math.min(...lngs), Math.max(...lngs)];
  };

  it("is whole, without its neighbour of the same values", () => {
    expect(across(marked(7))).toEqual([-90, 90]);
  });

  it("is as whole as its tiles are there", () => {
    expect(across(marked(7, tiles.slice(1)))).toEqual([0, 90]);
    expect(marked(7, []).edges).toEqual([]);
    expect(marked(7, [{ index: { x: 0, y: 0, z: 1 }, content: null }]).edges).toEqual([]);
  });

  it("is the clicked part where the tiles have no numbers", () => {
    expect(across(marked(null))).toEqual([-90, 0]);
  });
});

describe("a place in the ranges of the moment", () => {
  const dims = [{ field: "year", kind: "range" as const, range: [2000, 2010] as [number, number] }];
  const year = (value: unknown) => at(spot, { year: value });

  it("is on the map from end to end, by the ranges being dragged", () => {
    expect([1999, 2000, 2010, 2011, null].map((value) => staysInRange(year(value), dims, undefined))).toEqual([false, true, true, false, false]);
    expect(staysInRange(year(2010), dims, [[2000, 2005]])).toBe(false);
    expect(staysInRange(year(1), undefined, undefined)).toBe(true);
    expect(staysInRange(year(1), [], [])).toBe(true);
  });

  it("agrees with the graphics card, which sees no difference of a moment", () => {
    const noon = Date.UTC(2024, 0, 1, 12);
    const time = [{ field: "at", kind: "timerange" as const, range: [noon - 1000, noon - 1] as [number, number] }];
    expect(staysInRange(at(spot, { at: new Date(noon).toISOString() }), time, undefined)).toBe(true);
    expect(staysInRange(at(spot, { at: new Date(noon + 864e5).toISOString() }), time, undefined)).toBe(false);
  });
});

describe("the layers of the mark", () => {
  const layers = (one: PlaceMark) => markLayers(one, 1) as unknown as { id: string; props: Record<string, unknown> }[];
  const widths = (props: Record<string, unknown>) => (props.data as { width: number }[]).map((stroke) => (props.getWidth as (stroke: unknown) => number)(stroke));

  it("lay a dark line on a light one around an area, over everything, out of the pointer's way", () => {
    const both = layers(mark(at(area), drawn()));
    expect(both.map(({ id }) => id)).toEqual(["clicked-place-light", "clicked-place-dark"]);
    const [light, dark] = both.map(({ props }) => props);
    expect([light, dark].map((props) => [props.data, props.getWidth])).toEqual([[[outer, hole], 5.5], [[outer, hole], 2.25]]);
    for (const props of [light, dark]) {
      expect(props).toMatchObject({ pickable: false, visible: true, parameters: { depthCompare: "always", depthWriteEnabled: false } });
    }
  });

  it("lay two stripes at both sides of a line and nothing on the line itself", () => {
    const stripes = layers(mark(at(route), drawn({ strokeWidth: 3, opacity: 0.4 })));
    expect(stripes.map(({ id }) => id)).toEqual(["clicked-place-line-light", "clicked-place-line-dark"]);
    /** What deck makes of a path drawn aside: it widens the path to this many
     * times its width, and keeps the outermost stripe. */
    const from = ({ props }: { props: Record<string, unknown> }) => (props.data as { aside: number }[]).map((row) => {
      const width = props.getWidth as number;
      const aside = (props.getOffset as (row: unknown) => number)(row);
      const end = (width * (2 * Math.abs(aside) + 1)) / 2;
      return [aside, end - width, end].map((one, i) => (i === 0 ? Math.sign(one) : Number(one.toFixed(6))));
    });
    expect(from(stripes[1])).toEqual([[1, 1.5, 3.75], [-1, 1.5, 3.75]]);
    expect(from(stripes[0])).toEqual([[1, 3.75, 5.375], [-1, 3.75, 5.375]]);
    for (const { props } of stripes) {
      expect(props).toMatchObject({ pickable: false, billboard: false, parameters: { depthCompare: "always", depthWriteEnabled: false } });
      expect((props.extensions as { opts: object }[])[0].opts).toMatchObject({ offset: true });
    }
  });

  it("draw an arc once more over its dark edges", () => {
    const arcs = layers(mark(at(route), drawn({}, { type: "arc", height: 0.4 } as unknown as LayerViz)));
    expect(arcs.map(({ id, props }) => [id, ...widths(props)])).toEqual([["clicked-place-arc-light", 9.75], ["clicked-place-arc-dark", 6.5], ["clicked-place-arc-own", 2]]);
  });

  it("draw two rings around a point", () => {
    const rings = layers(mark(at(spot), drawn()));
    expect(rings.map(({ id, props }) => [id, props.getLineWidth, props.filled])).toEqual([
      ["clicked-place-ring-light", 5.5, false], ["clicked-place-ring-dark", 2.25, false],
    ]);
  });

  it("are none for a place that is not drawn", () => {
    expect(layers(mark({ ...at(spot), shape: null }, drawn()))).toEqual([]);
  });
});

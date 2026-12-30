import { expect, it } from "vitest";
import { boundsOf, type Bounds } from "@/lib/geo-bounds";
import { cornersOnScreen } from "@/lib/pictures/framing";
import { tablePictureDefinition, type TableShapes } from "./drawing";
import { TABLE_PICTURE_FRAME, tablePicturePointRadius } from "./shape";

/**
 * What a table's picture frames: all the data it draws, wherever that lies.
 * The view is the one the map takes as it is, so where the data's corners
 * land under it is where they are in the picture. A map keeps its frame
 * between the world's upper and lower edge, and goes no further out than a
 * world as high as the frame.
 */
const { width, height } = TABLE_PICTURE_FRAME;
const shapes = (...geometries: object[]): TableShapes => ({ type: "FeatureCollection", features: geometries.map((geometry) => ({ type: "Feature", geometry, properties: {} })) });
const points = (...at: number[][]) => shapes(...at.map((coordinates) => ({ type: "Point", coordinates })));
const viewOf = (drawn: TableShapes) => tablePictureDefinition(drawn, "light")?.viewport ?? null;
const WORLD = 512;
/** Less than anybody sees, in pixels. */
const A_HAIR = 1e-3;

/** The view is one the map does not move, and the box is in the frame. */
function expectHeld(drawn: TableShapes, box: Bounds = boundsOf([drawn])!) {
  const { lng, lat, zoom } = viewOf(drawn)!, world = WORLD * 2 ** zoom, what = JSON.stringify(box);
  expect(world, `${what}: the world is as high as the frame`).toBeGreaterThanOrEqual(height - A_HAIR);
  const edges = cornersOnScreen([[lng, -85.051129], [lng, 85.051129]], { lng, lat, zoom, pitch: 0, bearing: 0 }, { width, height });
  expect(edges[0]![1], `${what}: nothing above the world`).toBeLessThanOrEqual(A_HAIR);
  expect(edges[2]![1], `${what}: nothing below the world`).toBeGreaterThanOrEqual(height - A_HAIR);
  for (const corner of cornersOnScreen(box, { lng, lat, zoom, pitch: 0, bearing: 0 }, { width, height })) {
    expect(corner![0], what).toBeGreaterThanOrEqual(-A_HAIR); expect(corner![0], what).toBeLessThanOrEqual(width + A_HAIR);
    expect(corner![1], what).toBeGreaterThanOrEqual(-A_HAIR); expect(corner![1], what).toBeLessThanOrEqual(height + A_HAIR);
  }
}

it("frames a few points with room around them", () => {
  const drawn = points([10, 50], [16, 54]);
  expectHeld(drawn);
  const { lng, zoom } = viewOf(drawn)!;
  expect(lng).toBeCloseTo(13);
  // Four degrees of latitude in 210 of the picture's 290 pixels.
  expect(zoom).toBeGreaterThan(4); expect(zoom).toBeLessThan(6);
});

it("goes no closer to one point than a place can be known by", () => {
  const one = tablePictureDefinition(points([13, 52]), "dark")!;
  expect(one).toMatchObject({ appearance: "dark", size: { width: 720, height: 290 }, viewport: { zoom: 13, pitch: 0, bearing: 0 } });
  expect(one.viewport.lng).toBeCloseTo(13); expect(one.viewport.lat).toBeCloseTo(52);
});

it.each([
  ["two points near the poles", points([0, -80], [0, 80])],
  ["points in every corner of the world", points([-180, -85], [180, 85], [-180, 85], [180, -85])],
  ["one point at the edge of what a map has", points([20, 85])],
  ["cities from south to north", points([-68, -54.8], [15.6, 78.2], [179, -16])],
  ["a line that goes on past the date line", shapes({ type: "LineString", coordinates: [[170, -20], [190, 10]] })],
  ["a line cut in two at the date line", shapes({ type: "MultiLineString", coordinates: [[[170, -20], [180, -5]], [[-180, -5], [-170, 10]]] })],
  ["longitudes counted from 0 to 360", points([2, 48], [285, 40], [358, 51])],
])("holds %s", (_, drawn) => {
  expectHeld(drawn);
});

it("holds a line past the date line closely, not in a view of the world", () => {
  const { lng, zoom } = viewOf(shapes({ type: "LineString", coordinates: [[170, -20], [190, 10]] }))!;
  expect(lng).toBeCloseTo(180); expect(zoom).toBeGreaterThan(2);
});

it("holds whatever box of the world the data fills", () => {
  const lngs = [-180, -90, 0, 90, 180], lats = [-85, -60, -20, 0, 30, 70, 85];
  for (const west of lngs) for (const east of lngs) for (const south of lats) for (const north of lats) {
    if (west <= east && south <= north) expectHeld(points([west, south], [east, north]));
  }
});

it("frames of a shape that reaches past the map's edge what a map can show of it", () => {
  // As the Antarctic is drawn in most tables of countries.
  const ring = [[-180, -90], [180, -90], [180, -65], [-180, -65], [-180, -90]];
  expectHeld(shapes({ type: "Polygon", coordinates: [ring] }, { type: "Point", coordinates: [10, 60] }), [[-180, -85.051129], [180, 60]]);
});

it("does not let a shape that is on no map decide what is framed", () => {
  const cities = [[10, 50], [16, 54]];
  expect(viewOf(points(...cities, [0, -90]))).toEqual(viewOf(points(...cities)));
});

it.each([
  ["at the pole, where a map has nothing", points([0, 90], [0, -89])],
  ["outside the world, in metres of a projection", points([390000, 5820000])],
  ["partly outside the world", points([13, 52], [390000, 5820000])],
  ["nowhere", points()],
])("frames nothing of data that lies %s", (_, drawn) => {
  expect(viewOf(drawn)).toBeNull();
});

it("draws the few points of a small table large, and many as on the table's page", () => {
  expect([1, 20, 21, 200, 201, 300_000].map(tablePicturePointRadius)).toEqual([9, 9, 6, 6, 3.5, 3.5]);
});

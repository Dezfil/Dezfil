import { describe, expect, it } from "vitest";
import type { LayerRenderData } from "@/lib/layer-render";
import { decodeDrawing } from "./decode";
import { encodeDrawing } from "./encode";

/**
 * A layer's answer written in the compact form and read back is the answer
 * its JSON gives: every feature in its place, every property as it was, and
 * coordinates to a centimetre.
 */
type Properties = Record<string, unknown>;
const feature = (geometry: unknown, properties: Properties = {}) => ({ type: "Feature", geometry, properties });
const at = (x: number, y: number, properties?: Properties) => feature({ type: "Point", coordinates: [x, y] }, properties);
const answer = (features: unknown[], around: Partial<LayerRenderData> = {}) =>
  ({ ok: true, mode: "inline" as const, geojson: { type: "FeatureCollection", features }, featureCount: features.length, geometryType: "POINT" as const, ...around });

function through(given: ReturnType<typeof answer>, layerId = "layer"): LayerRenderData {
  const written = encodeDrawing(given);
  expect(written).not.toBeNull();
  return decodeDrawing(new Uint8Array(written!).buffer, layerId);
}
/** The answer as a browser reads it from JSON. */
const asJson = (given: unknown, layerId = "layer") => JSON.parse(JSON.stringify({ layerId, ...(given as object) }));
const exact = (given: ReturnType<typeof answer>) => expect(through(given)).toEqual(asJson(given));
/** Each value of one property, on points a step apart. */
const column = (...values: unknown[]) => exact(answer(values.map((value, i) => at(i, -i, { value }))));

describe("geometry", () => {
  it("keeps every kind of shape, mixed in one layer", () => {
    exact(answer([
      at(13.4, 52.5),
      feature({ type: "LineString", coordinates: [[0, 0], [1, 1], [-179.9999999, 89.1234567]] }),
      feature({ type: "Polygon", coordinates: [[[0, 0], [4, 0], [4, 4], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 1]]] }),
      feature({ type: "MultiPoint", coordinates: [[1, 2], [3, 4]] }),
      feature({ type: "MultiLineString", coordinates: [[[1, 2], [3, 4]], [[5, 6], [7, 8], [9, 10]]] }),
      feature({ type: "MultiPolygon", coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]], [[[5, 5], [6, 5], [6, 6], [5, 5]], [[5.5, 5.5], [5.6, 5.5], [5.6, 5.6], [5.5, 5.5]]]] }),
      feature({ type: "Polygon", coordinates: [] }),
      feature({ type: "MultiPolygon", coordinates: [[]] }),
    ], { geometryType: "MIXED" }));
  });
  it("keeps a coordinate of more decimals to a centimetre", () => {
    const given = [[13.377704123456789, 52.516274987654321], [-0.00000004, 1e-9], [180, -90]];
    const read = (through(answer(given.map(([x, y]) => at(x, y)))).geojson as { features: { geometry: { coordinates: number[] } }[] }).features;
    for (const [i, [x, y]] of given.entries()) {
      expect(Math.abs(read[i].geometry.coordinates[0] - x)).toBeLessThanOrEqual(0.5001e-7);
      expect(Math.abs(read[i].geometry.coordinates[1] - y)).toBeLessThanOrEqual(0.5001e-7);
      expect(String(read[i].geometry.coordinates[0]).length).toBeLessThan(13);
    }
  });
  it("keeps a line that goes on past the date line, with the trace of its arithmetic", () => {
    const given = answer([feature({ type: "LineString", coordinates: [[174.7917, -37.0081], [241.5919 + 3e-14, 33.9425]] }, { __anchor: [241.5919 + 3e-14, 33.9425] })]);
    expect(241.5919 + 3e-14).not.toBe(241.5919);
    const [line] = (through(given).geojson as { features: { geometry: { coordinates: unknown }; properties: Properties }[] }).features;
    expect(line.geometry.coordinates).toEqual([[174.7917, -37.0081], [241.5919, 33.9425]]);
    expect(line.properties.__anchor).toEqual([241.5919, 33.9425]);
  });
  it("keeps a large step between two points", () => exact(answer([at(-180, 90), at(180, -90), at(-180.5, 12.3456789), at(200, 0)])));
  it("leaves what it cannot hold to the JSON", () => {
    for (const geometry of [null, { type: "Point", coordinates: [1, 2, 3] }, { type: "Point", coordinates: [] }, { type: "Point", coordinates: [1e10, 2] },
      { type: "GeometryCollection", geometries: [] }, { type: "LineString", coordinates: [[1, 2], [3, 4, 5]] }]) {
      expect(encodeDrawing(answer([at(1, 2), feature(geometry)]))).toBeNull();
    }
    expect(encodeDrawing(answer([at(1, 2, JSON.parse('{"__proto__":1}'))]))).toBeNull();
  });
  it("keeps a shape's label anchor, and a layer's own points and shapes together", () => {
    const line = { type: "LineString", coordinates: [[1.25, 2.5], [3, 4]] };
    exact(answer([feature(line, { a: 1, __anchor: [2.1234567, 3.25] }), at(5, 6, { a: 2 }), feature(line, { a: 3, __anchor: [-2, 3] })]));
    exact(answer([at(5, 6, { __anchor: "a word" }), at(5, 6, { __anchor: [1, 2, 3] }), at(5, 6, { __anchor: null })]));
  });
});

describe("properties", () => {
  it("keeps whole numbers, large and small", () => column(0, 1, -1, 255, 256, 65_535, 65_536, 2 ** 31 - 1, -(2 ** 31)));
  it("keeps numbers past four bytes", () => column(2 ** 31, 2 ** 53 - 1, -(2 ** 40), 1e21, 1.5e-9));
  it("keeps decimals", () => column(0.1, 0.25, 6.7, -12.345, 1e-7));
  it("keeps numbers that no few decimals hold", () => column(Math.PI, -Math.E, 1 / 3, 1e300, 5e-324));
  it("keeps one value for all", () => column(7.5, 7.5, 7.5));
  it("keeps words, repeated or not", () => {
    column("Tōkyō", "Tōkyō", 'a "quoted"\nline', "", "Tōkyō", "\u2028", "😀");
    column("a", "b", "c");
  });
  it("keeps what is not there apart from what is empty", () => {
    exact(answer([at(0, 0, { a: null, b: 1 }), at(1, 0, { b: null }), at(2, 0, { a: "x" }), at(3, 0, {})]));
    column(null, null);
  });
  it("keeps truth, lists, rows and mixed columns", () => {
    column(true, false, true);
    column([1, 2], { a: { b: null } }, [], {});
    column(1, "1", true, null, [1]);
  });
  it("keeps days and moments as they were written", () => {
    column("1883-08-27", "2026-12-31", "1970-01-01");
    column("2011-03-11 05:46:24", "1985-09-19 13:17:47");
    column("2011-03-11T05:46:24.000Z", "1985-09-19T13:17:47.000Z");
  });
  it("keeps parts of a second as they were written, in less room than their text", () => {
    const moments = ["2011-03-11 05:46:24", "2011-03-11 05:46:24.5", "1985-09-19 13:17:47.07", "1960-05-22 19:11:20.123456"];
    column(...moments);
    column(...moments.map((moment) => `${moment.replace(" ", "T")}Z`));
    const header = (...values: string[]) => { const written = encodeDrawing(answer(values.map((value, i) => at(i, 0, { value }))))!; return written.subarray(4, 4 + written.readUInt32LE(0)).toString(); };
    expect(header(...moments)).toContain('"as":"seconds","between":" ","behind":""');
    column("2011-03-11 05:46:24.50", "2011-03-11 05:46:24.5");
    column("2011-03-11 05:46:24.0", "2011-03-11 05:46:24.5");
    column("2011-03-11 05:46:24.1234567", "2011-03-11 05:46:24.5");
  });
  it("keeps the times of as many features as a layer draws", () => {
    exact(answer(Array.from({ length: 150_000 }, (_, i) => at(i % 180, 0, { value: `2011-03-11 05:46:24${i % 10 ? `.${i % 10}` : ""}` }))));
  });
  it("keeps texts that only look like moments", () => {
    column("2026-02-30", "2026-02-28");
    column("2026-12-31", "soon");
    column("2011-03-11 24:00:00", "2011-03-11 05:46:24");
    column("2150-03-11 05:46:24", "2011-03-11 05:46:24");
  });
  it("keeps the order of the properties", () => {
    const given = answer([at(0, 0, { zone: 1, area: 2, magnitude: 3 })]);
    const [read] = (through(given).geojson as { features: { properties: Properties }[] }).features;
    expect(Object.keys(read.properties)).toEqual(["zone", "area", "magnitude"]);
  });
});

it("keeps what stands around the features, for the layer that was asked", () => {
  const given = answer([at(1, 2)], { liveFiltered: true, intervalFields: ["lasted"], nestedFields: { tags: "JSON" }, tooLargeFor: ["arc"] });
  expect(through(given, "another")).toEqual(asJson(given, "another"));
});
it("keeps an answer without features", () => exact(answer([], { geometryType: null })));

it("keeps thousands of rows, and takes less room than their JSON", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  const features = Array.from({ length: 5_000 }, () => at(Math.round(random() * 3.6e6 - 1.8e6) / 1e4, Math.round(random() * 1.8e6 - 9e5) / 1e4, {
    magnitude: 5 + Math.round(random() * 40) / 10, depth: random() < 0.1 ? null : Math.round(random() * 7e3) / 10, share: random(),
    at: new Date(Math.round(random() * 1.7e9) * 1000).toISOString().slice(0, 19).replace("T", " "), kind: ["Shallow", "Deep"][random() < 0.5 ? 0 : 1],
  }));
  const given = answer(features);
  exact(given);
  expect(encodeDrawing(given)!.length).toBeLessThan(JSON.stringify(given).length / 4);
});

it("refuses a drawing that was cut off", () => {
  const written = new Uint8Array(encodeDrawing(answer([at(1, 2, { a: "x" }), at(3, 4, { a: "y" })]))!);
  expect(() => decodeDrawing(written.slice(0, -1).buffer, "layer")).toThrow();
});

import { describe, expect, it } from "vitest";
import type { TableBox } from "@/lib/table-extents";
import { CHOOSE_PROJECTION, NEXT_TO_YOUR_DATA, SWAPPED_DEGREES, mostlyNotDegrees, suggestProjection, tellingPairs, type Pair, type Place } from "./suggest-projection";

const BERLIN: TableBox = [13.1, 52.35, 13.75, 52.67];
const METRES: Pair = [391779, 5820072];
const many = <T,>(n: number, value: T): T[] => Array.from({ length: n }, () => value);

describe("whether a pair of columns holds degrees", () => {
  it.each<[string, (readonly [unknown, unknown])[], boolean]>([
    ["degrees", [[13.4, 52.5], [-73.9, 40.7]], false],
    ["metres", [METRES, METRES], true],
    ["most of them metres", [METRES, METRES, [13.4, 52.5]], true],
    ["half of them metres", [METRES, [13.4, 52.5]], false],
    ["a few mistakes among degrees", [[13.4, 52.5], [13.4, 52.5], [1340, 52.5]], false],
    ["metres beside rows that say nothing", [METRES, [0, 0], [0, 0], [0, 0], [null, 5820072], [391779, null], [Number.NaN, 1]], true],
    ["nothing at all", [[0, 0], [null, null]], false],
    ["on the edge of the world", [[180, 90], [-180, -90]], false],
  ])("%s", (_name, rows, expected) => {
    expect(mostlyNotDegrees(tellingPairs(rows))).toBe(expected);
  });
});

describe("the projection that puts the rows next to a table", () => {
  const at = (place: Place, n = 10) => many(n, place);
  const IN_BERLIN: Place = [13.4, 52.52], FAR: Place = [7.4, 52.5];
  const pairs = (n = 10) => many(n, METRES);
  const none = { epsg: null, reason: CHOOSE_PROJECTION };
  const chosen = { epsg: 25833, reason: NEXT_TO_YOUR_DATA };
  const both = [{ epsg: 25832, places: at(FAR) }, { epsg: 25833, places: at(IN_BERLIN) }];

  it("is the only one that does", () => {
    expect(suggestProjection(pairs(), both, [BERLIN])).toEqual(chosen);
  });

  it.each<[string, readonly TableBox[]]>([
    ["no other table", []],
    ["only a table elsewhere", [[-74.3, 40.5, -73.7, 40.9]]],
    ["only a table of the whole world", [[-180, -90, 180, 90]]],
    ["a table next to each of two", [BERLIN, [7.3, 52.4, 7.6, 52.6]]],
  ])("is none with %s", (_name, boxes) => {
    expect(suggestProjection(pairs(), both, boxes)).toEqual(none);
  });

  it("is not kept from one by a table of the whole world beside it", () => {
    expect(suggestProjection(pairs(), both, [[-180, -90, 180, 90], BERLIN])).toEqual(chosen);
  });

  it.each<[string, TableBox, boolean]>([
    ["499 km high", [13, 50, 14, 50 + 499 / 110.57], true],
    ["501 km high", [13, 50, 14, 50 + 501 / 110.57], false],
    ["as wide in degrees as 500 km are at its latitude", [10, 52, 17, 53], true],
    ["wider", [10, 52, 17.6, 53], false],
  ])("counts a table %s: %s", (_name, box, counts) => {
    expect(suggestProjection(pairs(), [{ epsg: 25833, places: at(IN_BERLIN) }], [box]).epsg).toBe(counts ? 25833 : null);
  });

  it("takes nine of ten rows, and the ones that land nowhere do not", () => {
    const readings = (near: number) => [{ epsg: 25833, places: [...many(near, IN_BERLIN), ...many(20 - near, null)] }];
    expect(suggestProjection(pairs(20), readings(18), [BERLIN]).epsg).toBe(25833);
    expect(suggestProjection(pairs(20), readings(17), [BERLIN]).epsg).toBeNull();
  });

  it("needs them all next to one table, not some next to each of two", () => {
    const places = [...many(5, IN_BERLIN), ...many(5, FAR)];
    expect(suggestProjection(pairs(), [{ epsg: 25833, places }], [BERLIN, [7.3, 52.4, 7.6, 52.6]]).epsg).toBeNull();
  });

  it("reaches 50 km around a box, in every direction and across the date line", () => {
    const near = (place: Place, box: TableBox) => suggestProjection(pairs(), [{ epsg: 3857, places: at(place) }], [box]).epsg !== null;
    const point: TableBox = [13, 52, 13, 52];
    expect(near([13, 52 + 49 / 110.57], point)).toBe(true);
    expect(near([13, 52 + 51 / 110.57], point)).toBe(false);
    expect(near([13 + 49 / (111.32 * Math.cos((52 * Math.PI) / 180)), 52], point)).toBe(true);
    expect(near([13 + 51 / (111.32 * Math.cos((52 * Math.PI) / 180)), 52], point)).toBe(false);
    // 40 km up and 40 km along are more than 50 km away.
    expect(near([13 + 40 / 68.5, 52 + 40 / 110.57], point)).toBe(false);
    expect(near([-179.8, 0], [179.8, -0.1, 179.9, 0.1])).toBe(true);
    expect(near([Infinity, 52], point)).toBe(false);
  });

  it("asks for the swap where the numbers are degrees the other way round", () => {
    expect(suggestProjection(many(10, [-33.87, 151.21] as Pair), [{ epsg: 27700, places: at(IN_BERLIN) }], [BERLIN])).toEqual({ epsg: null, reason: SWAPPED_DEGREES });
  });
});

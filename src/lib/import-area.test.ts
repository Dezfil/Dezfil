import { describe, expect, it } from "vitest";
import { bboxAreaKm2, isBbox, type Bbox } from "./bbox";
import { cutToLimit, startArea, startBox, type PlacedTable } from "./import-area";

const BERLIN: Bbox = [13.09, 52.34, 13.76, 52.68];
const POTSDAM: Bbox = [12.89, 52.34, 13.17, 52.51];
const NEW_YORK: Bbox = [-74.26, 40.49, -73.7, 40.92];
const WORLD: Bbox = [-180, -90, 180, 83.6];
const on = (day: number, box: Bbox): PlacedTable => ({ box, changed: `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z` });

describe("the box an import starts from", () => {
  it.each<[string, PlacedTable[], Bbox | null]>([
    ["no table", [], null],
    ["one table", [on(1, BERLIN)], BERLIN],
    ["one of one point", [on(1, [13.4, 52.5, 13.4, 52.5])], [13.4, 52.5, 13.4, 52.5]],
    ["Berlin changed last, New York before", [on(2, BERLIN), on(1, NEW_YORK)], BERLIN],
    ["New York changed last", [on(1, BERLIN), on(2, NEW_YORK)], NEW_YORK],
    ["one that overlaps the last, and one that does not", [on(1, POTSDAM), on(3, BERLIN), on(2, NEW_YORK)], [12.89, 52.34, 13.76, 52.68]],
    ["one that overlaps only the joined one", [on(3, [0, 0, 1, 1]), on(2, [1, 1, 2, 2]), on(1, [2, 2, 3, 3])], [0, 0, 2, 2]],
    ["the whole world, changed last", [on(1, BERLIN), on(2, WORLD)], BERLIN],
    ["the whole world alone", [on(1, WORLD)], null],
    ["across the date line, whose box goes around the world", [on(1, [-179, -20, 179, -15])], null],
  ])("%s", (_case, tables, expected) => {
    expect(startBox(tables)).toEqual(expected);
  });
});

describe("the area an import starts with", () => {
  it("leaves a small margin around the data", () => {
    const area = startArea(BERLIN, 25_000)!;
    expect(area[0]).toBeCloseTo(13.09 - 0.0335, 6);
    expect(area[1]).toBeCloseTo(52.34 - 0.017, 6);
    expect(area[2]).toBeCloseTo(13.76 + 0.0335, 6);
    expect(area[3]).toBeCloseTo(52.68 + 0.017, 6);
  });

  it("gives one point an area of two kilometres by two", () => {
    const area = startArea([13.4, 52.5, 13.4, 52.5], 25_000)!;
    expect(isBbox(area)).toBe(true);
    expect(bboxAreaKm2(area)).toBeCloseTo(4, 1);
  });

  it.each([5_000, 25_000, 1])("cuts what is bigger than %i km² to the limit around its middle", (limit) => {
    const germany: Bbox = [5.87, 47.27, 15.04, 55.06];
    const area = startArea(germany, limit)!;
    expect(bboxAreaKm2(area)).toBeLessThanOrEqual(limit);
    expect(bboxAreaKm2(area)).toBeGreaterThan(limit * 0.98);
    expect((area[0] + area[2]) / 2).toBeCloseTo((5.87 + 15.04) / 2, 6);
    expect((area[1] + area[3]) / 2).toBeCloseTo((47.27 + 55.06) / 2, 6);
  });

  it("cuts nothing without a limit, and nothing that fits it to the last bit", () => {
    expect(cutToLimit(BERLIN, null)).toBe(BERLIN);
    expect(cutToLimit(BERLIN, bboxAreaKm2(BERLIN))).toBe(BERLIN);
    expect(bboxAreaKm2(cutToLimit(BERLIN, bboxAreaKm2(BERLIN) - 1e-6))).toBeLessThan(bboxAreaKm2(BERLIN));
  });

  it("stays on the map at its edges, and is none beyond them", () => {
    expect(startArea([179.9, 84.9, 180, 90], null)).toEqual([expect.any(Number), expect.any(Number), 180, 85]);
    expect(isBbox(startArea([-180, -10, -179.9, -9], 25_000))).toBe(true);
    expect(startArea([0, -90, 0, -90], 25_000)).toBeNull();
  });
});

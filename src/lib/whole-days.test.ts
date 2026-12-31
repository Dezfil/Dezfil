import { describe, expect, it } from "vitest";
import { daySpan, holdsDaysOnly, wholeDays } from "./whole-days";

describe("a window on a column of days", () => {
  it.each([
    [["2025-05-02", "2025-05-04"], ["2025-05-02", "2025-05-04"]],
    [["2025-05-02T00:00:00", "2025-05-04 00:00"], ["2025-05-02", "2025-05-04"]],
    // A day lies at its midnight: one that begins before the window is not in it.
    [["2025-05-02T00:00:00.000001", "2025-05-04T23:59:59.999999"], ["2025-05-03", "2025-05-04"]],
    [["2025-12-31T10:36", "2026-01-01T24:00"], ["2026-01-01", "2026-01-02"]],
    [[null, "2025-05-04T10:36:00"], [null, "2025-05-04"]],
    [["2025-05-02", null], ["2025-05-02", null]],
    // Between two midnights there is no day to name.
    [["2025-05-02T10:36:00", "2025-05-02T20:00:00"], ["2025-05-02T10:36:00", "2025-05-02T20:00:00"]],
  ])("%j takes in the days %j", ([min, max], [first, last]) => {
    expect(wholeDays({ field: "day", min, max }, true)).toEqual({ field: "day", min: first, max: last });
  });

  it("is any other column's as it is stored", () => {
    const window = { min: "2025-05-02T10:36:00", max: "2025-05-04T10:36:00" };
    expect(wholeDays(window, false)).toBe(window);
    expect(["DATE", "TIMESTAMP", "TIMESTAMP WITH TIME ZONE", undefined].map(holdsDaysOnly)).toEqual([true, false, false, false]);
  });

  it("is a day wide at least on the track", () => {
    const at = (day: number, hour = 0) => Date.UTC(1969, 11, day, hour);
    expect(daySpan([at(2), at(4)])).toEqual([at(2), at(5)]);
    expect(daySpan([at(2), at(2)])).toEqual([at(2), at(3)]);
    expect(daySpan([at(2, 10), at(4, 10)])).toEqual([at(3), at(5)]);
    expect(daySpan([at(2, 10), at(2, 20)])).toEqual([at(2), at(3)]);
    expect(daySpan([at(5), at(2)])).toEqual([at(5), at(6)]);
  });
});

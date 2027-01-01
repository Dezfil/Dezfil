import { describe, expect, it } from "vitest";
import { boundFromWords, boundInWords, endFromWords, endInWords, readsByColumn } from "./time-bound";
import { isTimeBound } from "./viz";

describe("a time bound in words", () => {
  it.each([
    ["2025-06-15", "15 Jun 2025"],
    ["2025-06-15T00:00:00", "15 Jun 2025"],
    ["2025-06-15 08:30", "15 Jun 2025, 08:30"],
    ["2025-06-15T08:30:00", "15 Jun 2025, 08:30"],
    ["2025-06-15T08:30:12", "15 Jun 2025, 08:30:12"],
    ["2025-06-15T00:00:12", "15 Jun 2025, 00:00:12"],
    ["2025-06-15T00:00:00.000001", "15 Jun 2025, 00:00:00.000001"],
    ["0044-03-15", "0044-03-15"],
  ])("%s reads %s, and names the same moment again", (bound, words) => {
    expect(boundInWords(bound)).toBe(words);
    const again = boundFromWords(words)!;
    expect(isTimeBound(again)).toBe(true);
    const full = (b: string) => `${b.replace(" ", "T")}${b.length === 10 ? "T00:00:00" : b.length === 16 ? ":00" : ""}`;
    expect(full(again)).toBe(full(bound));
  });

  it("takes a day in numbers alone where they can be read in one way, with its time or without", () => {
    expect(["31.12.25", "31/12/25", " 1.2.2025 ", "31.12.25 08:30", "31/12/2025, 08:30:15"].map(boundFromWords)).toEqual(
      ["2025-12-31", "2025-12-31", "2025-02-01", "2025-12-31T08:30", "2025-12-31T08:30:15"]);
    expect(endFromWords("31.12.25", "TIMESTAMP")).toBe("2025-12-31T23:59:59.999999");
    expect(["25-12-31", "31-12-25", "1/2/25", "1/2/2025", "31.2.25", "31.12", "31.12-25", "31.12.225"].map(boundFromWords)).toEqual(Array(8).fill(null));
    // Spaces are read like dashes: a year in full says which number is which.
    expect(["31 12 2025", "2025 12 31", "31 12 2025 08:30", "31 12 2025, 08:30"].map(boundFromWords)).toEqual(
      ["2025-12-31", "2025-12-31", "2025-12-31T08:30", "2025-12-31T08:30"]);
    expect(["31 12 25", "3 4 2025", "31 12-2025", "31 2 2025"].map(boundFromWords)).toEqual(Array(4).fill(null));
  });

  it("names the end of a day by its hour 24, as the engine reads it", () => {
    expect([boundFromWords("2025-06-15T24:00"), boundFromWords("31 Jun 2025, 24:00")]).toEqual(["2025-06-15T24:00", null]);
  });

  it("takes a day typed as the end as all of that day, and reads it back as the day", () => {
    const end = endFromWords("7 Aug 2025", "TIMESTAMP")!;
    expect([end, endFromWords("2025-08-07", "TIMESTAMP WITH TIME ZONE"), endFromWords("7 Aug 2025")]).toEqual(Array(3).fill("2025-08-07T23:59:59.999999"));
    expect(isTimeBound(end)).toBe(true);
    expect(endInWords(end, "TIMESTAMP")).toBe("7 Aug 2025");
    expect(endInWords("2025-08-07 23:59:59.999", "TIMESTAMP")).toBe("7 Aug 2025");
    // A time that is typed is that time, and pure days end with the day.
    expect(endFromWords("7 Aug 2025, 00:00", "TIMESTAMP")).toBe("2025-08-07T00:00");
    expect(endFromWords("7 Aug 2025", "DATE")).toBe("2025-08-07");
    expect(endFromWords("last summer", "TIMESTAMP")).toBeNull();
  });

  it.each(["2025-08-07", "2025-08-07T00:00", "2025-08-07 00:00:00"])("says of the stored end %s that it is midnight, but for a pure day", (end) => {
    expect(endInWords(end, "TIMESTAMP")).toBe("7 Aug 2025, 00:00");
    expect(endInWords(end, "DATE")).toBe("7 Aug 2025");
    expect(endInWords(end)).toBe("7 Aug 2025");
    expect(readsByColumn(end)).toBe(true);
  });

  it("reads any other end as it reads a start", () => {
    for (const end of ["2025-08-07T08:30:00", "2025-08-07T00:00:00.000001", "0044-03-15"]) {
      expect(endInWords(end, "TIMESTAMP")).toBe(boundInWords(end));
    }
    expect([readsByColumn("2025-08-07T08:30:00"), readsByColumn("2025-08-07T23:59:59.999999"), readsByColumn(null)]).toEqual([false, false, false]);
  });

  it.each(["", "15", "Jun 2025", "15 Jux 2025", "0 Jun 2025", "31 Jun 2025", "15 Jun 2025, 8", "15 Jun 2025, 24:30", "2025-13-01", "now"])(
    "%s names none", (text) => expect(boundFromWords(text)).toBeNull(),
  );
});

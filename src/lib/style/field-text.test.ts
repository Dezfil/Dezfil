import { describe, expect, it } from "vitest";
import { fieldText, isEmptyValue, namesSomething } from "./field-text";

describe("a number in the pop-up and the hint", () => {
  it.each<[string, unknown, string]>([
    ["population", 397000, "397,000"],
    ["collisions", 1234, "1234"],
    ["area", 12345.678, "12,345.678"],
    ["balance", -20000, "-20,000"],
    ["share", 0.00001234, "0.00001234"],
    ["share", 1234.5, "1234.5"],
    ["trace", 1.5e-9, "1.5e-9"],
    ["people", 1234567, "1,234,567"],
    ["people", 10000, "10,000"],
    ["people", 9999, "9999"],
    ["zero", 0, "0"],
    // Past what a browser holds exactly: the digits it got, not rounder ones.
    ["mass", 1234567890123456789, "1,234,567,890,123,456,800"],
    ["mass", 1e21, "1e+21"],
    // A number that names something keeps its digits.
    ["id", 12345678, "12345678"],
    ["osm_id", 240109189, "240109189"],
    ["year", 2025, "2025"],
    ["plz_2024", 10115, "10115"],
    ["postcode", 10115, "10115"],
  ])("writes %s %s as %s", (field, value, text) => {
    expect(fieldText(field, value)).toBe(text);
  });

  it("shows a dash for an empty value, and everything else as it is", () => {
    expect([null, undefined, "", "  "].map((value) => fieldText("name", value))).toEqual(["—", "—", "—", "—"]);
    expect([false, 0, "0", "12345"].map((value) => fieldText("name", value))).toEqual(["false", "0", "0", "12345"]);
    expect([null, "", " ", 0, false, "x"].map(isEmptyValue)).toEqual([true, true, true, false, false, false]);
  });
});

describe("a field whose numbers name something", () => {
  it.each(["id", "ID", "osm_id", "osmId", "OSMId", "OBJECTID", "country code", "code", "tag-key", "zip", "ZIP5", "Postcode", "postCode", "plz", "PLZ2024", "plz_2024", "year", "built_year", "Jahr", "gemeindeschlüssel key", "date", "h3", "H3_index", "cell", "geohash"])("knows %s", (field) => {
    expect(namesSomething(field)).toBe(true);
  });

  // The word has to stand by itself: a part of a longer one says nothing.
  it.each(["population", "paid", "grid", "width", "valid", "monkeys", "years", "encoded", "number_of_people", "idle", "zipper", "bach3", "h30", "cell_count", "Σ", ""])("counts with %s", (field) => {
    expect(namesSomething(field)).toBe(false);
  });
});

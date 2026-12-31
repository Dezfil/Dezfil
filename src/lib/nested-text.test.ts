import { describe, expect, it } from "vitest";
import { isNestedType, nestedText } from "./nested-text";

/**
 * A list, a row, a map or a document as a person reads it on the map: its
 * values with their names, and none of the signs that hold them together.
 */
const NAMES = 'STRUCT("primary" VARCHAR, common MAP(VARCHAR, VARCHAR), rules STRUCT(variant VARCHAR)[])';

describe("a value that holds others", () => {
  it.each<[string, string, unknown, string]>([
    ["a list", "VARCHAR[]", ["bus", "tram"], "bus, tram"],
    ["a list of numbers", "INTEGER[3]", [1, 2.5, 12000], "1, 2.5, 12000"],
    ["a row", "STRUCT(open BOOLEAN, level INTEGER)", { open: true, level: 0 }, "open: true, level: 0"],
    ["what a row holds, without what is empty in it", NAMES, { primary: "Mitte", common: { de: "Mitte", fr: "Centre" }, rules: null }, "primary: Mitte, common: (de: Mitte, fr: Centre)"],
    ["a list of rows", "STRUCT(dataset VARCHAR, record_id VARCHAR)[]", [{ dataset: "OpenStreetMap", record_id: "w12" }, { dataset: "Esri", record_id: null }], "(dataset: OpenStreetMap, record_id: w12), (dataset: Esri)"],
    ["a list of one row", "STRUCT(dataset VARCHAR)[]", [{ dataset: "Esri" }], "dataset: Esri"],
    ["a document", "JSON", { a: { b: [1, null, ""] } }, "a: (b: 1)"],
    ["a document that is a text", "JSON", "just this", "just this"],
  ])("reads as text: %s", (_what, type, value, text) => {
    expect(nestedText(value, type)).toBe(text);
    // Tiles hold it as the text of its JSON.
    expect(nestedText(typeof value === "string" ? value : JSON.stringify(value), type)).toBe(text);
  });

  it.each([[[]], [{}], [[null, ""]], [{ a: null, b: [] }]])("is empty where nothing is in it: %j", (value) => {
    expect(nestedText(value, "JSON")).toBe("");
  });

  it("says the time differences in it in words, and leaves a time of day as it is", () => {
    expect(nestedText(["1 day 02:00:00", "00:30:00"], "INTERVAL[]")).toBe("1 day 2 hours, 30 minutes");
    expect(nestedText({ waits: "02:00:00", opens: "02:00:00" }, "STRUCT(waits INTERVAL, opens TIME)")).toBe("waits: 2 hours, opens: 02:00:00");
    expect(nestedText({ morning: "02:00:00" }, "MAP(VARCHAR, INTERVAL)")).toBe("morning: 2 hours");
    expect(nestedText({ late: "02:00:00" }, "UNION(late INTERVAL, note VARCHAR)")).toBe("late: 2 hours");
  });

  it("without a type is read as it is, and a text that only looks like one stays a text", () => {
    expect(nestedText({ a: 1 }, undefined)).toBe("a: 1");
    expect(nestedText("[draft] {x}", "VARCHAR[]")).toBe("[draft] {x}");
  });

  it("is told by its type", () => {
    expect(["VARCHAR[]", "INTEGER[3]", NAMES, "MAP(VARCHAR, INTEGER)", "UNION(a INTEGER)", "JSON"].map(isNestedType)).toEqual(Array(6).fill(true));
    expect(["VARCHAR", "INTERVAL", "DECIMAL(18,3)", "ENUM('a[]', 'STRUCT(')", "TIMESTAMP WITH TIME ZONE", "BLOB"].map(isNestedType)).toEqual(Array(6).fill(false));
  });
});

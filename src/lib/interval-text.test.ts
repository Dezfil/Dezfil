import { describe, expect, it } from "vitest";
import { cellText, intervalWords, readsIntervals } from "./interval-text";

const HOUR = 3_600_000_000;
const interval = (months: number, days: number, micros: number | string) => ({ months, days, micros: String(micros) });

/** A time difference as an answer holds it, as the engine writes it into a
 * layer's answer and a file, and in words. */
const CASES: [words: string, value: ReturnType<typeof interval>, engine: string][] = [
  ["1 day 2 hours", interval(0, 1, 2 * HOUR), "1 day 02:00:00"],
  ["2 hours", interval(0, 0, 2 * HOUR), "02:00:00"],
  ["1 hour 1 minute 1 second", interval(0, 0, HOUR + 61_000_000), "01:01:01"],
  ["100 hours", interval(0, 0, 100 * HOUR), "100:00:00"],
  ["3 days", interval(0, 3, 0), "3 days"],
  // Months hold no fixed number of days, so neither turns into the other.
  ["1 year 2 months 3 days", interval(14, 3, 0), "1 year 2 months 3 days"],
  ["1 month 40 days", interval(1, 40, 0), "1 month 40 days"],
  ["2 years", interval(24, 0, 0), "2 years"],
  // Nothing at all, and less than nothing: every part says its own sign.
  ["0 seconds", interval(0, 0, 0), "00:00:00"],
  ["-1 day", interval(0, -1, 0), "-1 day"],
  ["-1 hour -30 minutes", interval(0, 0, -1.5 * HOUR), "-01:30:00"],
  ["-1 year -2 months", interval(-14, 0, 0), "-1 year -2 months"],
  ["1 month -3 days", interval(1, -3, 0), "1 month -3 days"],
  ["1 year -2 days 3 hours", interval(12, -2, 3 * HOUR), "1 year -2 days 03:00:00"],
  ["3 days -2 hours", interval(0, 3, -2 * HOUR), "3 days -02:00:00"],
  // Parts of a second, down to a millionth.
  ["1.5 seconds", interval(0, 0, 1_500_000), "00:00:01.5"],
  ["0.25 seconds", interval(0, 0, 250_000), "00:00:00.25"],
  ["-0.25 seconds", interval(0, 0, -250_000), "-00:00:00.25"],
  ["0.000001 seconds", interval(0, 0, 1), "00:00:00.000001"],
  ["1 minute 0.5 seconds", interval(0, 0, 60_500_000), "00:01:00.5"],
  // As long as the engine can hold, past what a number holds exactly.
  ["2562047788 hours 54.775807 seconds", interval(0, 0, "9223372036854775807"), "2562047788:00:54.775807"],
];

describe("a time difference in words", () => {
  it.each(CASES)("%s", (words, value, engine) => {
    expect(intervalWords(value)).toBe(words);
    expect(cellText(value)).toBe(words);
    expect(readsIntervals(engine)).toBe(words);
  });

  it("is nothing else than a time difference", () => {
    for (const value of [null, undefined, "", "1 day 02:00:00", 3, true, [], [1], {}, { months: 1 }, { months: 1, days: 2 }, { months: 1, days: 2, micros: 3 }, { months: 1, days: 2, micros: "3", more: 4 },
      { months: "1", days: 2, micros: "3" }, { months: 1.5, days: 2, micros: "3" }, { months: 1, days: 2, micros: "three" }, { type: "Point", coordinates: [1, 2] }]) {
      expect(intervalWords(value), JSON.stringify(value)).toBeNull();
    }
  });

  it("leaves a text the engine did not write for one as it is", () => {
    for (const text of ["", " ", "soon", "3 days ago", "day", "1 week", "2024-03-01 10:00:00", "1:2:3"]) expect(readsIntervals(text)).toBe(text);
  });
});

describe("a cell's text", () => {
  const waited = interval(0, 1, 2 * HOUR), looks = interval(1, 2, 3), LOOKS = 'STRUCT("months" INTEGER, "days" INTEGER, micros VARCHAR)';

  it("goes by the column's type: a row that only looks like a time difference stays a row", () => {
    expect(cellText(waited, "INTERVAL")).toBe("1 day 2 hours");
    expect(cellText(looks, LOOKS)).toBe('{"months":1,"days":2,"micros":"3"}');
    expect(cellText([looks], `${LOOKS}[]`)).toBe('[{"months":1,"days":2,"micros":"3"}]');
    // Nothing says what such a value is, so its three parts do.
    expect(cellText(waited)).toBe("1 day 2 hours");
    expect(cellText([waited])).toBe('["1 day 2 hours"]');
  });

  /** Types as the engine writes them, with the values its answers hold. */
  it.each<[type: string, value: unknown, text: unknown]>([
    ["INTERVAL[]", [waited, null], ["1 day 2 hours", null]],
    ["INTERVAL[2][]", [[waited, null]], [["1 day 2 hours", null]]],
    ["VARCHAR[]", ["a", "b"], ["a", "b"]],
    ["STRUCT(waited INTERVAL, n INTEGER)", { waited, n: 1 }, { waited: "1 day 2 hours", n: 1 }],
    ["MAP(VARCHAR, INTERVAL)", [{ key: "first", value: waited }], [{ key: "first", value: "1 day 2 hours" }]],
    ["MAP(INTERVAL, DECIMAL(4,1))", [{ key: waited, value: "1.5" }], [{ key: "1 day 2 hours", value: "1.5" }]],
    ['UNION("num" INTEGER, span INTERVAL)', { tag: "span", value: waited }, { tag: "span", value: "1 day 2 hours" }],
    [`STRUCT("in" INTERVAL[], look ${LOOKS})[]`, [{ in: [waited], look: looks }], [{ in: ["1 day 2 hours"], look: looks }]],
    // Names and values that hold the word, a bracket, a comma or a quote.
    [`STRUCT("a ""b"" , INTERVAL" INTERVAL, k ENUM('INTERVAL', 'x''', 'a)b'), "INTERVAL" ${LOOKS})`, { 'a "b" , INTERVAL': waited, k: "a)b", INTERVAL: looks }, { 'a "b" , INTERVAL': "1 day 2 hours", k: "a)b", INTERVAL: looks }],
    [`STRUCT("INTERVAL" ${LOOKS})`, { INTERVAL: looks }, { INTERVAL: looks }],
  ])("reads what is within %s", (type, value, text) => {
    expect(JSON.parse(cellText(value, type))).toEqual(text);
    expect(JSON.parse(cellText(value, type, 2))).toEqual(text);
  });

  it("is every other value as it was", () => {
    expect(cellText("Mitte")).toBe("Mitte");
    expect(cellText(4.25)).toBe("4.25");
    expect(cellText(false)).toBe("false");
  });
});

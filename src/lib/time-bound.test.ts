import { describe, expect, it } from "vitest";
import { boundFromWords, boundInWords } from "./time-bound";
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

  it("names the end of a day by its hour 24, as the engine reads it", () => {
    expect([boundFromWords("2025-06-15T24:00"), boundFromWords("31 Jun 2025, 24:00")]).toEqual(["2025-06-15T24:00", null]);
  });

  it.each(["", "15", "Jun 2025", "15 Jux 2025", "0 Jun 2025", "31 Jun 2025", "15 Jun 2025, 8", "15 Jun 2025, 24:30", "2025-13-01", "now"])(
    "%s names none", (text) => expect(boundFromWords(text)).toBeNull(),
  );
});

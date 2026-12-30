import { describe, expect, it } from "vitest";
import type { Aggregate, LayerViz } from "../viz";
import { cellCounts, countedWords, columnWords, wordsTogether, type NamedField } from "./field-name";

describe("a column's name as words", () => {
  it.each([
    // The names that the shipped templates show.
    ["time_utc", "Time UTC"],
    ["depth_class", "Depth class"],
    ["magnitude", "Magnitude"],
    ["magnitude_type", "Magnitude type"],
    ["depth_km", "Depth km"],
    ["plate_a", "Plate a"],
    ["iata", "IATA"],
    ["busier_airport", "Busier airport"],
    ["km_to_facility", "Km to facility"],
    ["people_beyond_5km", "People beyond 5km"],
    // "_" and "-" are spaces, several are one, none is left at the ends.
    ["__north--south_", "North south"],
    ["__proto__", "Proto"],
    // A small letter before a capital ends a word.
    ["occurredAt", "Occurred at"],
    ["countryISO", "Country ISO"],
    ["countryISOCode", "Country ISOCode"],
    ["plateA", "Plate A"],
    ["PopEst", "Pop est"],
    ["Pop_Est", "Pop Est"],
    // Letters and digits are never parted.
    ["5km", "5km"],
    ["h3_cell", "H3 cell"],
    ["t2024roads", "T2024roads"],
    // Capitals stay.
    ["POP_EST", "POP EST"],
    ["ISO_A3", "ISO A3"],
    // The six short names, as whole words, however they are written.
    ["osm_id", "OSM ID"],
    ["osmId", "OSM ID"],
    ["Url", "URL"],
    ["iso_code", "ISO code"],
    ["ids_utcs", "Ids utcs"],
    ["gps_ip", "Gps ip"],
  ])("%s becomes %s", (name, words) => expect(columnWords(name)).toBe(words));

  it.each(["addr:street", "Population (2020)", "Median income", "count(*)", "a.b_c", "area_km²", "price_€", " a_b", "🚲_lanes"])(
    "%s has another sign in it and stays", (name) => expect(columnWords(name)).toBe(name));

  it.each(["_", "--", "_-_", ""])("nothing would be left of “%s”, which stays", (name) => expect(columnWords(name)).toBe(name));

  it.each([
    ["accents as signs of their own", "e\u0301tat_prive\u0301", "E\u0301tat prive\u0301"],
    ["an accent before a capital", "cafe\u0301Total", "Cafe\u0301 total"],
    ["an accent on the capital", "prixE\u0301tat", "Prix e\u0301tat"],
    ["accents in the letter", "état_privé", "État privé"],
    ["a script without capitals", "نام_شهر", "نام شهر"],
    ["the joiner that Persian writes with", "نام_خیابان\u200cها", "نام خیابان\u200cها"],
    ["a script with marks", "शहर_का_नाम", "शहर का नाम"],
    ["Chinese", "人口_密度", "人口 密度"],
    ["Arabic digits", "سنة_٢٠٢٤", "سنة ٢٠٢٤"],
    ["Greek", "πλήθος_ατόμων", "Πλήθος ατόμων"],
    ["Cyrillic", "районГорода", "Район города"],
    // Its capitals are for whole lines, and most fonts lack them.
    ["Georgian", "ქალაქის_სახელი", "ქალაქის სახელი"],
    // One letter that would become two.
    ["a sharp s in front", "ßtrasse_nr", "ßtrasse nr"],
    ["a dotted capital I after a word", "adresİlk", "Adres İlk"],
  ])("reads %s", (_case, name, words) => expect(columnWords(name)).toBe(words));

  it("follows no reader's language", () => {
    // Turkish would write "İnsan" and "ıD".
    expect(columnWords("insan_id")).toBe("Insan ID");
  });

  it("says the same when it is asked again", () => {
    for (const name of ["occurredAt", "osm_id", "countryISOCode", "نام_شهر", "PopEst"]) {
      expect(columnWords(columnWords(name))).toBe(columnWords(name));
    }
  });

  it("begins small inside a sentence, unless the name does not", () => {
    expect(["depth_class", "occurredAt", "iata", "POP_EST", "Median income", "Price"].map((name) => columnWords(name, true)))
      .toEqual(["depth class", "occurred at", "IATA", "POP EST", "Median income", "Price"]);
  });
});

describe("what is counted, as words", () => {
  it.each<[Aggregate, string, string]>([
    [{ fn: "count" }, "Count", "count"],
    [{ fn: "sum", attribute: "population" }, "Sum of population", "sum of population"],
    [{ fn: "avg", attribute: "price" }, "Average of price", "average of price"],
    [{ fn: "min", attribute: "price" }, "Lowest price", "lowest price"],
    [{ fn: "max", attribute: "osm_id" }, "Highest OSM ID", "highest OSM ID"],
    [{ fn: "sum", attribute: "Population (2020)" }, "Sum of Population (2020)", "sum of Population (2020)"],
  ])("%j", (counts, alone, inside) => {
    expect(countedWords(counts)).toBe(alone);
    expect(countedWords(counts, true)).toBe(inside);
  });

  it("is told by how the layer is drawn, never by a column's name", () => {
    const sum: Aggregate = { fn: "sum", attribute: "population" };
    const hexagons: LayerViz = { type: "hexbin", cellKm: 1, aggregate: sum };
    expect(cellCounts(hexagons, "value")).toBe(sum);
    expect(cellCounts({ ...hexagons, type: "grid" }, "count")).toEqual({ fn: "count" });
    expect(cellCounts(hexagons, "population")).toBeUndefined();
    expect(cellCounts({ type: "points" }, "value")).toBeUndefined();
    expect(cellCounts(undefined, "count")).toBeUndefined();
  });
});

describe("names that stand in one list", () => {
  const together = (fields: (string | NamedField)[], inside?: boolean) => {
    const named = fields.map((field) => (typeof field === "string" ? { name: field } : field));
    const words = wordsTogether(named, inside);
    return named.map(({ name }) => words(name));
  };

  it.each([
    ["two that would read the same keep their own", ["plate_a", "plate-a", "name"], ["plate_a", "plate-a", "Name"]],
    ["three too", ["occurred_at", "occurredAt", "occurred-at"], ["occurred_at", "occurredAt", "occurred-at"]],
    ["one that the rule leaves alone counts", ["median_income", "Median income"], ["median_income", "Median income"]],
    ["a capital in front is not enough to tell them apart", ["depth", "Depth"], ["depth", "Depth"]],
    ["a letter and its mark, together or apart, read the same", ["cafe\u0301Total", "caf\u00e9_total"], ["cafe\u0301Total", "caf\u00e9_total"]],
    ["one column twice is one column", ["depth_class", "depth_class"], ["Depth class", "Depth class"]],
  ])("%s", (_case, names, words) => expect(together(names)).toEqual(words));

  it("settles it the same way inside a sentence", () => {
    expect(together(["depth", "Depth", "plate_a"], true)).toEqual(["depth", "Depth", "plate a"]);
  });

  it("settles it for the columns that are counted", () => {
    expect(together([
      { name: "value", counts: { fn: "sum", attribute: "pop_total" } },
      { name: "avg popTotal", counts: { fn: "avg", attribute: "popTotal" } },
    ])).toEqual(["Sum of pop_total", "Average of popTotal"]);
  });

  it("does not write one count twice", () => {
    expect(together([{ name: "value", counts: { fn: "count" } }, { name: "count", counts: { fn: "count" } }])).toEqual(["value", "count"]);
  });
});

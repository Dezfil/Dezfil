import { describe, expect, it } from "vitest";
import { UNKNOWN_TABLE_MESSAGE } from "@/lib/query/engine-words";
import type { TableListing } from "../api";
import { missingTable, nameToUse, placeOf, ranIn, withTableName, wrongLetters } from "./missing-table";

/** Lena's Sources: her own datasets, and what Jonas and Ilse share with her. */
const people = { lena_vogel: "Lena Vogel", jonas_weber: "Jonas Weber", ilse_brandt: "Ilse Brandt" };
const me = "lena_vogel";
const listing = (...names: string[]): TableListing[] =>
  names.map((typed) => {
    const [owner, name] = typed.includes(".") ? typed.split(".") : [me, typed];
    return { id: typed, name, qualifiedName: typed, owner: { name: people[owner as keyof typeof people], sqlName: owner } } as unknown as TableListing;
  });
const SOURCES = listing(
  "cyclist_collisions_2025", "berlin_districts", "berlin_localities", "roads", "trips_2024", "trips_2025", "Big Trees",
  "jonas_weber.bike_lane_gaps", "jonas_weber.roads", "jonas_weber.zones", "ilse_brandt.zones", "ilse_brandt.kiezblock_filters",
);
const unknown = (position?: { line: number; column: number }) => ({ code: "sql_error", message: UNKNOWN_TABLE_MESSAGE, position });
const ask = (sql: string, position?: { line: number; column: number }, tables: TableListing[] | null = SOURCES) => missingTable(sql, unknown(position), tables, me);

describe("which table a failed query could not find", () => {
  it.each<[string, string, string[]]>([
    ["two letters wrong, at the beginning of a longer name", "cyclist_colisions", ["cyclist_collisions_2025"]],
    ["one letter too many", "berlin_disstricts", ["berlin_districts"]],
    ["two letters changed places", "raods", ["roads"]],
    ["the beginning of two names", "berlin", ["berlin_districts", "berlin_localities"]],
    ["one letter wrong in the beginning of two names", "trip", ["trips_2024", "trips_2025"]],
    ["somebody else’s, without their name and with a slip", "bike_lane_gabs", ["jonas_weber.bike_lane_gaps"]],
    ["somebody else’s name with a slip", "jonas_webber.bike_lane_gaps", ["jonas_weber.bike_lane_gaps"]],
    ["a table of the right person with a slip", "jonas_weber.bike_lane_gap", ["jonas_weber.bike_lane_gaps"]],
    ["one’s own, with a stranger’s name in front", "nobody.berlin_districts", ["berlin_districts"]],
    ["one’s own, with one’s own name in front", "lena_vogel.berlin_district", ["berlin_districts"]],
    ["one’s own and somebody else’s, equally close: one’s own", "road", ["roads"]],
  ])("offers the closest name: %s", (_what, typed, names) => {
    expect(ask(`SELECT * FROM ${typed}`)).toMatchObject({ is: "close", written: typed, names });
  });

  it("names the one other person who has a table of that name", () => {
    expect(ask("SELECT * FROM Bike_Lane_Gaps")).toMatchObject({ is: "theirs", written: "Bike_Lane_Gaps", owner: "Jonas Weber", name: "jonas_weber.bike_lane_gaps" });
  });

  it("asks whose is meant when several people have one", () => {
    expect(ask("SELECT * FROM zones")).toMatchObject({ is: "several", example: "jonas_weber.zones" });
  });

  it.each(["weather", "ab", "x", "trips_1", "jonas_weber.nothing_like_it"])("offers nothing for %s", (typed) => {
    expect(ask(`SELECT * FROM ${typed}`)).toMatchObject({ is: "none", written: typed });
  });

  it("offers nothing when three names are equally close", () => {
    expect(ask("SELECT * FROM trips", undefined, listing("trips_2023", "trips_2024", "trips_2025"))).toMatchObject({ is: "none" });
  });

  it("says that a table in Sources could not be read, under its own name and with its owner’s", () => {
    for (const typed of ["roads", "ROADS", "lena_vogel.roads", "jonas_weber.bike_lane_gaps"]) {
      expect(ask(`SELECT * FROM ${typed}`), typed).toMatchObject({ is: "unread", written: typed });
    }
  });

  it("takes the name at the server’s place, and gives the editor that place", () => {
    const sql = "SELECT *\nFROM roads, wether\nJOIN nope USING (id)";
    expect(ask(sql, { line: 2, column: 13 })).toMatchObject({ written: "wether", at: { line: 2, column: 13 } });
    expect(ask(sql, { line: 3, column: 6 })).toMatchObject({ written: "nope", at: { line: 3, column: 6 } });
  });

  it("finds the one unknown name when the server gives no place", () => {
    const sql = "SELECT * FROM jonas_weber.bike_lane_gaps\nJOIN cyclist_colisions USING (gap_id)";
    expect(ask(sql)).toMatchObject({ is: "close", written: "cyclist_colisions", at: { line: 2, column: 6 } });
    expect(ask("WITH q AS (SELECT * FROM roads) SELECT * FROM q JOIN nope ON true")).toMatchObject({ written: "nope" });
    expect(ask("WITH q AS (SELECT * FROM later), later AS (SELECT 1) SELECT * FROM q JOIN jonas_weber.zones ON true")).toMatchObject({ written: "later" });
  });

  it("says nothing of its own where it cannot be sure", () => {
    expect(ask("SELECT * FROM nope JOIN nada ON true")).toBeNull();
    expect(ask("SELECT * FROM roads JOIN trips_2024 ON true")).toBeNull();
    expect(ask("SELECT * FROM query_table('nope') JOIN roads ON true")).toBeNull();
    expect(ask("SELECT * FROM jonas_weber.roads JOIN main.query_table('nope') ON true")).toBeNull();
    expect(ask("SELECT * FROM nope", { line: 1, column: 1 })).toBeNull();
    expect(ask("SELECT * FROM nope", undefined, null)).toBeNull();
    expect(missingTable("SELECT * FROM nope", { code: "sql_error", message: "Binder Error: other" }, SOURCES, me)).toBeNull();
  });

  it("knows no owner’s name while nobody is signed in as far as the page knows", () => {
    expect(missingTable("SELECT * FROM roads_x", unknown(), SOURCES, null)).toMatchObject({ is: "none" });
  });
});

describe("the name that the button puts in", () => {
  it("is there for one close name and for one other person’s table", () => {
    expect(nameToUse(ask("SELECT * FROM cyclist_colisions")!)).toBe("cyclist_collisions_2025");
    expect(nameToUse(ask("SELECT * FROM bike_lane_gaps")!)).toBe("jonas_weber.bike_lane_gaps");
    for (const sql of ["SELECT * FROM berlin", "SELECT * FROM zones", "SELECT * FROM weather", "SELECT * FROM roads"]) expect(nameToUse(ask(sql)!), sql).toBeNull();
  });

  const put = (sql: string, key: string, name: string) => {
    const edit = withTableName(sql, key, name);
    return edit && [edit.text, edit.text.slice(edit.from, edit.to)];
  };

  it.each<[string, string, string, string, string, string]>([
    ["every use, and in front of columns", "SELECT rods.id, 'rods' FROM Rods -- rods\nWHERE rods.x > (SELECT avg(x) FROM rods)", "rods", "roads",
      "SELECT roads.id, 'rods' FROM roads -- rods\nWHERE roads.x > (SELECT avg(x) FROM roads)", "roads"],
    ["somebody else’s, whose columns go by the table alone", "SELECT gaps.id FROM gaps", "gaps", "jonas_weber.bike_lane_gaps", "SELECT bike_lane_gaps.id FROM jonas_weber.bike_lane_gaps", "jonas_weber.bike_lane_gaps"],
    ["a wrong owner", "SELECT jonas.gaps.id, gaps.x FROM jonas.gaps", "jonas.gaps", "jonas_weber.gaps", "SELECT gaps.id, gaps.x FROM jonas_weber.gaps", "jonas_weber.gaps"],
    ["a name that needs quotes", "SELECT * FROM big_trees t WHERE t.big_trees > 1", "big_trees", "Big Trees", 'SELECT * FROM "Big Trees" t WHERE t.big_trees > 1', '"Big Trees"'],
    ["the table alone, where the query gave it another name", "SELECT rods.id FROM rods r JOIN other rods ON true", "rods", "roads", "SELECT rods.id FROM roads r JOIN other rods ON true", "roads"],
    ["not a statement that uses the word for something else", "SELECT rods.id FROM parks rods; SELECT rods.id FROM rods", "rods", "roads", "SELECT rods.id FROM parks rods; SELECT roads.id FROM roads", "roads"],
    ["not a query inside that calls something else so", "SELECT rods.id FROM rods WHERE EXISTS (SELECT 1 FROM parks rods WHERE rods.id = 1) AND rods.x > 1", "rods", "roads",
      "SELECT roads.id FROM roads WHERE EXISTS (SELECT 1 FROM parks rods WHERE rods.id = 1) AND roads.x > 1", "roads"],
    ["a query inside that means the one around it", "SELECT 1 FROM rods WHERE EXISTS (SELECT 1 FROM parks p WHERE p.id = rods.id)", "rods", "roads",
      "SELECT 1 FROM roads WHERE EXISTS (SELECT 1 FROM parks p WHERE p.id = roads.id)", "roads"],
    ["not the other side of a UNION", "SELECT rods.id FROM rods UNION SELECT rods.id FROM parks rods", "rods", "roads", "SELECT roads.id FROM roads UNION SELECT rods.id FROM parks rods", "roads"],
    ["not where two things go by the name", "SELECT rods.id FROM rods JOIN parks rods ON true", "rods", "roads", "SELECT rods.id FROM roads JOIN parks rods ON true", "roads"],
    ["not what WITH makes under the same name", "WITH rods AS (SELECT rods.id FROM rods) SELECT rods.id FROM rods", "rods", "roads", "WITH rods AS (SELECT roads.id FROM roads) SELECT rods.id FROM rods", "roads"],
    ["in front of a star", "SELECT rods.*, rods.* EXCLUDE (id) FROM rods", "rods", "roads", "SELECT roads.*, roads.* EXCLUDE (id) FROM roads", "roads"],
    ["in front of a part of a column", "SELECT rods.geom.x, r.rods.x FROM rods", "rods", "roads", "SELECT roads.geom.x, r.rods.x FROM roads", "roads"],
    ["the home’s own spellings", "SELECT main.rods.id, memory.main.rods.id FROM main.rods", "rods", "roads", "SELECT roads.id, roads.id FROM roads", "roads"],
    ["a name with its owner in one pair of quotes", 'SELECT "ada.rods".id, rods.x FROM "ada.rods"', "ada.rods", "ada.roads", "SELECT roads.id, roads.x FROM ada.roads", "ada.roads"],
    ["not a name that WITH makes in another statement", "WITH rods AS (SELECT 1) SELECT * FROM rods; SELECT * FROM rods", "rods", "roads", "WITH rods AS (SELECT 1) SELECT * FROM rods; SELECT * FROM roads", "roads"],
  ])("goes to %s", (_what, sql, key, name, text, marked) => expect(put(sql, key, name)).toEqual([text, marked]));

  it("has no place once the wrong name is gone", () => expect(put("SELECT * FROM roads", "rods", "roads")).toBeNull());
});

it("finds the query that ran in the text of now, or says that it was changed", () => {
  const sql = "SELECT * FROM rods";
  const alone = ranIn(sql, sql, 0);
  const second = ranIn(`SELECT 1;\n${sql}`, sql, 10);
  for (const [draft, ran, place] of [
    [second.doc, second, 10],
    [`-- a note\n${second.doc}`, second, 20],
    [`SELECT 1000;\n${sql}`, second, 13],
    [`${sql};\n${sql}`, ranIn(`${sql};\n${sql}`, sql, 20), 20],
    // It moved, and stands there twice.
    [`-- a note\n${sql};\n${sql}`, alone, null],
    [`-- ${sql}\n${sql}`, alone, 22],
    [`${sql};\nSELECT 2`, alone, 0],
    [`  ${sql} -- mine`, alone, 2],
    ["SELECT * FROM  rods", alone, null],
    [`${sql}2`, alone, null],
    [`${sql} WHERE id = 1`, alone, null],
    [`${sql}\nSELECT 2`, alone, null],
    [`-- ${sql}`, alone, null],
    [`/* ${sql} */`, alone, null],
    ["", alone, null],
  ] as const) expect(placeOf(draft, ran), draft).toBe(place);
});

it("follows a selection with the statement around it", () => {
  const doc = "SELECT 1; SELECT * FROM (SELECT * FROM rods) q";
  const part = ranIn(doc, "SELECT * FROM rods", 25);
  expect(part.doc).toBe(doc);
  expect(placeOf(`-- a note\n${doc}`, part)).toBe(35);
  expect(placeOf(`${doc} WHERE q.id = 1`, part)).toBeNull();
  // Selected inside a comment, there is no statement to know it by.
  const note = ranIn("-- SELECT * FROM rods", "SELECT * FROM rods", 3);
  expect([placeOf(note.doc, note), placeOf(`${note.doc}2`, note)]).toEqual([3, null]);
  // From History, say: it never stood in the editor.
  expect(ranIn("SELECT 1", "SELECT * FROM rods", 0)).toEqual({ sql: "SELECT * FROM rods", from: 0, doc: "SELECT * FROM rods" });
});

it("counts wrong letters", () => {
  const pairs: [string, string, number][] = [["roads", "roads", 0], ["raods", "roads", 1], ["rods", "roads", 1], ["colisions", "collisions", 1], ["", "abc", 3], ["abc", "xyz", 3]];
  for (const [a, b, n] of pairs) expect(wrongLetters(a, b), `${a} ${b}`).toBe(n);
});

import { describe, expect, it } from "vitest";
import { statementsOf, writtenNames } from "./written-tables";

const keys = (sql: string) => writtenNames(sql).tables.map((t) => t.key);

describe("the tables a query names", () => {
  it.each<[string, string, string[]]>([
    ["one after FROM", "SELECT * FROM roads", ["roads"]],
    ["somebody else’s", "SELECT * FROM ada.roads r", ["ada.roads"]],
    ["several after commas, with aliases", "SELECT * FROM roads r, parks AS p, ada.trees WHERE r.a IN (1, 2)", ["roads", "parks", "ada.trees"]],
    ["every kind of JOIN", "SELECT * FROM a LEFT JOIN b USING (id, day) ASOF JOIN c ON a.t >= c.t, d", ["a", "b", "c", "d"]],
    ["in capitals, and in quotes", 'SELECT * FROM Roads JOIN "Big Trees" ON true JOIN "ADA"."Roads" ON true', ["roads", "big trees", "ada.roads"]],
    ["a name that is also a word of SQL", "SELECT * FROM data JOIN date ON true JOIN ada.type ON true", ["data", "date", "ada.type"]],
    ["the home’s own spellings", 'SELECT * FROM main.roads JOIN memory.main.parks ON true JOIN "ada.trees" ON true', ["roads", "parks", "ada.trees"]],
    ["in a query inside a query", "SELECT * FROM (SELECT * FROM roads) q WHERE id IN (SELECT id FROM parks)", ["roads", "parks"]],
    ["in brackets where a table stands", "SELECT * FROM (roads JOIN parks USING (id))", ["roads", "parks"]],
    ["FROM first", "FROM roads SELECT name", ["roads"]],
    ["both sides of a UNION", "SELECT * FROM a UNION ALL SELECT * FROM b", ["a", "b"]],
    ["each statement", "SELECT * FROM a; SELECT * FROM b", ["a", "b"]],
    ["after a word that begins a query", "SELECT * FROM (PIVOT sales ON year USING sum(n)) JOIN (SUMMARIZE roads) ON true", ["sales", "roads"]],
    ["while the bracket is still open", "SELECT * FROM (SELECT * FROM roads", ["roads"]],
  ])("%s", (_what, sql, found) => expect(keys(sql)).toEqual(found));

  it.each<[string, string, string[]]>([
    ["a comment", "SELECT 1 -- FROM a\n /* JOIN b */ FROM c", ["c"]],
    ["words in quotes", "SELECT 'x FROM a', $$ FROM b $$ FROM c", ["c"]],
    ["a file", "SELECT * FROM 'a.parquet'", []],
    ["a function", "SELECT * FROM range(3) r, LATERAL (SELECT 1) l, read_csv('x') JOIN c ON true", ["c"]],
    ["what a function takes FROM", "SELECT extract(year FROM day), trim(both ' ' FROM name) FROM c", ["c"]],
    ["a comparison", "SELECT * FROM c WHERE x IS DISTINCT FROM y AND x IS NOT DISTINCT FROM z", ["c"]],
    ["a list that is not a FROM clause", "SELECT a, b FROM c GROUP BY d, e ORDER BY f, g", ["c"]],
    ["the engine’s own tables", "SELECT * FROM information_schema.tables", []],
    ["a name that WITH defines, also in its own query", "WITH q AS (SELECT * FROM a), RQ(x, y) AS NOT MATERIALIZED (FROM q) SELECT * FROM q JOIN rq ON true, b", ["a", "b"]],
    ["the WITH around it, where a query of WITH reads a table of its own name", "WITH roads AS (SELECT * FROM roads) SELECT * FROM roads", ["roads"]],
    ["a name of WITH before it is made", "WITH q AS (SELECT * FROM later), later AS (SELECT 1) SELECT * FROM q JOIN later ON true JOIN b ON true", ["later", "b"]],
    ["the other name in front of a table", "FROM r: roads, p: ada.parks, q: (SELECT 1), f: range(3) SELECT r.id", ["roads", "ada.parks"]],
    ["a name of WITH RECURSIVE", "WITH RECURSIVE t(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM t) SELECT * FROM t", []],
  ])("never takes for one %s", (_what, sql, found) => expect(keys(sql)).toEqual(found));

  it("says when a table is read that the text does not show", () => {
    expect(writtenNames("SELECT * FROM query_table('roads') JOIN parks ON true")).toMatchObject({ hidden: true, tables: [{ key: "parks" }] });
    for (const how of ["main.query_table", '"query_table"', "system.main.QUERY"]) expect(writtenNames(`SELECT * FROM ada.roads JOIN ${how}('x') ON true`).hidden, how).toBe(true);
    expect(writtenNames("SELECT query FROM range(3)").hidden).toBe(false);
  });

  it("says what each query calls the things it reads", () => {
    const names = (sql: string) => {
      const { scope } = writtenNames(sql).dotted.at(-1)!;
      return Object.fromEntries(scope.names);
    };
    expect(names("SELECT * FROM a x JOIN b AS y ON true ASOF JOIN ada.c USING (t), d, (SELECT 1) q, range(2) r, range(3) WHERE f.g")).toEqual({
      x: [null], y: [null], c: ["ada.c"], d: ["d"], q: [null], r: [null], range: [null],
    });
    expect(names("WITH w AS (SELECT 1) SELECT * FROM w JOIN z: a ON true JOIN (b JOIN c USING (id)) ON f.g")).toEqual({ w: [null], z: [null], b: ["b"], c: ["c"] });
    expect(names("SELECT * FROM a UNION SELECT * FROM b a WHERE f.g")).toEqual({ a: [null] });
    expect(names("SELECT * FROM a JOIN x a ON f.g")).toEqual({ a: ["a", null] });
  });

  it("says where each statement begins and ends", () => {
    const sql = "-- one\nSELECT 1; /* two */ SELECT 2\n\n; ; SELECT 3 -- three";
    expect(statementsOf(sql).map((s) => sql.slice(s.from, s.to))).toEqual(["SELECT 1", "SELECT 2", "SELECT 3"]);
  });

  it("forgets a WITH where its statement or its brackets end", () => {
    expect(keys("WITH q AS (SELECT 1) SELECT * FROM q; SELECT * FROM q")).toEqual(["q"]);
    expect(keys("SELECT * FROM (WITH q AS (SELECT 1) SELECT * FROM q) JOIN q ON true")).toEqual(["q"]);
  });

  it("says where each stands and how it was typed", () => {
    const sql = 'SELECT 1\nFROM Ada."Big Trees" t';
    const [table] = writtenNames(sql).tables;
    expect(table.name).toBe("Ada.Big Trees");
    expect(sql.slice(table.from, table.to)).toBe('Ada."Big Trees"');
    expect(writtenNames('SELECT * FROM ada . roads').tables).toEqual([]);
  });

  it("keeps the dotted names of columns apart", () => {
    const sql = 'SELECT roads.name, "r".x, ada.roads.y FROM roads';
    expect(writtenNames(sql).dotted.map((d) => d.parts)).toEqual([["roads", "name"], ["r", "x"], ["ada", "roads", "y"]]);
  });
});

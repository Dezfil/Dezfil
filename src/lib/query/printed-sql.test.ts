import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DuckDBConnection } from "@duckdb/node-api";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { ingestFile } from "@/lib/ingest/ingest";
import { connectQueryInstance, resetQueryInstance } from "@/lib/duckdb";
import { executeQuery } from "./execute";
import { sameStatement } from "./same-statement";
import { filteredSql } from "./compile";
import { namedSql } from "./named-sql";
import { closedSql, parseSql, sqlText } from "./sql-tree";

/**
 * Where the guard puts something into a statement, the engine writes the whole
 * of it out again, and that text runs. It has to say what was checked.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, conn: DuckDBConnection;
const run = (sql: string) => executeQuery(testAccountScope(), sql);
beforeAll(async () => {
  directory = await mkdtemp(path.join(initialDir, "printed-"));
  process.env.DEZFIL_DATA_DIR = directory;
  closeMetadataDb(); resetQueryInstance();
  const roads = path.join(directory, "roads.csv"), other = path.join(directory, "other.csv");
  await writeFile(roads, "id,name\n1,owned\n"); await writeFile(other, "id,name\n1,somebody-elses-row\n");
  await ingestFile(testAccountScope(), roads, "roads.csv");
  await ingestFile(testAccountScope(metadataDb(), "bob"), other, "secrets.csv");
  conn = await connectQueryInstance();
});
afterAll(async () => { conn.disconnectSync(); closeMetadataDb(); resetQueryInstance(); process.env.DEZFIL_DATA_DIR = initialDir; await rm(directory, { recursive: true, force: true }); });

/** What makes the guard write a statement out again. */
const rewritten = ["query_table('roads')", "query('FROM roads')", "(SELECT 1 AS id, current_setting('threads') AS name)", "(SELECT 1 AS id, view_name AS name FROM duckdb_views())"];
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

describe("a statement that is written out again", () => {
  it("does not run what stands in a name", async () => {
    const files = path.join(directory, "tables", "*.parquet"), read = `FROM read_parquet('${files}')`;
    for (const from of rewritten) for (const sql of [
      `SELECT ${quoted(`r.* ${read} AS r --`)}.* FROM ${from} AS ${quoted(`r.* ${read} AS r --`)}`,
      `SELECT ${quoted(`r.* FROM (SELECT 1) AS r UNION ALL SELECT name ${read} --`)}.* FROM ${from} AS ${quoted(`r.* FROM (SELECT 1) AS r UNION ALL SELECT name ${read} --`)}`,
      `SELECT $${quoted(`$x$$ AS a, * ${read} --`)} FROM ${from}`,
      `SELECT $${quoted(`$x$$ AS a, * FROM duckdb_settings() --`)} FROM ${from}`,
      `SELECT * FROM ${from} WHERE name = $${quoted(`$x$$ OR EXISTS (${read}) --`)}`,
      `SELECT * FROM ${from} LIMIT $${quoted(`$1$$ UNION ALL ${read} --`)}`,
      `SELECT * FROM query_table($${quoted(`$x$$, 1) UNION ALL SELECT 'secrets' ${read} --`)})`,
      `SELECT * FROM query($${quoted(`$x$$, 1) UNION ALL SELECT 'SELECT ''' || name || '''' ${read} --`)})`,
      `SELECT (r).${quoted(`x' ${read} --`)} FROM ${from} AS r`,
    ]) {
      const answer = await run(sql).then((result) => JSON.stringify(result.preview), (error: { status?: number }) => { expect(error.status, sql).toBe(400); return ""; });
      expect(answer, sql).not.toMatch(/somebody|allowed_dir|\//);
    }
  });

  it("says which statements it does not take", async () => {
    await expect(run("SELECT id\0, name FROM roads")).rejects.toMatchObject({ code: "sql_error", message: "The query holds a character that SQL does not know: U+0000." });
    await expect(run(`SELECT $"a b" FROM query_table('roads')`)).rejects.toMatchObject({ code: "sql_rejected", message: "The engine would read this query differently from how it is written. Use letters, digits and underscores in the names you give." });
    // Nothing is put into this one, so it runs as it was typed.
    expect((await run(`SELECT "my roads".* FROM roads AS "my roads"`)).rowCount).toBe(1);
  });

  it("keeps its joins, rows, numbers and names", async () => {
    const from = "query_table('roads')";
    for (const [sql, rows] of [
      [`SELECT c.name FROM ${from} a CROSS JOIN (SELECT 2 AS other) b JOIN roads c ON a.id = c.id`, [{ name: "owned" }]],
      [`SELECT id, name FROM ${from} a CROSS JOIN (SELECT 2 AS other) b JOIN roads c USING (id, name)`, [{ id: "1", name: "owned" }]],
      [`SELECT a.id FROM ${from} a LEFT JOIN (roads b CROSS JOIN (SELECT 2 AS other)) ON a.id = b.id`, [{ id: "1" }]],
      [`SELECT l.x AS id FROM ${from} a CROSS JOIN LATERAL (SELECT a.id AS x) l JOIN roads c ON l.x = c.id`, [{ id: "1" }]],
      [`SELECT a.id FROM ${from} a CROSS JOIN (roads b CROSS JOIN roads c)`, [{ id: "1" }]],
      [`SELECT v.a, w.x FROM ${from}, (VALUES (1, 'it''s')) AS v(a, b), (VALUES (2)) AS w(x)`, [{ a: 1, x: 2 }]],
      [`SELECT id FROM ${from} WHERE id < 1e6 AND id > -1e6 AND id <> 1.5 AND id < 9223372036854775807`, [{ id: "1" }]],
      [`SELECT id FROM ${from} TABLESAMPLE 100%`, [{ id: "1" }]],
      [`SELECT "a ""b"" c" AS n FROM (SELECT id AS "a ""b"" c" FROM ${from}) AS "it's"`, [{ n: "1" }]],
      [`SELECT * EXCLUDE (name) REPLACE (id + 1 AS id) FROM ${from}`, [{ id: "2" }]],
      [`SELECT * EXCLUDE (a, b, c, d, e, f, g, h) FROM (SELECT id, 1 AS a, 2 AS b, 3 AS c, 4 AS d, 5 AS e, 6 AS f, 7 AS g, 8 AS h FROM ${from})`, [{ id: "1" }]],
      [`SELECT * REPLACE (9 AS a, 8 AS b) RENAME (c AS z, id AS i) FROM (SELECT id, 1 AS a, 2 AS b, 3 AS c FROM ${from})`, [{ i: "1", a: 9, b: 8, z: 3 }]],
    ] as const) expect((await run(sql)).preview, sql).toEqual(rows);
  });
});

describe("a statement put into brackets", () => {
  it("is all of what was checked, whatever ends a comment in it", async () => {
    expect((await run("SELECT id FROM roads --\r WHERE false")).rowCount).toBe(0);
    expect((await run("SELECT id --\r, name\n-- a comment\nFROM roads; -- the end")).preview).toEqual([{ id: "1", name: "owned" }]);
    expect((await run("SELECT id FROM roads --\f WHERE false")).rowCount).toBe(1);
    expect((await run("SELECT id AS a$$ FROM roads -- $$")).preview).toEqual([{ "a$$": "1" }]);
    expect((await run("SELECT id AS a FROM roads /* a */ -- b\n; -- c")).preview).toEqual([{ a: "1" }]);
    expect((await run("SELECT id AS a FROM roads;\u00a0\u2028\n")).preview).toEqual([{ a: "1" }]);
  });

  it("is read by the engine there, and loses only what says nothing", async () => {
    for (const [sql, body] of [["SELECT 1 AS a; -- b", "SELECT 1 AS a"], ["/* a */ SELECT 1 /* b", null], ["SELECT 1 AS a /* b */", "SELECT 1 AS a"], ["VALUES (1), (2)", "VALUES (1), (2)"], ["FROM roads", "FROM roads"], ["DESCRIBE roads", "DESCRIBE roads"], ["(SELECT 1) UNION (SELECT 2) ORDER BY 1 LIMIT 1;", "(SELECT 1) UNION (SELECT 2) ORDER BY 1 LIMIT 1"], ["SELECT 1; SELECT 2", null], ["SELECT 1) AS q, (SELECT 2", null]] as const) {
      const closed = closedSql(conn, sql);
      if (body === null) await expect(closed, sql).rejects.toMatchObject({ code: "sql_rejected" });
      else await expect(closed, sql).resolves.toBe(body);
    }
  });

  it("keeps the value of a filter a value", async () => {
    const values = ["owned", "$é$", "$$", "'", "\"", "`", "--", "/*", "\\", "\n", "\r"];
    for (const sql of ["SELECT name FROM roads WHERE name <> $é$ -- $é$ -- a", "SELECT name AS \"a--b\" FROM roads -- b", "SELECT name AS `a--b` FROM roads -- b", "SELECT name FROM roads WHERE name <> E'\\' -- ' -- a", "SELECT name FROM roads --\r-- a"]) {
      const filtered = filteredSql(await namedSql(conn, sql), [{ kind: "values", field: sql.includes("a--b") ? "a--b" : "name", values }]);
      const tree = await parseSql(conn, filtered);
      expect(tree.error, filtered).toBe(false);
      expect(JSON.stringify(tree).match(/"text":"owned"/g), filtered).toHaveLength(1);
      expect((tree.statements as { node: { from_table: { alias: string }; where_clause: { type: string } } }[])[0].node).toMatchObject({ from_table: { alias: "filtered" }, where_clause: { type: "COMPARE_IN" } });
    }
  });
});

describe("two readings of a statement", () => {
  it("are the same but for places and what is left out", async () => {
    const one = await parseSql(conn, "SELECT a, b FROM t WHERE a = 1"), other = await parseSql(conn, "select  a ,b from t\n where (a = 1)");
    expect(sameStatement(one, other)).toBe(true);
    const less = structuredClone(one) as unknown as { statements: { node: Record<string, unknown> }[] };
    delete less.statements[0].node.qualify; delete less.statements[0].node.group_sets;
    expect(sameStatement(less, one)).toBe(true);
  });

  it("differ in anything else", async () => {
    const written = "SELECT a, 'x' AS b FROM t WHERE a = 1 ORDER BY a LIMIT 3", one = await parseSql(conn, written);
    for (const sql of [
      "SELECT a, 'x' AS b FROM t WHERE a = 1 ORDER BY a LIMIT 4", "SELECT a, 'x' AS b FROM t WHERE a = 1 ORDER BY a DESC LIMIT 3", "SELECT a, 'x' AS b FROM t WHERE a = 1 ORDER BY a", "SELECT a, 'x' AS b FROM u WHERE a = 1 ORDER BY a LIMIT 3",
      "SELECT a, 'x' AS b FROM s.t WHERE a = 1 ORDER BY a LIMIT 3", "SELECT a, 'x' AS c FROM t WHERE a = 1 ORDER BY a LIMIT 3", "SELECT a, 'X' AS b FROM t WHERE a = 1 ORDER BY a LIMIT 3", "SELECT a, '' AS b FROM t WHERE a = 1 ORDER BY a LIMIT 3",
      "SELECT a, 'x' AS b FROM t WHERE a = '1' ORDER BY a LIMIT 3", "SELECT DISTINCT a, 'x' AS b FROM t WHERE a = 1 ORDER BY a LIMIT 3", "WITH w AS (SELECT 1) SELECT a, 'x' AS b FROM t WHERE a = 1 ORDER BY a LIMIT 3", "SELECT 'x' AS b, a FROM t WHERE a = 1 ORDER BY a LIMIT 3",
    ]) expect(sameStatement(one, await parseSql(conn, sql)), sql).toBe(false);
  });

  it("name what follows a star in any order, but the same", async () => {
    const one = await parseSql(conn, "SELECT * EXCLUDE (a, b, t.c) REPLACE (1 AS d, 2 AS e) RENAME (f AS g, h AS i) FROM t");
    expect(sameStatement(one, await parseSql(conn, "SELECT * EXCLUDE (t.c, b, a) REPLACE (2 AS e, 1 AS d) RENAME (h AS i, f AS g) FROM t"))).toBe(true);
    for (const sql of [
      "SELECT * EXCLUDE (a, t.c) REPLACE (1 AS d, 2 AS e) RENAME (f AS g, h AS i) FROM t", "SELECT * EXCLUDE (a, x, t.c) REPLACE (1 AS d, 2 AS e) RENAME (f AS g, h AS i) FROM t", "SELECT * EXCLUDE (a, b, t.c) REPLACE (2 AS d, 1 AS e) RENAME (f AS g, h AS i) FROM t",
      "SELECT * EXCLUDE (a, b, t.c) REPLACE (1 AS d, 2 AS e) RENAME (f AS i, h AS g) FROM t", "SELECT * EXCLUDE (a, b, u.c) REPLACE (1 AS d, 2 AS e) RENAME (f AS g, h AS i) FROM t",
    ]) expect(sameStatement(one, await parseSql(conn, sql)), sql).toBe(false);
  });

  it("take the rows of VALUES for themselves, however often they are wrapped, and nothing else", async () => {
    const rows = "SELECT * FROM (VALUES (1)) AS valueslist", one = await parseSql(conn, `SELECT * FROM (${rows}) AS v(a)`);
    expect(sameStatement(one, await parseSql(conn, `SELECT * FROM (SELECT * FROM (${rows}) AS valueslist) AS v(a)`))).toBe(true);
    for (const inner of ["SELECT * FROM (VALUES (2)) AS valueslist", `SELECT * FROM (${rows}) AS other`, `SELECT * FROM (${rows} LIMIT 1) AS valueslist`, `SELECT * FROM (${rows} WHERE false) AS valueslist`, `SELECT DISTINCT * FROM (${rows}) AS valueslist`,
      `SELECT * EXCLUDE (a) FROM (${rows}) AS valueslist`, `SELECT 1 FROM (${rows}) AS valueslist`, `SELECT * FROM (${rows}) AS valueslist(b)`, `SELECT * FROM (${rows}) AS valueslist TABLESAMPLE 1 ROWS`, `WITH w AS (SELECT 1) SELECT * FROM (${rows}) AS valueslist`]) {
      expect(sameStatement(one, await parseSql(conn, `SELECT * FROM (${inner}) AS v(a)`)), inner).toBe(false);
    }
  });

  it("agree for every shape a query has", async () => {
    for (const sql of [
      "SELECT DISTINCT ON (a) a, count(*) FILTER (WHERE b > 1) AS n FROM t GROUP BY ALL HAVING n > 1 WINDOW w AS (PARTITION BY a ORDER BY b DESC NULLS LAST ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) QUALIFY row_number() OVER w = 1 ORDER BY ALL LIMIT 5 OFFSET 2",
      "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 3), m AS MATERIALIZED (FROM r) SELECT * FROM m",
      "SELECT a, b FROM t GROUP BY GROUPING SETS ((a), (a, b), ()) UNION ALL BY NAME (SELECT 1 AS b EXCEPT SELECT 2 INTERSECT SELECT 3) ORDER BY 1",
      "SELECT * EXCLUDE (a) REPLACE (b + 1 AS b) RENAME (c AS d), COLUMNS('x.*'), COLUMNS(lambda c: c LIKE 'a%'), t.* FROM t",
      "SELECT CASE a WHEN 1 THEN 'x' ELSE NULL END, a BETWEEN 1 AND 2, a IN (1, 2), a NOT IN (SELECT 1), EXISTS (FROM u), a = ANY (SELECT 2), NOT a IS NULL, a IS DISTINCT FROM b, a::DECIMAL(5, 2), TRY_CAST(a AS INTEGER[]) FROM t",
      "SELECT {'a': 1, 'b c': [1, 2]}, MAP {'k': 1}, x[1], x[1:2], x.y.z, list_transform([1], lambda v: v + 1), [v * 2 FOR v IN x IF v > 1], INTERVAL 3 DAY, DATE '2020-01-01', x'00', 'a' || 'b', a -> 'b', a ->> 'c', extract(year FROM d), d AT TIME ZONE 'UTC' FROM t",
      "SELECT * FROM a LEFT JOIN b USING (x) NATURAL JOIN c ASOF JOIN d ON a.t >= d.t SEMI JOIN e USING (x) ANTI JOIN f ON a.x = f.x POSITIONAL JOIN g",
      "SELECT * FROM a CROSS JOIN b JOIN c USING (x)", "SELECT * FROM a, b JOIN c USING (x), LATERAL (SELECT b.y) l", "SELECT * FROM a FULL JOIN (b CROSS JOIN c CROSS JOIN d) ON a.x = d.x",
      "FROM t PIVOT (sum(v) AS s FOR y IN (2000, 2010) GROUP BY c)", "FROM t UNPIVOT INCLUDE NULLS (v FOR n IN (a, b AS 'B'))", "SELECT * FROM t TABLESAMPLE reservoir(10%) REPEATABLE (42)",
      "SELECT * FROM (DESCRIBE t), (SUMMARIZE SELECT 1), (SHOW TABLES), range(3) WITH ORDINALITY AS r(a, b), unnest([1, 2]) u", "SELECT sum(a ORDER BY b), percentile_cont(0.5) WITHIN GROUP (ORDER BY a), ST_AsText(ST_Point(1, 2.5)), -1e8, 1.10, 12345678901234567890 FROM t",
      "VALUES (1, 'a'), (2, NULL)", "SELECT 'Straße', \"Größe\", \"a \"\"b\"\"\", \"select\" FROM \"my roads\"",
    ]) {
      const tree = await parseSql(conn, sql);
      expect(tree.error, sql).toBe(false);
      const text = await sqlText(conn, tree);
      expect(await sqlText(conn, await parseSql(conn, text)).then(() => true), sql).toBe(true);
    }
  });
});

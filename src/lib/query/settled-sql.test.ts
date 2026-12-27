import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DuckDBConnection } from "@duckdb/node-api";
import { connectQueryInstance, resetQueryInstance } from "@/lib/duckdb";
import { settledLayers } from "./settled-sql";

let conn: DuckDBConnection;
const settled = (sql: string) => settledLayers(conn, [{ sql, filters: [] }]);
beforeAll(async () => { conn = await connectQueryInstance(); });
afterAll(() => { conn.disconnectSync(); resetQueryInstance(); });

describe("whether a statement answers the same from the same data", () => {
  it.each([
    "SELECT * FROM t",
    "SELECT * FROM t ORDER BY depth LIMIT 10",
    "WITH a AS (SELECT id, count(*) AS n FROM t GROUP BY 1) SELECT t.*, a.n FROM t JOIN a USING (id)",
    "SELECT *, row_number() OVER (PARTITION BY a ORDER BY b), sum(x) OVER (ORDER BY b), lag(x) OVER (ORDER BY b) FROM t",
    "SELECT ST_Transform(geom, 'EPSG:3857', 'EPSG:4326', true), ST_Point(lon, lat), ST_Rotate(geom, 1.5) FROM t",
    "SELECT a || 'now()', -a + b * 2, a LIKE 'x%', a ILIKE 'y', a BETWEEN 1 AND 2, a IN (1, 2), a::DATE, CASE WHEN a THEN 1 END FROM t",
    "SELECT nullif(a, b), coalesce(a, b), split_part(a, ',', 1), list_sum([1, 2]), date_add(d, INTERVAL 1 DAY), extract(year FROM d), d > TIMESTAMP '2020-01-01' FROM t",
    "SELECT list_transform(l, x -> x + 1), {'a': 1}.a, unnest(l) FROM t, range(3)",
    "SELECT * FROM t WHERE EXISTS (SELECT 1 FROM u WHERE u.id = t.id)",
  ])("is settled: %s", async (sql) => { expect(await settled(sql)).toBe(true); });

  it.each([
    "SELECT * FROM t WHERE at > now() - INTERVAL 7 DAY",
    "SELECT * FROM t WHERE at > current_date",
    "SELECT * FROM t WHERE at > CURRENT_TIMESTAMP",
    "SELECT localtimestamp, * FROM t",
    "SELECT * FROM t WHERE at > (SELECT today())",
    "SELECT * FROM t WHERE at > ago(INTERVAL 7 DAY)",
    "SELECT age(born) FROM t",
    "SELECT current_localtimestamp(), * FROM t",
    "SELECT list_transform(l, x -> x + random()) FROM t",
    "WITH a AS (SELECT uuid() AS id) SELECT * FROM a, t",
    "SELECT * FROM t ORDER BY random() LIMIT 5",
    "SELECT * FROM t USING SAMPLE 10",
    "SELECT * FROM t TABLESAMPLE 10%",
    "SELECT current_setting('threads') FROM t",
    "SELECT '10:00'::TIMETZ FROM t",
    "SELECT * FROM query('SELECT 1')",
    "SELECT * FROM read_parquet('x.parquet')",
    "SELECT nobody_knows(a) FROM t",
    "SELECT this is not sql",
    "DROP TABLE t",
  ])("moves by itself, or cannot be told: %s", async (sql) => { expect(await settled(sql)).toBe(false); });

  // The engine marks `age(timestamp)` consistent though it reads the clock.
  // These are the marks a new engine could get wrong the same way, as they
  // were read for this one: a difference is to be looked at, not copied.
  it("has looked at every function the engine calls consistent that could read the moment", async () => {
    const listed = await conn.runAndReadAll(`SELECT DISTINCT function_name AS name FROM duckdb_functions()
      WHERE function_type = 'scalar' AND stability = 'CONSISTENT' AND NOT starts_with(function_name, 'h3_') AND regexp_matches(lower(function_name),
        '(^|_)(current|now|today|ago|age|clock|random|rand|seed|session|setting|variable|env|getenv|local[a-z]*)(_|$)') ORDER BY 1`);
    expect(listed.getRowObjects().map((row) => row.name)).toEqual(["age", "current_localtime", "current_localtimestamp", "current_setting"]);
    const none = await conn.runAndReadAll(`SELECT DISTINCT lower(function_name) AS name FROM duckdb_functions()
      WHERE function_type = 'scalar' AND stability = 'CONSISTENT' AND len(parameters) = 0 AND varargs IS NULL AND NOT starts_with(function_name, 'h3_') ORDER BY 1`);
    // Constants of the build, empty values, and the two clocks named above.
    expect(none.getRowObjects().map((row) => row.name)).toEqual(["current_localtime", "current_localtimestamp",
      "duckdb_proj_compiled_version", "duckdb_proj_version", "list_pack", "list_value", "map", "pi", "version"]);
  });
});

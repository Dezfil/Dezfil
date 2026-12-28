import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testAccountScope } from "@/lib/test-support/accounts";
import { closeMetadataDb } from "@/lib/metadata/db";
import { connectQueryInstance, resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { tileScratchDir } from "@/lib/tiles/paths";
import { executeQuery } from "./execute";
import { namedSql } from "./named-sql";
import { parseSql, readTree, sqlText } from "./sql-tree";

/**
 * What a person's SQL may not do, held twice: the guard refuses the text, and
 * the engine, locked as it starts, refuses the statement by itself. Each wall
 * is tried alone, so that neither hides a hole in the other.
 */

const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, conn: DuckDBConnection;
const scope = () => testAccountScope();
const run = (sql: string) => executeQuery(scope(), sql);
const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;
const artifacts = () => path.join(directory, "tables");
const contents = () => readdirSync(artifacts()).sort().map((name) => [name, readFileSync(path.join(artifacts(), name)).toString("base64")]);

beforeAll(async () => {
  directory = await mkdtemp(path.join(initialDir, "walls-"));
  process.env.DEZFIL_DATA_DIR = directory;
  closeMetadataDb(); resetQueryInstance();
  const source = path.join(directory, "source.csv");
  await writeFile(source, "name,lon,lat\nowned,1,2\n");
  await ingestFile(scope(), source, "roads.csv");
  conn = await connectQueryInstance();
});
afterAll(async () => {
  conn.disconnectSync();
  closeMetadataDb(); resetQueryInstance();
  process.env.DEZFIL_DATA_DIR = initialDir;
  await rm(directory, { recursive: true, force: true });
});

const OUTSIDE = "/etc/hosts";
/** Statements that are none a reader needs. */
const STATEMENTS = [
  "CONNECT '/tmp/other.db'",
  "ATTACH '/tmp/other.db'",
  "ATTACH ':memory:' AS other",
  "CREATE EXTENSION REPOSITORY 'extensions.example.com'",
  "INSTALL httpfs",
  "INSTALL httpfs FROM 'https://extensions.example.com'",
  "FORCE INSTALL httpfs",
  "LOAD httpfs",
  "UPDATE EXTENSIONS",
  "SET threads = 1",
  "RESET threads",
  "CALL enable_logging()",
  "PRAGMA enable_profiling",
  `COPY (SELECT 1) TO '/tmp/dezfil-walls.csv'`,
  `EXPORT DATABASE '/tmp/dezfil-walls'`,
  "CREATE SECRET (TYPE s3, KEY_ID 'a', SECRET 'b')",
  "CREATE MACRO loud(x) AS upper(x)",
];

describe("the guard", () => {
  it.each(STATEMENTS)("refuses %s", async (sql) => {
    await expect(run(sql)).rejects.toMatchObject({ code: "sql_rejected" });
  });

  it("refuses a WITH clause that writes, wherever it stands", async () => {
    const inside = path.join(artifacts(), readdirSync(artifacts())[0]), scratch = path.join(tileScratchDir(), "walls.csv");
    const before = contents();
    const writing = [
      "INSERT INTO roads VALUES ('x', 1, 2, NULL) RETURNING *",
      "UPDATE roads SET name = 'changed' RETURNING *",
      "DELETE FROM roads RETURNING *",
      `COPY (SELECT 1 AS a) TO ${literal(inside)} (FORMAT parquet)`,
      `COPY (SELECT 1 AS a) TO ${literal(scratch)}`,
    ];
    for (const statement of writing) {
      const written = `WITH w AS (${statement}) SELECT 1 AS a`;
      for (const sql of [
        written,
        `SELECT * FROM (${written})`,
        `SELECT (${written})`,
        `SELECT 1 AS a WHERE EXISTS (${written})`,
        `SELECT 1 AS a UNION ALL (${written})`,
        `WITH outside AS (${written}) SELECT * FROM outside`,
        `SELECT * FROM query(${literal(written)})`,
        `DESCRIBE ${written}`,
        `SELECT * FROM json_execute_serialized_sql(json_serialize_sql(${literal(written)}))`,
      ]) await expect(run(sql), sql).rejects.toMatchObject({ code: "sql_rejected", message: expect.stringMatching(/read-only|named datasets/) });
      // The engine's own parser refuses these.
      for (const sql of [`WITH RECURSIVE w AS (${statement}) SELECT 1 AS a`, `SELECT * FROM (${statement})`]) await expect(run(sql), sql).rejects.toMatchObject({ status: 400 });
    }
    expect(contents()).toEqual(before);
    expect(existsSync(scratch)).toBe(false);
    expect((await run("SELECT name FROM roads")).preview).toEqual([{ name: "owned" }]);
  });

  it("refuses to read a file by any name for it", async () => {
    const own = path.join(artifacts(), readdirSync(artifacts())[0]);
    for (const file of [OUTSIDE, own, path.join(directory, "source.csv"), "https://example.com/a.csv"]) {
      for (const sql of [
        `SELECT * FROM ${literal(file)}`, `SELECT * FROM "${file}"`, `TABLE "${file}"`, `DESCRIBE "${file}"`, `SUMMARIZE "${file}"`, `SHOW "${file}"`,
        `SELECT * FROM read_text(${literal(file)})`, `SELECT * FROM read_csv(${literal(file)})`, `SELECT * FROM read_parquet(${literal(file)})`,
        `SELECT * FROM read_single_text_file(${literal(file)})`, `SELECT * FROM parquet_metadata(${literal(file)})`, `SELECT * FROM st_read(${literal(file)})`,
        `SELECT * FROM query_table(${literal(file)})`, `SELECT * FROM query(${literal(`FROM ${literal(file)}`)})`,
        `SELECT * FROM (SHOW "${file}")`, `WITH w AS (DESCRIBE "${file}") SELECT * FROM w`,
      ]) await expect(run(sql), sql).rejects.toMatchObject({ code: "sql_rejected" });
    }
  });

  it("describes a table by SHOW, and never a setting", async () => {
    const described = await run("SELECT column_name FROM (SHOW roads)");
    expect(described.preview.map((row) => row.column_name)).toEqual(["name", "lon", "lat", "geometry"]);
    for (const setting of ["memory_limit", "allowed_directories", "extension_directory", "secret_directory"]) {
      for (const sql of [`SHOW ${setting}`, `SELECT * FROM (SHOW ${setting})`]) {
        await expect(run(sql), sql).rejects.toMatchObject({ code: "sql_error", message: "The query refers to an unknown table." });
      }
      const asked = run(`SELECT current_setting('${setting}')`);
      if (setting === "memory_limit") await expect(asked).resolves.toBeDefined();
      else await expect(asked, setting).rejects.toMatchObject({ code: "sql_rejected" });
    }
  });

  it("refuses the functions that reach past a query", async () => {
    for (const sql of [
      "SELECT * FROM duckdb_extension_repositories()",
      "SELECT * FROM duckdb_secrets()",
      "SELECT * FROM duckdb_logs()",
      "SELECT getenv('HOME')",
      "SELECT getvariable('x')",
      "SELECT to_aggregate_state(1, 'sum', ['INTEGER'])",
      "SELECT __internal_compress_string_uhugeint('x')",
      "SELECT * FROM (SELECT 1) WHERE \"main\".getenv('HOME') = ''",
    ]) await expect(run(sql), sql).rejects.toMatchObject({ code: "sql_rejected" });
  });

  it("refuses a name of more parts than it can check", async () => {
    for (const sql of ["SELECT * FROM a.b.c.roads", "SELECT a.b.c.getenv('HOME')", "SELECT 1::a.b.c.d", "SHOW a.b.c.roads"]) {
      await expect(run(sql), sql).rejects.toMatchObject({ code: "sql_error", message: expect.stringContaining("too many parts") });
    }
  });

  it("checks the name that runs, where a written tree says two", async () => {
    const honest = JSON.parse(String((await conn.runAndReadAll("SELECT json_serialize_sql('SELECT upper(name) FROM roads')")).getRows()[0][0]));
    const serialized = (tree: unknown) => `SELECT * FROM json_execute_serialized_sql(${literal(JSON.stringify(tree))})`;
    expect((await run(serialized(honest))).preview).toHaveLength(1);
    const change = (apply: (node: { from_table: Record<string, unknown>; select_list: Record<string, unknown>[]; cte_map: { map: unknown[] } }) => void) => {
      const tree = structuredClone(honest);
      apply(tree.statements[0].node);
      return serialized(tree);
    };
    for (const sql of [
      change((node) => { node.from_table.qualified_name = { path: [OUTSIDE] }; }),
      change((node) => { delete node.from_table.qualified_name; node.from_table.table_name = OUTSIDE; }),
      change((node) => { node.select_list[0].qualified_name = { path: ["getenv"] }; }),
      change((node) => { delete node.select_list[0].qualified_name; node.select_list[0].function_name = "getenv"; }),
      change((node) => { node.from_table.qualified_name = "roads"; }),
      change((node) => { node.from_table = { type: "EMPTY", qualified_name: { path: ["roads"] } }; }),
      change((node) => { node.select_list[0].arguments = [1]; }),
      change((node) => { node.from_table = { type: "TABLE_FUNCTION", function: { ...node.select_list[0], qualified_name: { path: ["read_text"] } } }; }),
      change((node) => { node.cte_map.map = [{ key: "w", value: { query_node: { type: "COPY_QUERY_NODE" } } }]; }),
      serialized({ error: true }), serialized([]), serialized(null),
    ]) await expect(run(sql), sql).rejects.toMatchObject({ code: "sql_rejected" });
  });
});

describe("the locked engine by itself", () => {
  it.each(STATEMENTS.filter((sql) => !/MACRO|:memory:|PRAGMA/.test(sql)))("refuses %s", async (sql) => {
    await expect(conn.run(sql)).rejects.toThrow();
  });

  it("reads and writes no file outside its two folders", async () => {
    for (const sql of [
      `SELECT * FROM read_text('${OUTSIDE}')`, `SELECT * FROM '${OUTSIDE}'`, "SELECT * FROM read_csv('https://example.com/a.csv')",
      `SELECT * FROM read_text(${literal(path.join(directory, "source.csv"))})`, `SELECT * FROM read_blob(${literal(path.join(directory, "metadata.sqlite"))})`,
      "SELECT * FROM glob('/etc/*')", "WITH w AS (COPY (SELECT 1) TO '/tmp/dezfil-walls.csv') SELECT 1",
      `COPY (SELECT 1) TO ${literal(path.join(artifacts(), "..", "walls.csv"))}`,
    ]) await expect(conn.runAndReadAll(sql), sql).rejects.toThrow(/disabled by configuration|disabled through configuration|does not exist/);
    expect(existsSync("/tmp/dezfil-walls.csv")).toBe(false);
  });

  it("holds its settings, for every connection", async () => {
    const said = await conn.runAndReadAll("SELECT name, value FROM duckdb_settings()");
    const values = new Map(said.getRows().map(([name, value]) => [String(name), String(value)]));
    for (const [name, value] of Object.entries({
      enable_external_access: "false", autoinstall_known_extensions: "false", autoload_known_extensions: "false", lock_configuration: "true",
      allow_extension_repositories: "forbidden", allow_unsigned_extensions: "false", allowed_configs: "[]", show_behavior: "TABLE", temp_directory: "",
    })) expect(values.get(name)?.toUpperCase(), name).toBe(value.toUpperCase());
    const loose = new Set<string>();
    for (const name of values.keys()) for (const sql of [`SET GLOBAL ${name} = DEFAULT`, `SET ${name} = DEFAULT`, `RESET ${name}`]) await conn.run(sql).then(() => loose.add(name), () => {});
    // Where a connection looks for a plain name, and nothing more.
    expect([...loose].sort()).toEqual(["schema", "search_path"]);
  });
});

/** Statements of every shape the engine writes in more ways than one. */
const SHAPES = [
  "SELECT abs(-1), struct_pack(a := 1, \"B b\" := 2), {'a': 1, 'b': [1, 2]}, [x + 1 for x in [1, 2] if x > 1]",
  "SELECT * FROM read_csv('x', header = true, delim := ',') AS r(a, b)",
  "SELECT x::DECIMAL(10, 2), y::INTEGER[][3], z::STRUCT(a INTEGER, b GEOMETRY('OGC:CRS84')), m::MAP(INTEGER, VARCHAR), t::TIMETZ, q::main.foo",
  "SELECT sum(DISTINCT x ORDER BY y) FILTER (WHERE z), lag(x, 1, 0 IGNORE NULLS) OVER w, first_value(x ORDER BY y) OVER w FROM t WINDOW w AS (PARTITION BY a ORDER BY b)",
  "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 3), s AS NOT MATERIALIZED (FROM r) SELECT * FROM s",
  "SELECT a.b.f(1), t.geom.st_transform('EPSG:4326', 'EPSG:3857') FROM catalog.schema.t",
  "SELECT * EXCLUDE (a) REPLACE (b + 1 AS b) RENAME (c AS d), COLUMNS('x.*'), COLUMNS(c -> c LIKE 'a%') FROM t",
  "SELECT list_transform(l, lambda x, i: x + i), list_reduce(l, (a, b) -> a + b), x IN (1, 2), x NOT IN (SELECT 1), x BETWEEN 1 AND 2, CASE a WHEN 1 THEN 2 END",
  "FROM (PIVOT t ON a IN ('x', 'y') USING sum(b))",
  "FROM (UNPIVOT t ON a, b INTO NAME n VALUE v)",
  "SELECT * FROM a ASOF JOIN b ON a.x >= b.x LEFT JOIN c USING (x), LATERAL (SELECT a.x) l, (VALUES (1), (2)) v(i)",
  "SELECT a, count(*) FROM t GROUP BY GROUPING SETS ((a), ()) HAVING count(*) > 1 QUALIFY row_number() OVER () = 1 ORDER BY a DESC NULLS LAST LIMIT 5 OFFSET 2",
  "SELECT 1 UNION ALL BY NAME SELECT 2 AS b INTERSECT SELECT 3 EXCEPT ALL SELECT 4",
  "SELECT 123456789012345678901234567890, 1e400, 1.50, 'a''b', e'\\n', true, null, DATE '2020-01-01', x'00', INTERVAL 3 DAY",
  "SELECT * FROM (DESCRIBE t), (SUMMARIZE SELECT 1), (SHOW TABLES), t TABLESAMPLE 10%, unnest([1, 2]) u",
  "SELECT DISTINCT ON (a) b, a->'$.b', a->>'c', a COLLATE nocase FROM t",
];

it.each(SHAPES)("reads a statement without losing any of it: %s", async (sql) => {
  const own = String((await conn.runAndReadAll("SELECT json_deserialize_sql(json_serialize_sql(?::VARCHAR))", [sql])).getRows()[0][0]);
  const tree = await parseSql(conn, sql);
  expect(tree.error).toBe(false);
  expect(await sqlText(conn, tree)).toBe(own);
  expect(JSON.stringify(tree)).not.toMatch(/"qualified_name"|"arguments"/);
});

it("says that a tree is unreadable rather than throwing", () => {
  expect(readTree("[]")).toMatchObject({ error: true });
  expect(readTree('{"error":false,"statements":[{"class":"FUNCTION","function_name":"a","qualified_name":{"path":[1]}}]}')).toMatchObject({ error: true });
  expect(readTree('{"error":false,"statements":[{"class":"FUNCTION","function_name":"a","arguments":[{}]}]}')).toMatchObject({ error: true });
});

it("keeps what version 1 of the engine did with the same text", async () => {
  const { preview } = await run(`SELECT list_transform([1, 2], x -> x + 1) AS arrow, 1 // 0 AS by_zero, 5 % 0 AS rest, NULL AS nothing,
    round(ST_Distance_Spheroid(ST_Point(52.52, 13.405), ST_Point(48.137, 11.575)) / 1000) AS kilometres,
    round(ST_X(ST_Transform(ST_Point(52.52, 13.405), 'EPSG:4326', 'EPSG:3857'))) AS east`);
  expect(preview).toEqual([{ arrow: [2, 3], by_zero: null, rest: null, nothing: null, kilometres: 505, east: 1492238 }]);
  expect((await run("SELECT NULL AS nothing")).columns[0].type).toBe("INTEGER");
  // A name that is not there leaves the open transaction usable.
  await conn.run("BEGIN TRANSACTION");
  await expect(conn.run("DESCRIBE SELECT * FROM nowhere")).rejects.toThrow();
  await expect(conn.run("SELECT nowhere")).rejects.toThrow();
  expect((await conn.runAndReadAll("SELECT 1")).getRows()).toEqual([[1]]);
  await conn.run("ROLLBACK");
  expect(await namedSql(conn, "SELECT list_transform([1], x -> x + 1)")).toContain("->");
});

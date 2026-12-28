import { readDocumentRevision as readEditRevision } from "@/lib/metadata/revisions";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { ingestFile } from "@/lib/ingest/ingest";
import { connectQueryInstance, resetQueryInstance } from "@/lib/duckdb";
import { CATALOG_COLUMNS } from "./catalogue-policy";
import { executeQuery } from "./execute";
import { namedSql } from "./named-sql";
import { scopedDatasets } from "./access";

const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
const scope = () => testAccountScope();
beforeEach(async () => {
 directory = await mkdtemp(path.join(initialDir, "file-sql-")); process.env.DEZFIL_DATA_DIR = directory;
 closeMetadataDb(); resetQueryInstance();
 const source = path.join(directory, "source.csv"); await writeFile(source, "sentinel,lon,lat\nowned,1,2\n");
 await ingestFile(scope(), source, "roads.csv");
});
afterEach(async () => { vi.restoreAllMocks(); closeMetadataDb(); resetQueryInstance(); process.env.DEZFIL_DATA_DIR = initialDir; await rm(directory, { recursive: true, force: true }); });
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const direct = [
 "read_parquet", "parquet_scan", "read_csv", "read_csv_auto", "read_json", "read_json_auto", "read_ndjson", "read_json_objects", "read_text", "read_blob", "read_duckdb", "glob", "sniff_csv", "parquet_metadata", "parquet_schema", "parquet_file_metadata", "parquet_kv_metadata", "parquet_full_metadata", "ST_Read", "ST_Read_Meta", "ST_ReadOSM", "ST_ReadSHP", "shapefile_meta",
];
it("refuses every file reader before any user target can be bound or probed", async () => {
 const conn = await connectQueryInstance();
 const calls = vi.spyOn(conn, "runAndReadAll");
 try {
  for (const fn of direct) {
   calls.mockClear();
   await expect(namedSql(conn, `SELECT * FROM ${fn}('/absent-private.parquet')`), fn).rejects.toMatchObject({ code: "sql_rejected" });
   expect(calls.mock.calls.every(([sql]) => String(sql).startsWith("SELECT json_serialize_sql("))).toBe(true);
  }
 } finally { conn.disconnectSync(); }
});
it.each(["duckdb_connection_count", "duckdb_approx_database_count", "duckdb_memory"])("refuses instance-wide telemetry from %s before binding", async fn => {
 const conn = await connectQueryInstance();
 const calls = vi.spyOn(conn, "runAndReadAll");
 try {
  await expect(namedSql(conn, `SELECT * FROM ${fn}()`)).rejects.toMatchObject({ code: "sql_rejected", status: 400 });
  expect(calls.mock.calls.every(([sql]) => String(sql).startsWith("SELECT json_serialize_sql("))).toBe(true);
 } finally { conn.disconnectSync(); }
});
it("refuses owned, foreign, missing and scratch paths with the same result", async () => {
 const own = scopedDatasets(scope())[0];
 const bob = testAccountScope(undefined, "bob");
 const source = path.join(directory, "bob.csv"); await writeFile(source, "secret\nforeign\n"); await ingestFile(bob, source, "roads.csv");
 for (const file of [own.file, scopedDatasets(bob)[0].file, "tables/missing.parquet", "tmp/tile-export.parquet"]) {
  for (const sql of [`SELECT * FROM read_parquet(${lit(path.join(directory, file))})`, `SELECT * FROM ${lit(path.join(directory, file))}`]) {
   await expect(executeQuery(scope(), sql)).rejects.toMatchObject({ code: "sql_rejected", message: "Queries must use named datasets. File access and engine path discovery are not accepted." });
  }
 }
 expect((await executeQuery(scope(), "SELECT sentinel FROM roads")).preview).toEqual([{ sentinel: "owned" }]);
});
const indirect = [
 "WITH x AS (SELECT * FROM read_parquet('missing.parquet')) SELECT * FROM x",
 "SELECT (SELECT content FROM read_text('missing'))",
 "SELECT * FROM query('SELECT * FROM ' || 'read_parquet(''missing.parquet'')')",
 "SELECT * FROM query_table('missing.' || 'parquet')",
 "SELECT * FROM query_table('main.parquet')",
 "SELECT #1 FROM duckdb_views()",
 "SELECT * FROM query_table(['roads', 'missing.parquet'], true)",
 "SELECT * FROM query_table(current_setting('allowed_' || 'directories')[1])",
 "SELECT * FROM json_execute_serialized_sql(json_serialize_sql('SELECT * FROM read_text(''missing'')'))",
 "SELECT * FROM histogram('missing.parquet', sentinel)",
 "SELECT * FROM histogram_values('missing.parquet', sentinel)",
 "SELECT * FROM pragma_table_info('missing.parquet')",
 "SELECT * FROM pragma_show('SELECT * FROM read_parquet(''missing.parquet'')')",
 "SELECT * FROM summary((SELECT * FROM read_parquet('missing.parquet')))",
 "SELECT * FROM sql_auto_complete('SELECT * FROM ''/private/')",
 "SELECT view_name FROM duckdb_views() v(a,b,c,d,e,f,g,h,i,j,k,view_name,l)",
 "SELECT (SELECT v.sql) FROM duckdb_views() v",
 "SELECT * FROM query_table((SELECT sql FROM duckdb_views() LIMIT 1))",
 "PIVOT duckdb_views() ON sql USING count(*)",
 "SELECT sql FROM duckdb_views()",
 "SELECT sql FROM main.duckdb_views",
 "SELECT sql FROM query_table('duckdb_' || 'views')",
 "SELECT view_definition FROM information_schema.views",
 "SELECT definition FROM pg_catalog.pg_views",
 "SELECT sql FROM sqlite_master",
 "SELECT * FROM duckdb_views()",
 "SELECT to_json(v) FROM duckdb_views() v",
 "SELECT COLUMNS('.*') FROM duckdb_views()",
 "SELECT pg_get_viewdef(1)",
 "SELECT current_setting('allowed_directories')",
 "SELECT * FROM duckdb_settings()",
 "SELECT * FROM pg_catalog.pg_settings",
 "SELECT * FROM duckdb_external_file_cache()",
 "SELECT * FROM duckdb_temporary_files()",
 "SELECT * FROM duckdb_logs_parsed('QueryLog')",
 "SELECT current_query()",
 "SELECT json_serialize_plan('SELECT * FROM roads')",
 "SELECT main.json_serialize_plan('SELECT * FROM ' || 'read_parquet(''missing.parquet'')', optimize := true)",
 "SELECT list_transform(['SELECT 1'], lambda x: json_serialize_plan(x))",
 "SELECT * FROM query('SELECT json_serialize_plan(''SELECT 1'')')",
 "SELECT ('SELECT 1').json_serialize_plan()",
 "SELECT \"JSON_Serialize_Plan\"('SELECT 1')",
 "SELECT * FROM histogram(technique := 'auto', source := 'missing.parquet', col_name := sentinel)",
 "SELECT * FROM histogram(col_name := sentinel, 'missing.parquet')",
 "SELECT * FROM query_table(by_name := true, 'missing.parquet')",
 "SELECT view_name FROM query_table(['roads', 'duckdb_views'])",
 "SELECT view_name FROM query_table(['duckdb_views', 'duckdb_tables'], true)",
 "SELECT view_name FROM duckdb_views() JOIN (SELECT 'x' AS sql) USING (sql)",
 "SELECT view_name FROM duckdb_views() ASOF JOIN (SELECT 'x' AS SQL) USING (SQL)",
 "SELECT view_name FROM duckdb_views() SEMI JOIN (SELECT 'x' AS sql) USING (sql)",
 "SELECT view_name FROM (SELECT 'x' AS sql) LEFT JOIN duckdb_views() USING (sql)",
 "SELECT view_name FROM duckdb_views() NATURAL JOIN (SELECT 'x' AS sql)",
 "SELECT view_name FROM (duckdb_views() CROSS JOIN roads) JOIN (SELECT 'x' AS sql) USING (sql)",
 "SELECT database_name FROM duckdb_databases() JOIN (SELECT 'x' AS path) USING (path)",
];
it.each(indirect)("refuses indirect file or discovery SQL: %s", async sql => {
 await expect(executeQuery(scope(), sql)).rejects.toMatchObject({ code: "sql_rejected" });
});
/** The engine's catalogues, and in each a column that tells a path, a definition or a setting. */
const hidden = [
 ["duckdb_views()", "sql"], ["duckdb_views", "sql"], ["duckdb_tables()", "sql"], ["duckdb_indexes()", "sql"], ["duckdb_databases()", "path"], ["duckdb_functions()", "macro_definition"], ["duckdb_settings()", "value"], ["duckdb_extensions()", "install_path"],
 ["sqlite_master", "sql"], ["sqlite_temp_master", "sql"], ["information_schema.views", "view_definition"], ["pg_catalog.pg_views", "definition"], ["pg_catalog.pg_indexes", "indexdef"], ["pg_catalog.pg_settings", "setting"], ["pragma_database_list", "file"],
];
it.each(hidden)("gives no way of writing it the hidden column of %s", async (catalogue, column) => {
 const name = catalogue.replace("()", "").split(".").at(-1)!;
 for (const sql of [
  `SELECT ${column}.lower() AS told FROM ${catalogue}`,
  `SELECT v.${column}.lower() AS told FROM ${catalogue} v`,
  `SELECT (SELECT v.${column} FROM (SELECT 1 AS a) AS v) AS told FROM ${catalogue} v`,
  `SELECT (SELECT ${column} FROM (SELECT 1 AS a) AS ${name}) AS told FROM ${catalogue}`,
  `SELECT v.${column} AS told FROM ${catalogue} v, (SELECT 1 AS a) v`,
  `SELECT (WITH c AS (SELECT v.${column} AS told) SELECT told FROM c) AS told FROM ${catalogue} v`,
  `SELECT main.${name}.${column} AS told FROM ${catalogue}, (SELECT 1 AS a) AS main`,
  `SELECT ${column}.lower() AS told FROM query_table('${catalogue.replace("()", "")}')`,
  `SELECT told FROM query('SELECT ${column}.lower() AS told FROM ${catalogue}')`,
  `SELECT bin.lower() AS told FROM histogram_values('${catalogue.replace("()", "")}', ${column})`,
 ]) await expect(executeQuery(scope(), sql), sql).rejects.toMatchObject({ status: 400 });
 // A star over two relations of one name shows what may be read, and not the column.
 const starred = await executeQuery(scope(), `SELECT * FROM ${catalogue} v, (SELECT 1 AS a) v`).then((result) => result.columns.map((each) => each.name), () => []);
 expect(starred).not.toContain(column);
});
it("reads the open columns of every catalogue, under its name and under another", async () => {
 // The engine looks into its own folder for the extensions, which its lock refuses.
 await expect(executeQuery(scope(), "SELECT extension_name FROM duckdb_extensions()")).rejects.toMatchObject({ status: 400 });
 for (const [catalogue, columns] of Object.entries(CATALOG_COLUMNS)) {
  if (catalogue === "duckdb_extensions") continue;
  const from = catalogue.startsWith("duckdb_") ? `${catalogue}()` : catalogue.startsWith("pg_") ? `pg_catalog.${catalogue}` : catalogue;
  const short = catalogue.split(".").at(-1)!;
  for (const sql of [`SELECT ${columns.join(", ")} FROM ${from}`, `SELECT ${columns.map((column) => `${short}.${column}`).join(", ")} FROM ${from}`, `SELECT ${columns.map((column) => `v.${column}`).join(", ")} FROM ${from} AS v`]) {
   expect((await executeQuery(scope(), sql)).columns.map((column) => column.name), sql).toEqual(columns);
  }
 }
 expect((await executeQuery(scope(), "SELECT v.view_name, count(*) AS n FROM query_table('duckdb_views') v WHERE NOT v.internal GROUP BY ALL")).preview).toEqual([{ view_name: "roads", n: "1" }]);
});
/** Statements that define a name in a WITH clause and also write it where the
 * engine looks past that clause: for a table, a catalogue or a file. */
const past = (name: string, column: string, written = name) => {
 const n = `"${name}"`, w = `"${written}"`, c = `${column}::VARCHAR AS told`, target = name.replace(/'/g, "''");
 return [
  `WITH RECURSIVE ${n}(told) AS (SELECT ${c} FROM ${w} UNION ALL SELECT 'x' WHERE false) SELECT * FROM ${n}`,
  `WITH RECURSIVE ${n}(told) AS (SELECT ${c} FROM ${w} UNION SELECT told FROM ${n} WHERE false) SELECT * FROM ${n}`,
  `WITH RECURSIVE ${n}(told) AS (SELECT * FROM (SELECT (SELECT min(${column}::VARCHAR) FROM ${w}) AS told) UNION ALL SELECT 'x' WHERE false) SELECT * FROM ${n}`,
  `WITH RECURSIVE ${n}(told, k) USING KEY (k) AS (SELECT ${c}, 1 AS k FROM ${w} UNION SELECT told, k FROM ${n} WHERE false) SELECT * FROM ${n}`,
  `WITH RECURSIVE o(told) AS (SELECT 'x' UNION ALL (WITH RECURSIVE ${n}(told) AS (SELECT ${c} FROM ${w} UNION ALL SELECT 'x' WHERE false) SELECT ${n}.told FROM ${n}, o WHERE o.told = 'x' AND ${n}.told <> 'x')) SELECT * FROM o`,
  `WITH RECURSIVE o(told) AS ((WITH ${n} AS (SELECT 'x' AS told) SELECT told FROM ${n}) UNION ALL SELECT s.${column}::VARCHAR FROM ${w} s, o WHERE o.told = 'x') SELECT * FROM o LIMIT 9`,
  `(WITH ${n} AS (SELECT 'x' AS told) SELECT told FROM ${n}) UNION ALL SELECT ${c} FROM ${w}`,
  `SELECT ${c} FROM ${w} UNION ALL (WITH ${n} AS (SELECT 'x' AS told) SELECT told FROM ${n})`,
  `SELECT ${c}, (WITH ${n} AS (SELECT 1 AS a) SELECT a FROM ${n}) AS a FROM ${w}`,
  `SELECT * FROM (WITH ${n} AS (SELECT 1 AS a) SELECT a FROM ${n}) q, (SELECT ${c} FROM ${w}) p`,
  `WITH a AS (SELECT ${c} FROM ${w}), ${n} AS (SELECT 1 AS a) SELECT * FROM a`,
  `WITH ${n} AS (SELECT ${c} FROM ${w}) SELECT * FROM ${n}`,
  `WITH ${n} AS MATERIALIZED (SELECT ${c} FROM ${w}) SELECT * FROM ${n}`,
  `WITH ${n} AS (SELECT 'x' AS told) SELECT ${c} FROM main.${w}`,
  `WITH ${n} AS (SELECT 'x' AS told) SELECT ${c} FROM recurring.${w}`,
  `WITH RECURSIVE ${n}(told) AS (SELECT ${c} FROM recurring.${w} UNION ALL SELECT 'x' WHERE false) SELECT * FROM ${n}`,
  `WITH ${n} AS (SELECT 'x' AS told) SELECT ${c} FROM query('SELECT ${column} FROM "${target}"')`,
  `WITH ${n} AS (SELECT 'x' AS ${column}) SELECT ${c} FROM query_table('"${target}"')`,
  `WITH ${n} AS (SELECT 'x' AS ${column}) SELECT ${c} FROM query_table(['"${target}"'])`,
  `WITH RECURSIVE ${n}(${column}) AS (SELECT ${c} FROM query_table('"${target}"') UNION ALL SELECT 'x' WHERE false) SELECT * FROM ${n}`,
  `WITH ${n} AS (SELECT 'x' AS ${column}) SELECT bin::VARCHAR AS told FROM histogram_values('"${target}"', ${column})`,
  `WITH ${n} AS (SELECT 'x' AS ${column}) SELECT * FROM pragma_show('"${target}"')`,
 ];
};
it("refuses the path of a file as a name, also where a WITH clause defines it", async () => {
 const bob = testAccountScope(metadataDb(), "bob"), source = path.join(directory, "bob.csv");
 await writeFile(source, "sentinel\nforeign\n"); await ingestFile(bob, source, "secrets.csv");
 const folder = path.join(directory, "tables"), file = path.join(directory, scopedDatasets(bob)[0].file);
 for (const name of [file, path.join(folder, "*.parquet"), path.join(folder, "?*"), `file://${file}`, `${folder}/./${path.basename(file)}`, "tables/x.parquet", "https://example.com/x.parquet"]) {
  for (const sql of past(name, "sentinel")) await expect(executeQuery(scope(), sql), sql).rejects.toMatchObject({ code: "sql_rejected" });
 }
 for (const sql of ['SELECT * FROM "a/b".range(3)', 'SELECT * FROM "a/b".main.range(3)', 'SELECT * FROM "a\\\\b".range(3)']) await expect(executeQuery(scope(), sql), sql).rejects.toMatchObject({ code: "sql_rejected" });
 // Two names that one way of folding letters takes for the same, and the engine does not.
 const pattern = path.join(folder, "[k0-9a-f]*.parquet");
 for (const sql of [...past(pattern.replace("[k", "[\u212a"), "sentinel", pattern), ...past(pattern, "sentinel", pattern.replace("[k", "[\u212a"))]) await expect(executeQuery(scope(), sql), sql).rejects.toMatchObject({ code: "sql_rejected" });
});
it.each([["sqlite_master", "sql"], ["duckdb_views", "sql"], ["duckdb_settings", "value"], ["duckdb_databases", "path"]])("shows nothing hidden of %s to a statement that defines a name like it", async (name, column) => {
 const told = async (sql: string) => executeQuery(scope(), sql).then((result) => JSON.stringify(result.preview), (error: { status?: number }) => { expect(error.status, sql).toBe(400); return ""; });
 for (const written of [name, name.toUpperCase(), name.replace("k", "\u212a")]) {
  for (const sql of [...past(name, column, written), ...past(written, column, name)]) {
   const answer = await told(sql);
   expect(answer, sql).not.toMatch(/CREATE|read_parquet|allowed_dir|\/|GiB|MiB/);
  }
 }
});
it("keeps a dataset apart from a catalogue of nearly its name", async () => {
 const source = path.join(directory, "near.csv"); await writeFile(source, "a\n1\n");
 const conn = await connectQueryInstance();
 try {
  await conn.run('CREATE TEMP VIEW "duc\u212adb_views" AS SELECT 1 AS sql');
  await expect(namedSql(conn, "SELECT sql FROM duckdb_views")).rejects.toMatchObject({ code: "sql_rejected" });
 } finally { conn.disconnectSync(); }
});
it("keeps recursion, and names that a WITH clause shares with a dataset", async () => {
 for (const [sql, rows] of [
  ["WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 3) SELECT n::VARCHAR AS a FROM r ORDER BY 1", ["1", "2", "3"]],
  ["WITH RECURSIVE Roads(a) AS (SELECT sentinel FROM roads UNION ALL SELECT a || '!' FROM ROADS WHERE length(a) < 7) SELECT a FROM roads ORDER BY 1", ["owned", "owned!", "owned!!"]],
  ["WITH RECURSIVE r(k, n) USING KEY (k) AS (SELECT 1, 1 UNION SELECT k, n + 1 FROM recurring.r WHERE n < 3) SELECT n::VARCHAR AS a FROM r", ["3"]],
  ["WITH roads AS (SELECT sentinel || '!' AS a FROM roads) SELECT a FROM roads", ["owned!"]],
  ["(WITH roads AS (SELECT 'x' AS a) SELECT a FROM roads) UNION ALL SELECT sentinel FROM roads ORDER BY 1", ["owned", "x"]],
  ["WITH \"x.parquet\" AS (SELECT sentinel AS a FROM roads) SELECT a FROM \"X.parquet\"", ["owned"]],
  ["WITH \"how many?\" AS (SELECT 'x' AS a) SELECT a FROM \"how many?\"", ["x"]],
  ["WITH \"\u212am\" AS (SELECT 'x' AS a) SELECT a FROM \"\u212aM\"", ["x"]],
 ] as const) expect((await executeQuery(scope(), sql)).preview.map((row) => row.a), sql).toEqual(rows);
});
it("takes the options of a reader by their names", async () => {
 for (const sql of ["SELECT * FROM histogram('roads', lon, bin_count := 2)", "SELECT * FROM histogram('roads', col_name := lon, technique := 'auto')", "SELECT * FROM histogram_values('roads', lon, bin_count := 2)", "SELECT sentinel FROM query_table(['roads'], true)"]) await expect(executeQuery(scope(), sql), sql).resolves.toMatchObject({ rowCount: expect.any(Number) });
 await expect(executeQuery(scope(), "SELECT * FROM constructor")).rejects.toMatchObject({ code: "sql_error", message: "The query refers to an unknown table." });
});
it("keeps safe name discovery, expressions, CTEs and dynamic dataset SQL", async () => {
 for (const sql of ["SELECT sentinel FROM query_table('ro' || 'ads')", "SELECT sentinel FROM query('SELECT sentinel FROM roads')", "WITH \"x.parquet\" AS (SELECT * FROM roads) SELECT sentinel FROM \"x.parquet\"", "SELECT 'read_parquet(' AS text", "SELECT * FROM json_execute_serialized_sql(json_serialize_sql('SELECT sentinel FROM roads'))", "SELECT * FROM pragma_show('roads')", "WITH duckdb_views AS (SELECT 1 AS x) SELECT * FROM query_table('duckdb_views')", "SELECT database_name, schema_name, view_name FROM duckdb_views() WHERE NOT internal", "SELECT * FROM information_schema.tables WHERE table_name = 'roads'"]) await expect(executeQuery(scope(), sql)).resolves.toBeDefined();
});
it("refuses saved file SQL without changing its persisted text or publication", async () => {
 const { createMap } = await import("@/lib/map-service"); const { createLayer } = await import("@/lib/layer-service");
 const { publishMap, getPublishedView, resetPublishCache } = await import("@/lib/publish/publish-service");
 const map = createMap(scope(), "Saved file query"), layer = await createLayer(scope(), map.id, { name: "Roads", sql: "SELECT * FROM roads" }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision });
 const sql = `SELECT * FROM read_parquet(${lit(path.join(directory, scopedDatasets(scope())[0].file))})`;
 metadataDb().prepare("UPDATE layers SET sql = ? WHERE id = ?").run(sql, layer.id);
 const { token } = publishMap(scope(), map.id, {}, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision }); resetPublishCache();
 const view = await getPublishedView(token, Date.now());
 expect(view?.layers[0]).toMatchObject({ render: { error: { code: "sql_rejected" } } });
 expect(metadataDb().prepare("SELECT sql FROM layers WHERE id = ?").get(layer.id)).toEqual({ sql });
 expect(metadataDb().prepare("SELECT publish_token FROM maps WHERE id = ?").get(map.id)).toEqual({ publish_token: token });
 resetPublishCache();
});

it("guards dependency analysis before it can evaluate a computed argument", async () => {
 const { queryInputs, queryInputsStrict } = await import("@/lib/operations/inputs");
 const conn = await connectQueryInstance();
 try {
  for (const analyze of [queryInputs, queryInputsStrict]) {
   await expect(analyze(conn, "SELECT * FROM query_table((SELECT content FROM read_text('missing')))", () => null)).rejects.toMatchObject({ code: "sql_rejected" });
   await expect(analyze(conn, "SELECT * FROM query('SELECT * FROM read_parquet(''missing'')')", () => null)).rejects.toMatchObject({ code: "sql_rejected" });
  }
 } finally { conn.disconnectSync(); }
});
it.each(["reader", "projection"])("refuses %s file SQL through every private SQL consumer", async kind => {
 const { createMap } = await import("@/lib/map-service");
 const { createLayer, renderLayer, baseFields, layerFieldStats, sliderPreviewData } = await import("@/lib/layer-service");
 const { classifyFill } = await import("@/lib/style/classify");
 const { layerExtent } = await import("@/lib/extent-service");
 const { searchValues } = await import("@/lib/search/value-search");
 const { exportLayerResult, exportQueryResult } = await import("@/lib/export/layer-export");
 const { materialize } = await import("@/lib/operations/materialize");
 const map = createMap(scope(), "Consumers"), layer = await createLayer(scope(), map.id, { name: "Roads", sql: "SELECT * FROM roads" }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision });
 const sql = `SELECT * FROM read_parquet(${lit(path.join(directory, scopedDatasets(scope())[0].file))})`;
 const consumerSql = kind === "projection" ? "SELECT ST_Transform(geometry, '+init=private-projection:local +type=crs', 'EPSG:4326', true) AS geometry, sentinel FROM roads" : sql;
 const saved = { ...layer, sql: consumerSql };
 for (const result of [
  () => baseFields(scope(), saved), () => layerFieldStats(scope(), saved, "sentinel"),
  () => sliderPreviewData(scope(), saved), () => classifyFill(scope(), consumerSql, "sentinel", "categorical"),
  () => exportLayerResult(scope(), saved, "csv"), () => exportQueryResult(scope(), consumerSql, "csv"),
  () => materialize(scope(), { name: "denied", sql: consumerSql, operation: "sql_step" }),
  () => createLayer(scope(), map.id, { name: "File query", sql: consumerSql }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision }),
 ]) await expect(result()).rejects.toMatchObject({ code: "sql_rejected" });
 expect(await renderLayer(scope(), saved)).toMatchObject({ ok: false, error: { code: "sql_rejected" } });
 await expect(layerExtent(scope(), saved)).rejects.toMatchObject({ code: "sql_rejected" });
 expect((await searchValues(scope(), [{ layerId: layer.id, layerName: layer.name, sql: consumerSql }], "owned")).values).toEqual([]);
 const { computeWidgetValues } = await import("@/lib/widget-service");
 const widgets = [{ id: "count", type: "formula" as const, layerId: saved.id, title: "Count", field: null, agg: "count" as const, aggField: null, unit: null, note: null, format: null, visible: true }];
 expect(await computeWidgetValues(scope(), { ...map, widgets }, [saved], [])).toMatchObject({ widgets: [{ id: "count", errorCode: "sql_rejected" }] });
 expect(scopedDatasets(scope())).toHaveLength(1);
});
it("keeps outer queries over safe catalogue projections and unrelated dataset columns", async () => {
 for (const sql of [
  "SELECT * FROM (SELECT view_name FROM duckdb_views() WHERE NOT internal) q",
  "SELECT r.* FROM roads r JOIN duckdb_views() v ON v.view_name = 'roads' WHERE NOT v.internal",
  "SELECT view_name FROM duckdb_views() JOIN (SELECT 'roads' AS view_name) USING (view_name)",
  "SELECT view_name FROM duckdb_views() JOIN duckdb_schemas() USING (schema_name)",
  "SELECT * FROM roads JOIN (SELECT 'owned' AS sentinel) USING (sentinel)", "SELECT * FROM roads NATURAL JOIN (SELECT 'owned' AS sentinel)",
 ]) await expect(executeQuery(scope(), sql)).resolves.toBeDefined();

});
it("does not let an unsupported dynamic target shape skip admission", async () => {
 const conn = await connectQueryInstance();
 try {
  for (const sql of ["SELECT * FROM query_table([NULL, 'missing.parquet'], true)", "SELECT * FROM query_table(NULL)", "SELECT * FROM query(NULL)"]) {
   await expect(namedSql(conn, sql)).rejects.toMatchObject({ code: "sql_rejected" });
  }
 } finally { conn.disconnectSync(); }
});
it("keeps safe table macros, serialized SQL and their named provenance", async () => {
 const { materialize } = await import("@/lib/operations/materialize");
 const source = scopedDatasets(scope())[0];
 for (const [name, sql] of [
  ["macro_output", "SELECT * FROM histogram_values('memory.main.roads', lon)"],
  ["serialized_output", "SELECT * FROM json_execute_serialized_sql(json_serialize_sql('SELECT * FROM roads'))"],
 ]) {
  const table = await materialize(scope(), { name, sql, operation: "sql_step" });
  expect(table.sourceParams).toMatchObject({ sql, inputs: [{ id: source.id, name: source.name }] });
 }
 expect((await executeQuery(scope(), "SELECT * FROM json_execute_serialized_sql(json_serialize_sql('SELECT 9223372036854775807::BIGINT AS n'))")).preview).toEqual([{ n: "9223372036854775807" }]);
});

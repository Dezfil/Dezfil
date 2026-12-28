import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testAccountScope } from "@/lib/test-support/accounts";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { connectQueryInstance, KEPT_FROM_VERSION_1, resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { tileScratchDir } from "@/lib/tiles/paths";
import { executeQuery } from "./execute";
import { enforceFilePolicy, READ_ONLY_REJECTION } from "./file-policy";
import { namedSql } from "./named-sql";
import { PROJECTION_REJECTION } from "./projection-policy";
import { isSqlNode, parseSql, readTree, sqlText, type SqlNode } from "./sql-tree";

/**
 * What a person's SQL may not do. The guard refuses the text, and the engine,
 * locked as it starts, refuses most of it by itself: its own settings, other
 * databases, extensions, the network, and every file outside its two folders.
 * Each wall is tried alone, so that neither hides a hole in the other.
 *
 * Inside those two folders, where the datasets lie, the guard stands alone.
 */

const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, conn: DuckDBConnection, mine: string[];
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
  mine = readdirSync(artifacts());
  const other = path.join(directory, "other.csv");
  await writeFile(other, "name,lon,lat\nsomebody-elses-row,3,4\n");
  await ingestFile(testAccountScope(metadataDb(), "somebody-else"), other, "elsewhere.csv");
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
    const inside = path.join(artifacts(), mine[0]), scratch = path.join(tileScratchDir(), "walls.csv");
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
      // The engine reads each as a SELECT, so that it is the guard that refuses.
      expect(await parseSql(conn, written), written).toMatchObject({ error: false });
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
      ]) await expect(run(sql), sql).rejects.toMatchObject({ code: "sql_rejected", message: READ_ONLY_REJECTION });
      // The engine's own parser refuses these.
      for (const sql of [`WITH RECURSIVE w AS (${statement}) SELECT 1 AS a`, `SELECT * FROM (${statement})`]) await expect(run(sql), sql).rejects.toMatchObject({ status: 400 });
    }
    expect(contents()).toEqual(before);
    expect(existsSync(scratch)).toBe(false);
    expect((await run("SELECT name FROM roads")).preview).toEqual([{ name: "owned" }]);
  });

  it("refuses every other statement in a WITH clause, and as a part of a SELECT", async () => {
    for (const sql of [
      "WITH w AS (MERGE INTO roads USING (SELECT 1 AS lon) s ON roads.lon = s.lon WHEN MATCHED THEN UPDATE SET lat = 1 RETURNING *) SELECT 1",
      ...["CREATE TABLE x AS SELECT 1", "CREATE MACRO loud(x) AS x", "DROP VIEW roads", "ATTACH '/tmp/other.db'", "SET threads = 1", "CALL enable_logging()", "PRAGMA enable_profiling",
        "INSTALL httpfs", "LOAD httpfs", "TRUNCATE roads", "EXPORT DATABASE '/tmp/dezfil-walls'", "VACUUM", "CHECKPOINT", "EXPLAIN ANALYZE SELECT 1", "PREPARE p AS SELECT 1", "EXECUTE p", "USE memory",
        "COPY roads FROM '/etc/hosts'", "COPY FROM DATABASE memory TO temp", "INSERT INTO roads DEFAULT VALUES", "UPDATE roads SET lat = 1 FROM range(1)", "DELETE FROM roads USING range(1)",
      ].map((statement) => `WITH w AS (${statement}) SELECT 1`),
      "SELECT 1 AS a INTO copied", "SELECT 1; SELECT 2",
    ]) await expect(run(sql), sql).rejects.toMatchObject({ status: 400 });
  });

  it("takes only a query where a query stands, whatever it says of itself", async () => {
    const { error, statements } = await parseSql(conn, "WITH w AS (SELECT 1 AS a) SELECT a FROM w");
    const nestedSql = async (sql: string) => sql;
    await expect(enforceFilePolicy(conn, { error, statements: structuredClone(statements) }, nestedSql)).resolves.toBe(false);
    for (const said of [{}, { class: "FUNCTION" }, { expression: {} }, { type: 1 }]) {
      const tree = structuredClone({ error, statements }) as unknown as { statements: { node: { cte_map: { map: { value: { query_node: Record<string, unknown> } }[] } } }[] };
      tree.statements[0].node.cte_map.map[0].value.query_node = { type: "COPY_QUERY_NODE", ...said };
      await expect(enforceFilePolicy(conn, tree as unknown as SqlNode, nestedSql), JSON.stringify(said)).rejects.toMatchObject({ message: READ_ONLY_REJECTION });
    }
    // The sides of a UNION and of a recursion, and what a DESCRIBE describes.
    for (const [sql, side] of [["SELECT 1 AS a UNION ALL SELECT 2", "children"], ["WITH RECURSIVE r AS (SELECT 1 AS a UNION ALL SELECT 2) FROM r", "left"], ["WITH RECURSIVE r AS (SELECT 1 AS a UNION ALL SELECT 2) FROM r", "right"], ["SELECT * FROM (DESCRIBE SELECT 1 AS a)", "query"]]) {
      for (const said of [{}, { class: "FUNCTION" }, { expression: {} }]) for (const type of ["COPY_QUERY_NODE", "INSERT_QUERY_NODE", "delete_query_node"]) {
        const tree = await parseSql(conn, sql);
        let changed = 0;
        (function change(value: unknown): void {
          if (Array.isArray(value)) { value.forEach(change); return; }
          if (!isSqlNode(value)) return;
          for (const [key, child] of Object.entries(value)) {
            if (key === side && isSqlNode(child)) { value[key] = { type, ...said }; changed++; }
            else if (key === side && Array.isArray(child) && child.length) { child[0] = { type, ...said }; changed++; }
            else change(child);
          }
        })(tree);
        expect(changed, sql).toBe(1);
        await expect(enforceFilePolicy(conn, tree, nestedSql), `${side} ${type} ${JSON.stringify(said)}`).rejects.toMatchObject({ message: READ_ONLY_REJECTION });
      }
    }
  });

  it("keeps another account's dataset out of reach, by its file and by what the engine lists", async () => {
    const theirs = path.join(artifacts(), readdirSync(artifacts()).find((name) => !mine.includes(name))!), file = literal(theirs), folder = literal(path.join(artifacts(), "*.parquet"));
    // What the lock alone would let through, so that what follows is a trial.
    expect(JSON.stringify((await conn.runAndReadAll(`SELECT name FROM read_parquet(${file})`)).getRowsJson())).toContain("somebody-elses-row");
    for (const sql of [
      `SELECT * FROM ${file}`, `FROM ${file}`, `SELECT * FROM \`${theirs}\``, `SELECT * FROM ${folder}`, `SELECT * FROM read_parquet(${folder})`, `SELECT * FROM parquet_scan(${file})`, `SELECT * FROM read_single_parquet_file(${file})`,
      `SELECT * FROM parquet_page_index(${file})`, `SELECT * FROM query_table('"${theirs}"')`, `SELECT * FROM query_table(['roads', ${file}])`, `SELECT * FROM query_table(by_name := true, ${file})`,
      `SELECT * FROM query($$SELECT * FROM query('SELECT * FROM read_parquet(${file.replace(/'/g, "''")})')$$)`, `SELECT * FROM memory.main."${theirs}"`,
      `SELECT * FROM histogram(${file}, name)`, `SELECT * FROM histogram(technique := 'roads', ${file}, name)`, `SELECT * FROM histogram(col_name := name, source := ${file})`, `SELECT * FROM histogram_values(source := ${file}, col_name := name)`,
      `SELECT * FROM pragma_table_info(${file})`, `SELECT * FROM pragma_show(${file})`, `SELECT * FROM (TABLE ${file})`, `SELECT * FROM roads, LATERAL (SELECT * FROM ${file})`, `SELECT (SELECT count(*) FROM ${file})`,
      `SELECT * FROM ${file} AT (VERSION => 1)`, `PIVOT ${file} ON name USING count(*)`, `UNPIVOT ${file} ON lon, lat INTO NAME n VALUE v`, "SELECT * FROM elsewhere",
      "SELECT * FROM duckdb_views()", "SELECT v FROM duckdb_views() v", "SELECT view_name, COLUMNS('s.l') FROM duckdb_views()", "SELECT COLUMNS(lambda c: c LIKE 'sq%') FROM duckdb_views()", "SELECT COLUMNS(c -> c LIKE 'sq%') FROM duckdb_views()",
      "SELECT view_name, #12 FROM duckdb_views()", "SELECT to_json(d) FROM duckdb_views() d", "SELECT d::VARCHAR FROM (FROM duckdb_views()) d", "SELECT view_name FROM duckdb_views() ORDER BY sql", "SELECT view_name, max(sql) OVER () FROM duckdb_views()",
      "SELECT view_name FROM duckdb_views() NATURAL JOIN (SELECT 'x' AS sql)", "SELECT view_name FROM duckdb_views() JOIN (SELECT 'x' AS sql) USING (sql)", "WITH v AS (FROM duckdb_views()) SELECT sql FROM v", "WITH v AS MATERIALIZED (SELECT * FROM duckdb_views()) SELECT view_name FROM v",
      "SELECT * EXCLUDE (sql) FROM duckdb_views()", "SELECT * RENAME (sql AS other) FROM duckdb_views()", "SELECT * REPLACE (sql AS view_name) FROM duckdb_views()", "SELECT view_name FROM duckdb_views() v, LATERAL (SELECT v.sql) l", "SELECT (SELECT sql) FROM duckdb_views()",
      "SELECT sql FROM sqlite_master", "SELECT view_definition FROM information_schema.views", "SELECT definition FROM pg_catalog.pg_views", "SELECT * FROM duckdb_settings()", "SELECT name, value FROM duckdb_settings()", "SELECT extension_name, install_path FROM duckdb_extensions()",
      "SELECT database_name, path FROM duckdb_databases()", "SELECT function_name, macro_definition FROM duckdb_functions()",
      ...["duckdb_temporary_files", "duckdb_live_query_metrics", "duckdb_external_resources", "duckdb_external_resource_types", "duckdb_grammar_extensions", "duckdb_dialects", "duckdb_triggers", "duckdb_eviction_queues", "duckdb_available_metrics", "duckdb_secret_type_parameters",
        "pragma_metadata_info", "checkpoint", "force_checkpoint", "enable_logging", "truncate_duckdb_logs", "load_aws_credentials"].map((name) => `SELECT * FROM ${name}()`),
      ...["register_external_resource", "create_external_resource", "add_grammar_extension", "sql_tokenize"].map((name) => `SELECT * FROM ${name}('x')`),
      "SHOW ALL TABLES", "SELECT * FROM (SHOW ALL TABLES)", "SHOW VARIABLES", "SHOW DATABASES",
    ]) {
      const answer = await run(sql).then((result) => ({ rows: JSON.stringify(result.preview) }), (error: { status?: number }) => ({ status: error.status }));
      if ("status" in answer) { expect(answer.status, sql).toBe(400); continue; }
      // An answer is allowed where it tells nothing of anybody else, and no path.
      for (const told of ["somebody-elses-row", "elsewhere", ".parquet", "read_parquet", directory, homedir()]) expect(answer.rows.includes(told), `${sql} tells ${told}`).toBe(false);
    }
    // The trial does not refuse what a person may ask.
    for (const sql of ["SELECT * FROM query_table('roads')", "SELECT * FROM query('FROM roads')", "SELECT name FROM `roads`", "SELECT * FROM (SUMMARIZE roads)", "PIVOT roads ON name IN ('owned') USING count(*)", "FROM (PIVOT roads ON name IN ('owned') USING count(*))",
      "SELECT * FROM roads TABLESAMPLE 100%", "SELECT view_name FROM duckdb_views() WHERE NOT internal", "WITH v AS MATERIALIZED (FROM roads) SELECT * FROM v", "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 3) SELECT * FROM r", "SELECT invoke(lambda x: x + 1, 1)",
      "SELECT ST_Point(1, 2)::GEOMETRY('EPSG:4326') AS g"]) {
      const { preview } = await run(sql);
      expect(preview.length, sql).toBeGreaterThan(0);
      expect(JSON.stringify(preview), sql).not.toMatch(/somebody|elsewhere/);
    }
  });

  it("refuses a coordinate definition in a type that is not written out", async () => {
    const conceal = (type: string) => `SELECT ST_Point(1, 2)::${type} AS g`;
    for (const sql of [
      conceal("GEOMETRY('+proj=longlat +nadgrids=/nowhere/x.gsb')"), conceal("GEOMETRY('+proj=longlat +nadgrids=' || '/nowhere/x.gsb')"), conceal("GEOMETRY('EPSG:' || '4326')"), conceal("GEOMETRY(concat('EPSG:', '4326'))"),
      conceal("STRUCT(a GEOMETRY('EPSG:' || '4326'))"), conceal("GEOMETRY('EPSG:' || '4326')[]"),
    ]) await expect(run(sql), sql).rejects.toMatchObject({ status: 400 });
    // The same in a tree that never was a text.
    const tree = await parseSql(conn, conceal("GEOMETRY('EPSG:4326')"));
    const nestedSql = async (sql: string) => sql;
    await expect(enforceFilePolicy(conn, structuredClone(tree), nestedSql)).resolves.toBe(false);
    const computed = (((await parseSql(conn, "SELECT 'EPSG:' || '4326'")).statements as { node: { select_list: unknown[] } }[])[0]).node.select_list[0];
    let replaced = 0;
    (function put(value: unknown): void {
      if (Array.isArray(value)) { value.forEach(put); return; }
      if (!isSqlNode(value)) return;
      if (value.class === "TYPE" && String(value.type_name).toLowerCase() === "geometry") { value.children = [computed]; replaced++; return; }
      Object.values(value).forEach(put);
    })(tree);
    expect(replaced).toBe(1);
    await expect(enforceFilePolicy(conn, tree, nestedSql)).rejects.toMatchObject({ code: "sql_rejected", message: PROJECTION_REJECTION });
  });

  it("refuses functions inside one another before their number doubles what they take", async () => {
    const nested = (depth: number, before: string, after: string) => `SELECT ${before.repeat(depth)}1${after.repeat(depth)} AS v`;
    for (const [before, after] of [["list_transform([1], lambda x: ", ")"], ["list_transform([1], x -> ", ")"], ["[", " for x in [1]]"], ["invoke(lambda x: ", ", 1)"]]) {
      expect((await run(nested(12, before, after))).preview, before).toHaveLength(1);
      for (const sql of [nested(13, before, after), nested(100, before, after), `SELECT * FROM query(${literal(nested(13, before, after))})`]) {
        await expect(run(sql), before).rejects.toMatchObject({ code: "sql_rejected", message: expect.stringContaining("inside one another") });
      }
    }
    // Beside one another, one after the other, or steps into a JSON value.
    for (const sql of [`SELECT ${"list_transform(".repeat(40)}[1]${", lambda x: x + 1)".repeat(40)} AS v`, `SELECT '{}'::JSON${"->'a'".repeat(40)} AS v`, `SELECT ${Array.from({ length: 40 }, () => "list_transform([1], lambda x: x)").join(", ")}`]) {
      expect((await run(sql)).preview, sql.slice(0, 60)).toHaveLength(1);
    }
    for (const sql of [nested(5000, "(", ")"), nested(5000, "abs(", ")"), nested(5000, "[", "]")]) {
      await expect(run(sql), sql.slice(0, 20)).rejects.toMatchObject({ status: 400, message: "The query is nested too deeply. Put its inner parts in a WITH clause." });
    }
  });

  it("refuses to read a file by any name for it", async () => {
    const own = path.join(artifacts(), mine[0]);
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
      "SELECT invoke(lambda x: getenv(x), 'HOME')",
      "SELECT getvariable('x')",
      "SELECT json_serialize_plan('SELECT * FROM roads', optimize := true)",
      "SELECT to_aggregate_state(1, 'sum', ['INTEGER'])",
      "SELECT __internal_compress_string_uhugeint('x')",
      "SELECT * FROM (SELECT 1) WHERE \"main\".getenv('HOME') = ''",
    ]) await expect(run(sql), sql).rejects.toMatchObject({ code: "sql_rejected" });
  });

  it("knows every function whose name says that it takes a statement, a file or a setting", async () => {
    // Table functions are refused unless the guard knows them, all others only
    // by name. One that is new here is looked at before it joins this list.
    const said = await conn.runAndReadAll(`SELECT DISTINCT function_name FROM duckdb_functions() WHERE function_type NOT IN ('table', 'pragma')
      AND regexp_matches(function_name, 'sql|plan|quer|file|path|read|write|log_|secret|env|setting|variable|extension|exec|load|attach|copy|view|import|export|install|serial') ORDER BY ALL`);
    expect(said.getRows().map(([name]) => name)).toEqual([
      "__internal_json_copy_to_geojson", "__internal_json_copy_to_json", "current_query", "current_query_id", "current_setting", "duckdb_format_sql", "duckdb_profiling_settings", "getvariable", "h3_grid_path_cells", "in_search_path",
      "json_copy_strftime_if_date", "json_copy_strftime_if_timestamp", "json_deserialize_sql", "json_extract_path", "json_extract_path_text", "json_serialize_plan", "json_serialize_sql",
      "parse_dirpath", "parse_duckdb_log_message", "parse_filename", "parse_path", "path_join", "pg_conf_load_time", "pg_get_viewdef", "write_log",
    ]);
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
    // By its lock, and not because a file or an extension happens to be missing.
    await expect(conn.run(sql)).rejects.toThrow(/disabled|forbidden|locked|not allowed|not permitted|permission/i);
  });

  it("does not hold the folder of the datasets against writing, which is the guard's to do", async () => {
    // If the engine learns to, this wall can be built twice as well.
    const written = path.join(artifacts(), "walls.parquet");
    await conn.run(`COPY (SELECT 1 AS a) TO ${literal(written)} (FORMAT parquet)`);
    expect(existsSync(written)).toBe(true);
    await rm(written);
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
    // Some that count are on no list the engine gives.
    const unlisted = [...Object.keys(KEPT_FROM_VERSION_1), "extension_directory", "geometry_always_xy"];
    for (const name of new Set([...values.keys(), ...unlisted])) for (const sql of [`SET GLOBAL ${name} = DEFAULT`, `SET ${name} = DEFAULT`, `RESET ${name}`]) await conn.run(sql).then(() => loose.add(name), () => {});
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

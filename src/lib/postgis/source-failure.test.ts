import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { format, inspect } from "node:util";
import type { DuckDBConnection } from "@duckdb/node-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, EvaluationCancelled } from "@/lib/api/errors";
import { connectionPassword, getConnection, insertConnection, listConnections } from "@/lib/metadata/connections";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { insertTable } from "@/lib/metadata/tables";
import { resetSecretKeyCache } from "@/lib/secrets";
import { testAccountScope } from "@/lib/test-support/accounts";
import { callAs } from "@/lib/test-support/rule-roads";
import { CERTIFICATE_FAILURE } from "./certificate-failure";
import { connectionRefusal, plainCause, databaseSaid, readRefusal, SourceEngineError, withoutWords } from "./source-failure";

/**
 * The engine repeats the connection string where it opens another connection
 * for a read, long after the database was attached. Whatever stage that is
 * at, the password reaches no answer, no log and no saved status.
 */
const engine = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/lib/duckdb", async (original) => {
  const connection = () => ({ run: engine.run, runAndReadAll: engine.run, prepare: engine.run, stream: engine.run, interrupt: () => {}, disconnectSync: () => {} }) as unknown as DuckDBConnection;
  const work = async (fn: (conn: DuckDBConnection) => Promise<unknown>) => fn(connection());
  return { ...await original<typeof import("@/lib/duckdb")>(), withConnection: work, withSideConnection: work };
});
vi.mock("@/lib/net/egress", async (original) => ({
  ...await original<typeof import("@/lib/net/egress")>(), resolveAllowed: async () => ["192.0.2.1"],
}));

const SECRET = "SEEDED-PASSWORD-0001", ACTOR = "alice";
const SAVED = { host: "db.example.org", port: 5432, database: "gis", username: "reader", password: SECRET, ssl: true, sslVerify: false };
type Stage = "attach" | "version" | "extension" | "columns" | "catalogue" | "rows" | "copy" | "measure" | "detach";
function stageOf(sql: string): Stage | "load" {
  if (sql.startsWith("INSTALL")) return "load";
  if (sql.startsWith("ATTACH")) return "attach";
  if (sql.startsWith("DETACH")) return "detach";
  if (sql.startsWith("COPY")) return "copy";
  if (sql.includes("read_parquet")) return "measure";
  return sql.includes("SELECT version()") ? "version" : sql.includes("pg_extension WHERE extname") ? "extension"
    : sql.includes("information_schema.columns") ? "columns" : sql.includes("pg_class") ? "catalogue" : "rows";
}

let dir: string, logged: string[], failed: string[];
beforeEach(() => {
  dir = mkdtempSync(path.join(process.cwd(), ".tmp-source-failure-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir);
  closeMetadataDb(); resetSecretKeyCache();
  const scope = testAccountScope(metadataDb(), ACTOR);
  insertConnection(scope, { ...SAVED, id: "saved", name: "City" });
  insertTable(scope, { id: "t1", name: "roads", sourceFilename: "public.roads", file: "tables/t1.parquet", format: "geoparquet", geometryColumn: null, geometryType: null,
    crsAssumed: false, headerSuspect: false, rowCount: 1, createdAt: "time", importedAt: "time", source: "postgis", sourceParams: { connectionId: "saved", schema: "public", table: "roads" } });
  logged = []; failed = [];
  // As the server's own console prints them.
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(format(...parts)); });
});
afterEach(() => { vi.restoreAllMocks(); closeMetadataDb(); resetSecretKeyCache(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

/** An engine whose statement at one stage fails, with the string it was attached by in its words. */
function failingAt(stage: Stage, says = "server closed the connection unexpectedly") {
  let attached = "";
  engine.run.mockReset().mockImplementation(async (sql: string) => {
    const at = stageOf(sql);
    if (at === "attach") attached = /ATTACH '(.*)' AS /.exec(sql)![1].replaceAll("''", "'");
    if (at === stage) {
      expect(attached, "the harness: the string holds the password").toContain(SECRET);
      failed.push(at);
      throw new Error(`IO Error: Unable to connect to Postgres at "${attached}": ${says}`);
    }
    const rows = at === "version" ? [{ v: "PostgreSQL 17" }] : at === "extension" ? [{ v: "3.5" }] : at === "columns" ? [{ column_name: "id", udt_name: "int4" }]
      : at === "measure" ? [{ column_name: "id", column_type: "INTEGER", n: 1 }] : [];
    return { getRowObjects: () => rows };
  });
}
const call = (tool: string, args: Record<string, unknown>) => callAs(metadataDb(), "cookie", ACTOR, "", tool, args);

const FAILED = "The connection failed while accessing the source.";
const UNREACHABLE = "The server is unreachable. Check host, port, and network.";
const OPERATIONS: [string, string, Record<string, unknown>, Stage[]][] = [
  ["making a connection", "create_postgis_connection", { name: "New", ...SAVED }, ["attach", "version", "extension", "detach"]],
  ["changing one", "update_postgis_connection", { id: "saved", database: "next" }, ["attach", "version", "extension", "detach"]],
  ["testing one", "test_postgis_connection", { id: "saved" }, ["attach", "version", "extension", "detach"]],
  ["listing its tables", "list_postgis_tables", { id: "saved" }, ["attach", "version", "extension", "catalogue", "detach"]],
  ["previewing a table", "preview_postgis_relation", { id: "saved", schema: "public", table: "roads" }, ["attach", "version", "extension", "columns", "rows", "detach"]],
  ["importing a table", "import_table_from_postgis", { connectionId: "saved", schema: "public", table: "roads" }, ["attach", "version", "extension", "columns", "copy", "measure", "detach"]],
  ["refreshing one", "refresh_table", { name: "roads" }, ["attach", "version", "extension", "columns", "copy", "measure", "detach"]],
];

describe("an engine error that carries the connection string", () => {
  it.each(OPERATIONS.flatMap(([what, tool, args, stages]) => stages.map((stage) => ({ what, tool, args, stage }))))("keeps the password from the answer, the log and the status when $what fails at: $stage", async ({ tool, args, stage }) => {
    failingAt(stage);
    const before = listConnections(testAccountScope(metadataDb(), ACTOR)).length;
    const answer = await call(tool, args);
    expect(failed, "the harness: it failed there").toEqual([stage]);
    const { error } = answer.body as { error: { code: string; message: string } };
    // A read the person asked for says what it is about; the rest is the connection's failure.
    if (["rows", "copy", "measure"].includes(stage)) expect([answer.status, error.code]).toEqual([422, "malformed_file"]);
    else expect({ status: answer.status, error }).toEqual({ status: 502, error: { code: "connection_failed", message: expect.stringMatching(/^The (server is unreachable|connection failed)/) } });

    const rows = metadataDb().prepare("SELECT * FROM pg_connections").all();
    for (const place of [JSON.stringify(answer.body), logged.join("\n"), JSON.stringify(rows)]) {
      expect(place).not.toContain(SECRET);
      expect(place).not.toContain("password=");
    }
    const scope = testAccountScope(metadataDb(), ACTOR);
    expect(listConnections(scope)).toHaveLength(before);
    expect([getConnection(scope, "saved")!.database, connectionPassword(scope, "saved")]).toEqual(["gis", SECRET]);
  });

  it("marks the connection as failing where its test fails after it was attached", async () => {
    failingAt("version");
    await call("test_postgis_connection", { id: "saved" });
    expect(getConnection(testAccountScope(metadataDb(), ACTOR), "saved")).toMatchObject({ status: "failing", lastCheckError: UNREACHABLE });
  });

  it("does not where only the file it wrote could not be read", async () => {
    failingAt("measure");
    await call("import_table_from_postgis", { connectionId: "saved", schema: "public", table: "roads" });
    expect(getConnection(testAccountScope(metadataDb(), ACTOR), "saved")).toMatchObject({ status: "connected" });
  });

  it("is logged by its cause alone", async () => {
    failingAt("catalogue", 'ERROR:  permission denied for table "Ada, 7 Elm Road"');
    await call("list_postgis_tables", { id: "saved" });
    failingAt("catalogue", "ERROR:  Ada lives in 7 Elm Road");
    await call("list_postgis_tables", { id: "saved" });
    expect(logged).toEqual([
      "[postgis] an attached database could not be read: permission denied",
      "[postgis] an attached database could not be read: not a cause that is known here",
    ]);
  });
});

describe("the engine's words", () => {
  const raw = new Error(`IO Error: Unable to connect to Postgres at "host='db' password='${SECRET}'": FATAL:  password authentication failed`);
  const held = withoutWords(raw) as SourceEngineError;

  it("are in nothing that prints the error", () => {
    const refusal = new ApiError("malformed_file", "No.", 422);
    refusal.cause = held;
    for (const printed of [format(held), format(refusal), inspect(held, { showHidden: true, depth: null }), String(held), held.stack, held.message, JSON.stringify(held), JSON.stringify(Object.getOwnPropertyDescriptors(held))]) {
      expect(printed).not.toContain(SECRET);
    }
    expect(SourceEngineError.words(held)).toBe(raw.message);
  });

  it("are taken from no error that this server worded, nor twice", () => {
    for (const own of [new ApiError("query_timeout", "Slow.", 422), new EvaluationCancelled(), held]) expect(withoutWords(own)).toBe(own);
    const other = new TypeError("a mistake of ours");
    expect(readRefusal(other, SAVED)).toBe(other);
  });

  it("tell the cause", () => {
    expect(connectionRefusal(held, SAVED)).toMatchObject({ code: "connection_failed", status: 502, message: "Authentication failed. Check the username and password." });
    expect(connectionRefusal(withoutWords(new Error("SSL error: certificate verify failed")), { sslVerify: true }).message).toBe(CERTIFICATE_FAILURE);
    expect(connectionRefusal(withoutWords(new Error("something else")), SAVED).message).toBe(FAILED);
    expect(plainCause(databaseSaid(withoutWords(new Error('IO Error: "SELECT out of range": ERROR:  relation "x" does not exist\nLINE 1'))))).toBe("does not exist");
  });
});

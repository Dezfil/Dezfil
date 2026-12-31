import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeMetadataDb } from "@/lib/metadata/db";
import type { DataTable } from "@/lib/metadata/tables";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createMap } from "@/lib/map-service";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import { POST } from "./route";

/**
 * Which refusals of a query say that its text is at fault, so that a caller
 * can tell a query to fix from a run to try again. Asked of the route, with a
 * real engine: in the console, and in a map's home as the builder previews a
 * layer. Ada owns the map and `roads`; Bob edits the map and has datasets of
 * his own that Ada cannot reach.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
let mapId: string;
let damaged: DataTable;
beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "at-fault-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance();
  const file = path.join(directory, "rows.csv");
  await writeFile(file, "name,lon,lat\nzoo,13.33,52.51\n");
  const roads = await ingestFile(testAccountScope(undefined, "ada"), file, "roads.csv");
  damaged = await ingestFile(testAccountScope(undefined, "ada"), file, "damaged.csv");
  await ingestFile(testAccountScope(undefined, "bob"), file, "private_rows.csv");
  shareProject("ada", "P", [["bob", "editor"]], [roads.id, damaged.id]);
  mapId = createMap(testAccountScope(undefined, "ada"), "Survey", "P").id;
});
afterEach(async () => {
  closeMetadataDb(); resetQueryInstance();
  vi.unstubAllEnvs(); vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

async function refusal(sql: string, account = "ada", home?: "map") {
  const response = await POST(testAccountRequest(new Request("http://instance.test/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql, ...(home ? { writtenIn: { kind: "map", id: mapId } } : {}) }),
  }), undefined, account));
  const { error } = (await response.json()) as { error: { code: string; message: string; queryAtFault?: unknown } };
  return error;
}

/** Text that is wrong: what is wrong with it, the text, the code it answers,
 * and the one in the map, where that is another. */
const WRONG: [string, string, string, string?][] = [
  ["a slip in the grammar", "SELECT name FROMM roads", "sql_error"],
  ["a text that ends too early", "SELECT * FROM roads WHERE", "sql_error"],
  ["a character SQL does not know", "SELECT * FROM roads\u0000", "sql_error"],
  ["brackets inside one another without end", `SELECT ${"(".repeat(1200)}1${")".repeat(1200)}`, "sql_error"],
  ["a table that is not there", "SELECT * FROM absent", "sql_error", "table_missing"],
  ["a schema that is not there", "SELECT * FROM nobody.absent", "sql_error"],
  ["a column that is not there", "SELECT nope FROM roads", "sql_error"],
  ["a function that is not there", "SELECT nofunction(name) FROM roads", "sql_error"],
  ["a function that takes something else", "SELECT ST_Buffer(name, 'x') FROM roads", "sql_error"],
  ["a statement that writes", "DELETE FROM roads", "sql_rejected"],
  ["two statements", "SELECT 1; SELECT 2", "sql_rejected"],
  ["a file read directly", "SELECT * FROM read_csv('/tmp/x.csv')", "sql_rejected"],
  ["a coordinate definition that reads a file", "SELECT ST_AsText(ST_Transform(ST_Point(lon, lat), 'EPSG:4326', '+proj=utm +zone=33 +nadgrids=/tmp/x.gsb')) FROM roads", "sql_rejected"],
  // Worked out while the names are resolved, before the query itself is read.
  ["a function that is not there, for the name of a table", "SELECT * FROM query_table(no_such_function())", "sql_error"],
  ["a function that is not there, for a query in a query", "SELECT * FROM query(no_such_function())", "sql_error"],
  ["a table's name read from another table", "SELECT * FROM query_table((SELECT name FROM roads))", "sql_error"],
];

describe("a query whose text is wrong", () => {
  it.each(WRONG)("says so: %s", async (_what, sql, code, inMap = code) => {
    expect(await refusal(sql)).toMatchObject({ code, queryAtFault: true });
    expect(await refusal(sql, "ada", "map"), "map").toMatchObject({ code: inMap, queryAtFault: true });
  });

  it("says so of a dataset the person may not read, with the same words as before", async () => {
    expect(await refusal("SELECT * FROM bob.private_rows")).toMatchObject({ message: "The query refers to an unknown table.", queryAtFault: true });
    expect(await refusal("SELECT * FROM bob.private_rows", "ada", "map")).toMatchObject({
      message: 'The dataset "bob.private_rows" is not available to you.', queryAtFault: true,
    });
  });
});

describe("a failure that says nothing about the text", () => {
  it("does not blame it for a value that cannot be converted, though the message quotes a kind of error", async () => {
    for (const sql of ["SELECT CAST(name AS INTEGER) FROM roads", "SELECT error('Binder Error: made up') FROM roads", "SELECT error('Parser Error: made up')"]) {
      const error = await refusal(sql);
      expect(error.code, sql).toBe("sql_error");
      expect(error, sql).not.toHaveProperty("queryAtFault");
    }
  });

  it("does not blame it for a coordinate definition that stands in the data", async () => {
    const sql = "SELECT ST_AsText(ST_Transform(ST_Point(lon, lat), 'EPSG:4326', name)) AS at FROM systems";
    const file = path.join(directory, "systems.csv");
    const holding = async (system: string) => {
      await writeFile(file, `name,lon,lat\n${system},13.33,52.51\n`);
      return (await ingestFile(testAccountScope(undefined, "ada"), file, "systems.csv")).name;
    };
    const asked = (name: string) => refusal(sql.replace("systems", name));
    const error = await asked(await holding("+proj=utm +zone=33 +nadgrids=/tmp/x.gsb"));
    expect(error).toMatchObject({ code: "sql_rejected", message: expect.stringContaining("coordinate definitions are not accepted") });
    expect(error).not.toHaveProperty("queryAtFault");
    // The same text works where the data is right.
    expect(await asked(await holding("EPSG:25833"))).toBeUndefined();
  });

  it("does not blame it for a value that does not convert while a table's name is worked out", async () => {
    const error = await refusal("SELECT * FROM query_table(CAST('a' AS INTEGER))");
    expect(error.code).toBe("sql_error");
    expect(error).not.toHaveProperty("queryAtFault");
  });

  it("does not blame it for a dataset whose file is damaged, whoever reads it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await writeFile(path.join(directory, damaged.file), "not a parquet file");
    resetQueryInstance();
    for (const [sql, account, home] of [
      ["SELECT * FROM damaged", "ada", undefined], ["SELECT * FROM damaged", "ada", "map"],
      ["SELECT * FROM ada.damaged", "bob", undefined], ["SELECT * FROM damaged", "bob", "map"],
    ] as const) {
      const error = await refusal(sql, account, home);
      expect(error.code, `${account} ${home}`).toBe("sql_error");
      expect(error, `${account} ${home}`).not.toHaveProperty("queryAtFault");
    }
    // Beside it, a name that really is not there is still the text's fault.
    expect(await refusal("SELECT * FROM damaged_twice")).toHaveProperty("queryAtFault", true);
  });

  it("does not blame it for a limit of time or of size", async () => {
    vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", "1");
    const slow = await refusal("SELECT count(*) FROM range(4000000000) WHERE range % 7 = 3");
    expect(slow.code).toBe("query_timeout");
    expect(slow).not.toHaveProperty("queryAtFault");
    vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", "60");
    const large = await refusal("SELECT repeat('x', 3000000) AS value");
    expect(large.code).toBe("query_result_too_large");
    expect(large).not.toHaveProperty("queryAtFault");
  }, 30_000);
});

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DuckDBInstance, DuckDBListVector, DuckDBStructVector, type DuckDBConnection } from "@duckdb/node-api";
import { EngineEnded, engineEnvironment, RemoteInstance, streamWithin, type RemoteConnection } from "./remote";
import { bytesSent as sent } from "@/lib/test-support/engine-answers";

const LARGEST = 40 * 1024 * 1024;
let remote: RemoteInstance, there: RemoteConnection, here: DuckDBConnection;
beforeAll(async () => {
  remote = await RemoteInstance.create(":memory:", {}, { threads: 6, largestRow: LARGEST });
  there = await remote.connect();
  here = await (await DuckDBInstance.create(":memory:")).connect();
  for (const conn of [here, there]) await conn.run("LOAD spatial");
});
afterAll(() => remote.closeSync());

const read = async (conn: DuckDBConnection, sql: string) => {
  const result = await conn.stream(sql), rows: unknown[] = [];
  const names = result.deduplicatedColumnNames(), types = result.columnTypes().map(String), aliases = result.columnTypes().map((type) => type.alias);
  for (let chunk = await result.fetchChunk(); chunk?.rowCount; chunk = await result.fetchChunk()) rows.push(...chunk.getRows());
  return { names, types, aliases, rows };
};

/** One of each type, with NULLs, empty values, values of twelve bytes and
 * of more, nested ones and more rows than one chunk holds. */
const ANSWERS: [string, string][] = [
  ["every type the engine can show", "SELECT * FROM test_all_types()"],
  ["text by length, with NULLs", "SELECT CASE WHEN i % 7 = 0 THEN NULL ELSE repeat('ä', i % 30) END AS t, encode(repeat('x', i % 15)) AS b FROM range(5000) r(i)"],
  ["text that begins with a byte order mark", "SELECT chr(65279) || 'name' AS t"],
  ["the same name twice", "SELECT 1 AS a, 2 AS a, 'x' AS a"],
  ["lists of lists", "SELECT CASE WHEN i % 5 = 0 THEN NULL ELSE [[i, NULL], [], [i + 1]] END AS l, [repeat('y', i % 20)] AS t FROM range(5000) r(i)"],
  ["structs in lists in structs", "SELECT {'a': [{'b': i, 'c': 'v' || i}], 'd': NULL::INTEGER} AS s FROM range(3000) r(i)"],
  ["arrays", "SELECT array_value(i, i + 1, NULL) AS a, array_value(array_value(i, 1), array_value(2, i)) AS n, (CASE WHEN i % 3 = 0 THEN NULL ELSE [i, 7] END)::BIGINT[2] AS o FROM range(3000) r(i)"],
  ["maps and unions", "SELECT MAP {'k' || i: i, 'other': NULL} AS m, CASE WHEN i % 2 = 0 THEN union_value(n := i) ELSE i::VARCHAR::UNION(n BIGINT, s VARCHAR) END AS u FROM range(2500) r(i)"],
  ["enums", "SELECT (CASE i % 3 WHEN 0 THEN 'a' WHEN 1 THEN 'b' END)::ENUM('a', 'b') AS e FROM range(10) r(i)"],
  ["whole numbers of any size", "SELECT unnest([0, 1, -1, 255, -256, 170141183460469231731687303715884105727])::BIGNUM AS n"],
  ["variants", "SELECT unnest([42::VARIANT, 'text over twelve bytes'::VARIANT, [1, 2]::VARIANT, {'k': 'v', 'n': [1.5]}::VARIANT, NULL::VARIANT]) AS v"],
  ["geometries with their system", "SELECT ST_Point(i, 1) AS g, CASE WHEN i % 2 = 0 THEN ST_GeomFromText('POLYGON((0 0, 1 0, 1 1, 0 0))') END AS p, ST_Point2D(i, 2) AS q FROM range(3000) r(i)"],
  ["structs without names", "SELECT row(i, 'v' || i) AS t, [row(i, NULL::INTEGER)] AS l, CASE WHEN i % 2 = 0 THEN row(i) END AS n FROM range(3000) r(i)"],
  ["moments to the nanosecond, with their zone", "SELECT TIMESTAMPTZ_NS '2026-01-02 03:04:05.123456789+00' AS t"],
  ["JSON by its other name", "SELECT '{\"a\": 1}'::JSON AS j"],
  ["nothing", "SELECT 1 AS a WHERE false"],
];

describe("an engine in a process of its own", () => {
  it.each(ANSWERS)("answers as one in this process: %s", async (_, sql) => {
    const expected = await read(here, sql);
    expect(await read(there, sql)).toEqual(expected);
    const [own, sent] = [await here.runAndReadAll(sql), await there.runAndReadAll(sql)];
    expect(sent.getRowObjectsJson()).toEqual(own.getRowObjectsJson());
    expect(sent.columnTypesJson()).toEqual(own.columnTypesJson());
  });

  it("answers a statement with values, and says what one would return", async () => {
    expect((await there.runAndReadAll("SELECT json_serialize_sql(?::VARCHAR) AS j", ["SELECT 1"])).getRows()).toEqual((await here.runAndReadAll("SELECT json_serialize_sql(?::VARCHAR) AS j", ["SELECT 1"])).getRows());
    const [own, sent] = [await here.prepare("SELECT 1 AS a, ST_Point(1, 2) AS b, [1] AS c"), await there.prepare("SELECT 1 AS a, ST_Point(1, 2) AS b, [1] AS c")];
    expect(Array.from({ length: sent.columnCount }, (_, i) => [sent.columnName(i), String(sent.columnType(i))])).toEqual(Array.from({ length: own.columnCount }, (_, i) => [own.columnName(i), String(own.columnType(i))]));
  });

  it("passes the engine's own words on", async () => {
    const said = (conn: DuckDBConnection, sql: string) => conn.run(sql).then(() => "", (error: Error) => error.message);
    for (const sql of ["SELECT nothing_here", "SELEC 1", "SELECT * FROM missing", "SELECT 'x'::INTEGER"]) expect(await said(there, sql)).toBe(await said(here, sql));
  });

  it("sends heavy rows in slices, and every one of them", async () => {
    const result = await there.stream("SELECT i, repeat('z', 100000) AS t FROM range(500) r(i)"), sizes: number[] = [], seen: bigint[] = [];
    for (let chunk = await result.fetchChunk(); chunk?.rowCount; chunk = await result.fetchChunk()) {
      sizes.push(chunk.rowCount);
      for (const [i, text] of chunk.getRows()) { seen.push(i as bigint); expect((text as string).length).toBe(100000); }
    }
    expect(seen).toEqual(Array.from({ length: 500 }, (_, i) => BigInt(i)));
    expect(Math.max(...sizes)).toBeLessThan(90);
  });

  it("reads each kind of value rightly from the middle of a chunk", async () => {
    const sql = `SELECT i, repeat('z', 9000 + i % 50) AS heavy, CASE WHEN i % 7 = 0 THEN NULL ELSE i % 2 = 0 END AS flag, (i * 1.25)::DECIMAL(12, 2) AS money, CASE WHEN i % 5 = 0 THEN NULL ELSE (i * 10)::HUGEINT END AS huge,
      CASE WHEN i % 11 = 0 THEN NULL ELSE 'v' || repeat('w', i % 17) END AS word, CASE WHEN i % 3 = 0 THEN NULL WHEN i % 4 = 0 THEN [] ELSE [i, NULL, i + 1] END AS list, [['a' || i], [], NULL] AS lists,
      array_value(i, NULL, i + 2) AS array, {'a': i, 'b': CASE WHEN i % 2 = 0 THEN 'b' || i END, 'c': [i]} AS struct, MAP {'k' || i: i} AS map, CASE WHEN i % 2 = 0 THEN union_value(n := i) ELSE i::VARCHAR::UNION(n BIGINT, s VARCHAR) END AS either,
      (CASE i % 3 WHEN 0 THEN 'x' WHEN 1 THEN 'y' END)::ENUM('x', 'y') AS choice, TIMESTAMP '2026-01-01' + to_minutes(i) AS at, ST_Point(i, 1) AS place, {'n': [i]}::VARIANT AS any FROM range(5000) r(i)`;
    const result = await there.stream(sql), sizes: number[] = [];
    for (let chunk = await result.fetchChunk(); chunk?.rowCount; chunk = await result.fetchChunk()) sizes.push(chunk.rowCount);
    expect(sizes.length).toBeGreaterThan(5);
    expect((await read(there, sql)).rows).toEqual((await read(here, sql)).rows);
  });

  it("keeps a value over every ceiling in the engine, and still says how large it is", async () => {
    const result = await there.stream(`SELECT {'bytes': length(t), 'text': t} AS cell, range(6000000) AS list FROM (SELECT repeat('z', ${LARGEST + 1}) AS t)`);
    const chunk = (await result.fetchChunk())!;
    result.closeSync();
    const cell = chunk.getColumnVector(0) as DuckDBStructVector;
    expect(Number(cell.entryVectorAt(0).getItem(0))).toBe(LARGEST + 1);
    expect(() => cell.entryVectorAt(1).getItem(0)).toThrow(expect.objectContaining({ code: "query_result_too_large" }));
    expect(() => (chunk.getColumnVector(1) as DuckDBListVector).getEntryLength(0)).toThrow(expect.objectContaining({ code: "query_result_too_large" }));
  });

  it("keeps a text over its reader's ceiling in the engine, and sends what stands beside it", async () => {
    const ask = vi.spyOn(remote, "ask");
    const sql = "SELECT 'short' AS a, repeat('z', 12000000) AS b, ['one', repeat('y', 12000000)] AS c, repeat('x', 12000000) AS d";
    const first = async (ceilings: Parameters<typeof streamWithin>[2]) => {
      const result = await streamWithin(there, sql, ceilings);
      try { return (await result.fetchChunk())!; } finally { result.closeSync(); }
    };
    const chunk = await first({ row: 100_000_000, text: [1_000, 1_000, 1_000, 20_000_000] });
    const tooLarge = expect.objectContaining({ code: "query_result_too_large" });
    expect(chunk.getColumnVector(0).getItem(0)).toBe("short");
    expect(() => chunk.getColumnVector(1).getItem(0)).toThrow(tooLarge);
    const list = chunk.getColumnVector(2) as DuckDBListVector;
    expect(list.childVector.getItem(0)).toBe("one");
    expect(() => list.childVector.getItem(1)).toThrow(tooLarge);
    expect((chunk.getColumnVector(3).getItem(0) as string).length).toBe(12_000_000);
    expect(sent(await Promise.all(ask.mock.results.map((one) => one.value)))).toBeLessThan(12_001_000);
    ask.mockRestore();
    // The same row under a lighter ceiling for the whole of it.
    const light = await first({ row: 1_000_000, text: 20_000_000 });
    expect(() => light.getColumnVector(3).getItem(0)).toThrow(tooLarge);
  });

  it("leaves the rows nobody wants, so that the connection answers again", async () => {
    const result = await there.stream("SELECT repeat('z', 100000) AS t FROM range(5000)");
    expect((await result.fetchChunk())!.rowCount).toBeGreaterThan(0);
    await expect(there.run("SELECT 1")).rejects.toThrow(/open result/);
    result.closeSync();
    expect((await there.runAndReadAll("SELECT 1")).getRows()).toEqual([[1]]);
    expect(await result.fetchChunk()).toBeNull();
  });

  it("an interrupt stops the statement, and the connection answers again", async () => {
    const slow = there.run("SELECT count(*) FROM range(200000) a, range(200000) b WHERE (a.range * b.range) % 7 = 3");
    setTimeout(() => there.interrupt(), 100);
    await expect(slow).rejects.toThrow(/interrupt/i);
    expect((await there.runAndReadAll("SELECT 1")).getRows()).toEqual([[1]]);
  });

  it("goes on after a notice it cannot follow", async () => {
    remote.tell("nothing it knows", {});
    expect((await there.runAndReadAll("SELECT 1")).getRows()).toEqual([[1]]);
    expect(remote.ended).toBeNull();
  });

  it("gets none of the server's keys, options or preloads", () => {
    const server = { PATH: "/bin", HOME: "/home/node", TZ: "UTC", DUCKDB_EXTENSION_DIR: "/x", NODE_OPTIONS: "--import=x",
      DEZFIL_DATA_DIR: "/data", DEZFIL_SECRET_KEY: "k", ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k", AWS_SECRET_ACCESS_KEY: "k", PGPASSWORD: "k" } as unknown as NodeJS.ProcessEnv;
    expect(engineEnvironment(6, server)).toEqual({ PATH: "/bin", HOME: "/home/node", TZ: "UTC", UV_THREADPOOL_SIZE: "6" });
  });

  it.each([
    ["http://proxy.example:3128", "http://proxy.example:3128"],
    ["proxy.example:3128", "proxy.example:3128"],
    ["http://someone:p%40ss@word@proxy.example:3128", "http://proxy.example:3128"],
    ["someone:secret@proxy.example:3128", "proxy.example:3128"],
  ])("gets the one proxy it reads, and no password with it: %s", (address, sent) => {
    const server = { HTTP_PROXY: address, HTTPS_PROXY: "http://a:b@other", ALL_PROXY: "http://a:b@other", NO_PROXY: "x" } as unknown as NodeJS.ProcessEnv;
    expect(engineEnvironment(6, server)).toEqual({ HTTP_PROXY: sent, UV_THREADPOOL_SIZE: "6" });
  });

  it("a killed process ends what it was asked, and says so to whoever asks next", async () => {
    const other = await RemoteInstance.create(":memory:", {}, { threads: 2, largestRow: LARGEST }), conn = await other.connect();
    const slow = conn.run("SELECT count(*) FROM range(200000) a, range(200000) b WHERE (a.range * b.range) % 7 = 3");
    setTimeout(() => process.kill(other.pid!, "SIGKILL"), 100);
    await expect(slow).rejects.toBeInstanceOf(EngineEnded);
    expect((await other.whenEnded).reason).toBe("SIGKILL");
    await expect(conn.run("SELECT 1")).rejects.toBeInstanceOf(EngineEnded);
    conn.interrupt(); conn.disconnectSync(); other.closeSync();
    expect((await there.runAndReadAll("SELECT 1")).getRows()).toEqual([[1]]);
  });
});

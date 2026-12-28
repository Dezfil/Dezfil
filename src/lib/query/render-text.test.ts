import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { buildInlineAnswer } from "./render-features";
import { buildInlineText } from "./render-text";

/**
 * The text the engine writes is held to the answer built here, byte for
 * byte, so neither the browser nor the limit can tell the roads apart; and
 * what the engine spells otherwise is left to the other road. The engine runs
 * on one thread here, where both roads read the rows in the same order.
 */
let instance: DuckDBInstance, conn: DuckDBConnection;
beforeAll(async () => {
  instance = await DuckDBInstance.create(":memory:", { threads: "1" });
  conn = await instance.connect();
  for (const name of ["spatial", "json"]) { await conn.run(`INSTALL ${name}`); await conn.run(`LOAD ${name}`); }
});
afterAll(() => { conn.disconnectSync(); instance.closeSync(); });

const compose = (features: unknown[], count: number) => ({ layerId: "l", ok: true, mode: "inline", geojson: { type: "FeatureCollection", features }, featureCount: count, geometryType: "POINT" });
const rowsOf = (sql: string, properties: string[]) => ({ from: `(${sql}) AS q`, geometry: '"geom"', properties });
const written = (sql: string, properties: string[], limit = 1e8) => buildInlineText(conn, rowsOf(sql, properties), compose, limit);
const built = async (sql: string, properties: string[], limit = 1e8) => Buffer.from(JSON.stringify(await buildInlineAnswer(conn, rowsOf(sql, properties), compose, limit)));
async function same(sql: string, properties: string[]) {
  const text = await written(sql, properties), answer = await built(sql, properties);
  expect(text).not.toBeNull();
  // One difference reads the same and is as long: the engine writes the
  // letters of an escaped control character large.
  expect(text!.json.toString().replace(/\\u00[01][0-9A-F]/g, (escape) => escape.toLowerCase())).toBe(answer.toString());
  expect(text!.json.length).toBe(answer.length);
  expect(text!.count).toBe((JSON.parse(answer.toString()) as { featureCount: number }).featureCount);
  return answer;
}
const POINT = "ST_Point(13.4, 52.5) AS geom";

describe("an answer the engine writes is the one built here", () => {
  it("for every type it takes, with and without a value", async () => {
    const columns: [string, string][] = [["TRUE", "BOOLEAN"], ["-7", "TINYINT"], ["300", "SMALLINT"], ["70000", "INTEGER"], ["9007199254740991", "BIGINT"], ["-9007199254740991", "HUGEINT"],
      ["200", "UTINYINT"], ["60000", "USMALLINT"], ["4000000000", "UINTEGER"], ["12", "UBIGINT"], ["12", "UHUGEINT"], ["0.1", "FLOAT"], ["5.1", "DOUBLE"], ["'x'", "VARCHAR"],
      ["'2024-02-29'", "DATE"], ["'12:30:00.5'", "TIME"], ["'2024-02-29 12:30:00.25'", "TIMESTAMP"], ["'2024-02-29 12:30:00'", "TIMESTAMP_S"], ["'2024-02-29 12:30:00.123'", "TIMESTAMP_MS"],
      ["'2024-02-29 12:30:00.123456789'", "TIMESTAMP_NS"], ["'2024-02-29 12:30:00+02'", "TIMESTAMPTZ"], ["'0197b2a0-0000-7000-8000-000000000000'", "UUID"], ["'b'", "ENUM('a', 'b')"]];
    const names = columns.map((_, i) => `c${i}`);
    await same([columns.map(([v]) => v), columns.map(() => "NULL")].map((values) => `SELECT ${POINT}, ${columns.map(([, type], i) => `CAST(${values[i]} AS ${type}) AS c${i}`).join(", ")}`).join(" UNION ALL "), names);
  });

  it("for numbers across the range both spell alike, whole, broken, negative and zero", async () => {
    const edges = [0, -0, 1, -1, 0.00012345678901234567, 0.1 + 0.2, 1 / 3, 100, 1e15, 999999999999999.9, 123456789012345.67, -52.500000000000014, 5e-4];
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const many = Array.from({ length: 5000 }, () => (random() - 0.5) * 10 ** Math.floor(random() * 15)).filter((n) => Math.abs(n) > 0.00011);
    const values = [...edges, ...many].map((n) => (Object.is(n, -0) ? "'-0.0'::DOUBLE" : `${n}::DOUBLE`)).join(",");
    await same(`SELECT ST_Point(v, -v) AS geom, v, v::FLOAT::DOUBLE AS f FROM (SELECT unnest([${values}]) AS v)`, ["v", "f"]);
    await same(`SELECT ${POINT}, 0.0001::DOUBLE AS v`, ["v"]);
  });

  it("for any text and any column name", async () => {
    const all = Array.from({ length: 0x250 }, (_, i) => i).filter(Boolean);
    const strings = [`list_reduce(list_transform([${all.join(",")}], lambda c: chr(c::INTEGER)), lambda a, b: a || b)`, `'"\\/ é 漢 😀 '`, "''", "chr(8232)", "'it''s'"];
    const answer = await same(strings.map((s) => `SELECT ${POINT}, ${s} AS "a ""quoted"" 'name'", 1 AS "__proto__", 2 AS "ü\\n", 3 AS "2020"`).join(" UNION ALL "),
      ["a \"quoted\" 'name'", "__proto__", "ü\\n"]);
    expect(answer.includes("__proto__")).toBe(true);
  });

  it("for lines, areas and collections with their label anchors, for no property, for no row and for rows without a shape", async () => {
    const shapes = ["LINESTRING (0 0, 1.5 2, 10 10)", "POLYGON ((0 0, 4 0, 4 4, 0 4, 0 0), (1 1, 2 1, 2 2, 1 2, 1 1))", "MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0)), ((5 5, 6 5, 6 6, 5 5)))",
      "MULTIPOINT (1 2, 3 4)", "MULTILINESTRING ((0 0, 1 1), (2 2, 3.25 3))", "GEOMETRYCOLLECTION (POINT (1 2), LINESTRING (0 0, 1 1))", "POINT (1 2)"];
    const sql = shapes.map((shape, i) => `SELECT ST_GeomFromText('${shape}') AS geom, ${i} AS i`).join(" UNION ALL ");
    await same(sql, ["i"]); await same(sql, []);
    await same(`SELECT NULL::GEOMETRY AS geom, 1 AS i UNION ALL SELECT ${POINT}, 2`, ["i"]);
    await same(`SELECT ${POINT}, 1 AS i WHERE false`, ["i"]);
  });

  it("over several chunks, in the order the layer gives", async () => {
    const answer = JSON.parse((await same("SELECT ST_Point(i / 100, i / 200) AS geom, i, 'k' || (i % 7) AS k FROM range(9000) t(i) ORDER BY i DESC", ["k", "i"])).toString()) as { geojson: { features: { properties: { i: number } }[] } };
    expect(answer.geojson.features.map((f) => f.properties.i)).toEqual(Array.from({ length: 9000 }, (_, i) => 8999 - i));
  });

  it("under the same limit, to the byte", async () => {
    const sql = "SELECT ST_Point(i, i / 8) AS geom, i, 'é' || i AS k FROM range(3000) t(i)", names = ["i", "k"];
    const { length } = await built(sql, names);
    expect((await written(sql, names, length))!.json.length).toBe(length);
    for (const road of [written, built]) await expect(road(sql, names, length - 1)).rejects.toMatchObject({ code: "render_bytes_exceeded" });
  });
});

describe("what the engine spells otherwise is left to the other road", () => {
  it.each([
    ["a number under 0.0001", `SELECT ${POINT}, 0.00001::DOUBLE AS v`],
    ["a number past 1e15", `SELECT ${POINT}, 1e16::DOUBLE AS v`],
    ["no number", `SELECT ${POINT}, 'nan'::DOUBLE AS v`],
    ["an endless number", `SELECT ${POINT}, 'infinity'::FLOAT AS v`],
    ["an integer past 2^53", `SELECT ${POINT}, 9007199254740993 AS v`],
    ["one such value in the last of many rows", "SELECT ST_Point(1, 2) AS geom, CASE WHEN i = 8999 THEN 1e-9 ELSE i END::DOUBLE AS v FROM range(9000) t(i) ORDER BY i"],
    ["a decimal", `SELECT ${POINT}, 1.50::DECIMAL(5, 2) AS v`],
    ["a document", `SELECT ${POINT}, '{"a": 1.0, "a": 2}'::JSON AS v`],
    ["a list", `SELECT ${POINT}, [1, 2] AS v`],
    ["a coordinate under 0.0001", "SELECT ST_Point(0.00001, 1) AS geom, 1 AS v"],
    ["a line with one", "SELECT ST_GeomFromText('LINESTRING (0.000001 0, 1 1)') AS geom, 1 AS v"],
    ["a point with a height", "SELECT ST_GeomFromText('POINT Z (1 2 3)') AS geom, 1 AS v"],
    ["an empty point", "SELECT ST_GeomFromText('POINT EMPTY') AS geom, 1 AS v"],
    ["an empty area", "SELECT ST_GeomFromText('POLYGON EMPTY') AS geom, 1 AS v"],
  ])("%s", async (_, sql) => {
    expect(await written(sql, ["v"])).toBeNull();
    // The connection answers on.
    expect((await conn.runAndReadAll("SELECT 1 AS one")).getRowObjects()).toEqual([{ one: 1 }]);
  });

  it("a column named as the label anchor", async () => { expect(await written(`SELECT ${POINT}, 1 AS "__anchor"`, ["__anchor"])).toBeNull(); });
});

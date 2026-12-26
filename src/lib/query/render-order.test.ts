import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { buildInlineAnswer, renderedRows } from "./render-features";
import { buildInlineText } from "./render-text";

/**
 * A layer whose SQL asks for an order is drawn in it, however many threads
 * read its rows: the last row lies on top. The file is as large as a map of
 * points gets before it becomes tiles, and read in several blocks at once.
 */
const COUNT = 67_510;
let dir: string, instance: DuckDBInstance, conn: DuckDBConnection;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  instance = await DuckDBInstance.create(":memory:", { threads: "4" });
  conn = await instance.connect();
  for (const name of ["spatial", "json"]) { await conn.run(`INSTALL ${name}`); await conn.run(`LOAD ${name}`); }
  await conn.run(`COPY (SELECT ST_Point((i * 7919) % 36000 / 100.0 - 180, (i * 104729) % 17000 / 100.0 - 85) AS geom, (hash(i) % 70000)::INTEGER AS depth, i AS n
    FROM range(${COUNT}) t(i)) TO '${dir}/quakes.parquet'`);
  await conn.run(`CREATE VIEW quakes AS SELECT * FROM '${dir}/quakes.parquet'`);
});
afterAll(async () => { conn.disconnectSync(); instance.closeSync(); await rm(dir, { recursive: true, force: true }); });

type Drawn = { features: { properties: { depth: number; n: number } }[]; count: number; more?: boolean };
const compose = (features: unknown[], count: number, more = false) => ({ geojson: { type: "FeatureCollection", features }, count, more });
const rowsOf = (sql: string) => ({ from: `(${sql}) AS q`, geometry: '"geom"', properties: ["depth", "n"] });
const built = async (sql: string, take?: number): Promise<Drawn> => {
  const { geojson, count, more } = await buildInlineAnswer(conn, rowsOf(sql), compose, 1e9, undefined, { take });
  return { features: geojson.features as Drawn["features"], count, more };
};
const written = async (sql: string): Promise<Drawn> => {
  const text = await buildInlineText(conn, rowsOf(sql), (features, count) => compose(features, count), 1e9);
  return { features: (JSON.parse(text!.json.toString()) as { geojson: { features: Drawn["features"] } }).geojson.features, count: text!.count };
};
const depths = ({ features }: Drawn) => features.map(f => f.properties.depth);
const numbered = async (sql: string) => (await renderedRows(conn, rowsOf(sql))).place !== null;

describe("a layer that asks for an order", () => {
  it.each([
    ["at the end of its SQL", "SELECT * FROM quakes ORDER BY depth"],
    ["under a filter put around it", "SELECT * FROM (SELECT * FROM quakes ORDER BY depth) WHERE n >= 0"],
  ])("is drawn in it by both roads: %s", async (_, sql) => {
    for (const road of [built, written]) {
      for (let turn = 0; turn < 3; turn++) {
        const drawn = await road(sql);
        expect(drawn.count).toBe(COUNT);
        expect(drawn.features).toHaveLength(COUNT);
        const found = depths(drawn);
        expect(found.filter((depth, i) => i > 0 && depth < found[i - 1])).toEqual([]);
      }
    }
  });

  it("gives its first features where only some are taken, and says whether there are more", async () => {
    const first = await built("SELECT * FROM quakes ORDER BY depth DESC, n", 500);
    const all = await built("SELECT * FROM quakes ORDER BY depth DESC, n");
    expect(first).toEqual({ features: all.features.slice(0, 500), count: 500, more: true });
    expect(await built("SELECT * FROM quakes WHERE n < 500 ORDER BY n", 500)).toMatchObject({ count: 500, more: false });
  });

  it("is told by the query's own ORDER BY alone, so every other layer is read as fast as before", async () => {
    for (const sql of ["SELECT * FROM quakes ORDER BY depth", "SELECT * FROM quakes order /* by depth */ by depth LIMIT 10",
      "WITH deep AS (SELECT * FROM quakes ORDER BY depth) SELECT * FROM deep", "SELECT * FROM quakes ORDER BY ALL"]) expect(await numbered(sql), sql).toBe(true);
    for (const sql of ["SELECT * FROM quakes", "SELECT *, 'order by' AS words FROM quakes", "SELECT * FROM quakes -- order by depth\n",
      "SELECT * REPLACE (rank() OVER (ORDER BY depth) AS depth) FROM quakes"]) expect(await numbered(sql), sql).toBe(false);
  });
});

import { afterAll, describe, expect, it } from "vitest";
import { connectQueryInstance, resetQueryInstance } from "@/lib/duckdb";
import { settledNames } from "./settled-names";

const asked = async (sql: string) => {
  const conn = await connectQueryInstance();
  try { return await settledNames(conn, sql); } finally { conn.disconnectSync(); }
};
const nested = (sql: string) => `'${sql.replace(/'/g, "''")}'`;
const MOVING = "CASE WHEN now() < TIMESTAMP '2100-01-01' THEN 'roads' ELSE 'parks' END";

describe("whether a statement names the same datasets each time", () => {
  afterAll(() => resetQueryInstance());

  it.each([
    ["names written out", "SELECT * FROM roads JOIN ada.parks USING (id)"],
    ["a clock among the values, not the names", "SELECT *, now() AS at FROM roads WHERE seen < current_date"],
    ["a computed name that never changes", "SELECT * FROM query_table('ro' || lower('ADS'))"],
    ["a list of names", "SELECT * FROM query_table(['roads', 'par' || 'ks'], true)"],
    ["SQL it carries", `SELECT * FROM query(${nested("SELECT * FROM query_table('roads')")})`],
    ["other table functions", "SELECT * FROM range(3), unnest([now()])"],
    ["a text that is no statement", "SELECT * FROM"],
  ])("yes: %s", async (_what, sql) => expect(await asked(sql)).toBe(true));

  it.each([
    ["the clock", `SELECT * FROM query_table(${MOVING})`],
    ["chance", "SELECT * FROM query_table(CASE WHEN random() < 0.5 THEN 'roads' ELSE 'parks' END)"],
    ["a setting", "SELECT * FROM query_table(current_setting('timezone'))"],
    ["the clock, in a subquery", `WITH a AS (SELECT * FROM query_table(${MOVING})) SELECT * FROM (SELECT * FROM a)`],
    ["the clock, in a list", `SELECT * FROM query_table(['roads', ${MOVING}], true)`],
    ["the clock, inside SQL it carries", `SELECT * FROM query(${nested(`SELECT * FROM query_table(${MOVING})`)})`],
    ["the clock, inside SQL it carries in parsed form", `SELECT * FROM json_execute_serialized_sql(json_serialize_sql(${nested(`SELECT * FROM query_table(${MOVING})`)}))`],
    ["a name that cannot be computed now", "SELECT * FROM query(error('not yet'))"],
  ])("no: %s", async (_what, sql) => expect(await asked(sql)).toBe(false));
});

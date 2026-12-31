import type { DuckDBConnection } from "@duckdb/node-api";
import { filledSql } from "./comma-numbers";
import { DATE, TIME } from "./own-dates";
import { allFit, dateSql, facts, matches, READINGS } from "./short-dates";
import { asTexts } from "./sql";

/**
 * Why a column that held dates is text in this file: its first value that is
 * no date like the others. Null where each of them is one, and nothing says
 * which number is the day; undefined where the column has no value at all.
 */
export async function firstNoDate(conn: DuckDBConnection, file: string, name: string): Promise<string | null | undefined> {
  const value = filledSql(name), from = asTexts(file, [name]);
  const first = async (which: string): Promise<string | undefined> => (await conn.runAndReadAll(`SELECT ${value} FROM ${from} WHERE ${value} IS NOT NULL AND ${which} LIMIT 1`)).getRows()[0]?.[0] as string | undefined;
  const any = await first("true");
  if (any === undefined) return undefined;
  const written = `(${matches(value, `${DATE}(?:${TIME})?`)} OR TRY_CAST(${value} AS TIMESTAMPTZ) IS NOT NULL)`;
  const word = await first(`NOT ${written}`);
  if (word !== undefined) return word;
  // The numbers and the half of the day can be any, what stands between them not.
  const shape = (of: string) => String.raw`regexp_replace(regexp_replace(${of}, '\d+', '9', 'g'), '[AP]M', 'M')`;
  const otherwise = await first(`${shape(value)} <> (SELECT ${shape(value)} FROM ${from} WHERE ${value} IS NOT NULL LIMIT 1)`);
  if (otherwise !== undefined) return otherwise;
  // All are written alike: one is a day that there is not, as 31.02.2025,
  // under the reading that fits the most of them.
  const between = /^\d+(.)/.exec(any)![1];
  const read = READINGS.map((reading) => dateSql(name, "TIMESTAMP", reading, [between]));
  const row = await facts(conn, read.flatMap((sql) => [allFit(name, sql), `count(${sql})`]), from);
  if (READINGS.some((_, i) => row[2 * i] === true)) return null;
  const most = READINGS.map((_, i) => Number(row[2 * i + 1])), best = most.indexOf(Math.max(...most));
  return await first(`${read[best]} IS NULL`) ?? null;
}

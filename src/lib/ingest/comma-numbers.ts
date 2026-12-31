import type { DuckDBConnection } from "@duckdb/node-api";
import { ident, lit } from "./sql";

/**
 * Which columns of texts hold numbers with a decimal comma, asked of the
 * whole column. `52,5` can be nothing else. `1,234` can: it is also how
 * others write 1234, so a column of such values alone stays text, unless it
 * holds degrees: there are no 13401 of them, so `13,401` is 13.401.
 */

export interface Column { name: string; type: string }
/** What a column of degrees holds. */
export type Axis = "longitude" | "latitude";
/** How far each goes, to both sides of zero. */
export const FURTHEST: Record<Axis, number> = { longitude: 180, latitude: 90 };

/** Whole, with points before each three digits or with none. A leading zero
 * belongs to a code, and more than fifteen digits to no number that is kept
 * exactly. */
const WHOLE = String.raw`(?:0|[1-9]\d{0,14}|[1-9]\d{0,2}(?:\.\d{3}){1,4})`;
export const NUMBER = String.raw`[+-]?(?:${WHOLE}|${WHOLE}?,\d+(?:[eE][+-]?\d{1,2})?)`;
/** A comma that can also stand before thousands. */
const THOUSANDS = String.raw`[+-]?[1-9]\d{0,2},\d{3}`;
/** The same, whatever number it makes. */
const GROUPED = String.raw`[+-]?\d{1,3},\d{3}`;

/** The rows that rule a column out before the whole of it is read. */
const FIRST_ROWS = 2_000;

export const isText = (column: Column) => column.type.startsWith("VARCHAR");
const matches = (value: string, pattern: string) => `regexp_full_match(${value}, ${lit(pattern)})`;
/** A cell without the spaces around it, and null where it has nothing else. */
export const filledSql = (name: string) => `nullif(trim(${ident(name)}), '')`;
/** The number a value is, its comma before the decimals. */
export const commaNumberSql = (name: string, cast: "CAST" | "TRY_CAST" = "CAST") => `${cast}(replace(replace(${filledSql(name)}, '.', ''), ',', '.') AS DOUBLE)`;
export const isCommaNumberSql = (value: string) => matches(value, NUMBER);

/** That every value is such a number, and that one of them settles it. */
function asNumbers(name: string) {
  const value = `trim(${ident(name)})`;
  return {
    every: `bool_and(${matches(value, NUMBER)})`,
    settled: `bool_or(contains(${value}, ',') AND NOT ${matches(value, THOUSANDS)})`,
  };
}

const withinSql = (axis: Axis) => (number: string) => `abs(${number}) <= ${FURTHEST[axis]}`;

/** That a value is a degree with a point, which the same column would make a
 * whole number of thousands. */
function hasPointDegrees(name: string, axis: Axis) {
  const value = filledSql(name);
  return `coalesce(bool_or(contains(${value}, '.') AND NOT contains(${value}, ',') AND ${withinSql(axis)(`TRY_CAST(${value} AS DOUBLE)`)}), false)`;
}

/** That every value is within the degrees there are, read so, and that one
 * is not when its comma stands before thousands. */
function asDegrees(name: string, axis: Axis) {
  const value = filledSql(name), within = withinSql(axis);
  return {
    every: `bool_and(${matches(value, NUMBER)} AND ${within(commaNumberSql(name, "TRY_CAST"))})`,
    settled: `bool_or(contains(${value}, ',') AND NOT (${matches(value, GROUPED)} AND ${within(`TRY_CAST(replace(${value}, ',', '') AS DOUBLE)`)}))`,
  };
}

/** Of these columns, the texts that hold nothing but numbers with a decimal
 * comma. `degrees` says which of them hold degrees. Of columns that are known
 * to be such numbers no value has to settle it. */
export async function commaNumbers(conn: DuckDBConnection, from: string, columns: readonly Column[], degrees: ReadonlyMap<string, Axis>, known = false): Promise<string[]> {
  const holding = async (names: string[], relation: string, whole: boolean) => {
    if (!names.length) return [];
    const facts = names.map((name) => {
      const axis = degrees.get(name), readings = [asNumbers(name), ...(axis ? [asDegrees(name, axis)] : [])];
      const holds = readings.map(({ every, settled }) => whole && !known ? `(${every} AND ${settled})` : every).join(" OR ");
      return whole && axis ? `(${holds}) AND NOT ${hasPointDegrees(name, axis)}` : holds;
    });
    const [row] = (await conn.runAndReadAll(`SELECT ${facts.join(", ")} FROM ${relation}`)).getRows();
    // Null where every value is empty, which among the first rows says
    // nothing yet, and of the whole column that it holds no number.
    return names.filter((_, i) => row[i] === true || ((!whole || known) && row[i] === null));
  };
  const texts = columns.filter(isText).map((column) => column.name);
  return holding(await holding(texts, `(SELECT * FROM ${from} LIMIT ${FIRST_ROWS})`, false), from, true);
}

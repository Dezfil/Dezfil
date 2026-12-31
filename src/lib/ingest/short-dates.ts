import type { DuckDBConnection } from "@duckdb/node-api";
import type { Column } from "./comma-numbers";
import { asTexts, ident, lit } from "./sql";

/**
 * Dates with points and a short year, as 31.12.25. Where points stand in a
 * date the day comes first, and the engine knows that only of a file in which
 * a number at the end is too large for a day. Of any other it makes the year
 * out of the first number, and beside a column with whole years the year 25
 * out of the last. So a column in which it found dates is looked at as the
 * texts in the file.
 */

const SHORT = String.raw`\d{1,2}\.\d{1,2}\.\d{2}(?:[ T].*)?`;
/** No day is larger than 31 and none is 0: the year stands in front. */
const YEAR_FIRST = String.raw`(?:00|3[2-9]|[4-9]\d)\.\d{1,2}\.\d{2}(?:[ T].*)?`;

const FORMATS = {
  DATE: [""],
  TIMESTAMP: [" %H:%M:%S", " %H:%M:%S.%f", " %H:%M", ""],
};
type Kind = keyof typeof FORMATS;
const isKind = (type: string): type is Kind => type in FORMATS;

/** The date a text is, its day first and its year short or whole, and null
 * where it is none. */
function dateSql(name: string, kind: Kind): string {
  const value = `trim(${ident(name)})`;
  const read = (year: string) => `try_strptime(${value}, [${FORMATS[kind].map((time) => lit(`%d.%m.${year}${time}`)).join(", ")}])`;
  return `CAST(CASE WHEN regexp_full_match(${value}, ${lit(SHORT)}) THEN ${read("%y")} ELSE ${read("%Y")} END AS ${kind})`;
}

/** What the columns with such dates are: the date in SQL, or null for a column
 * that stays text, as something else stands in it too. A column without any,
 * or with the year in front, is what the engine made of it. */
export async function shortDates(conn: DuckDBConnection, file: string, columns: readonly Column[]): Promise<Map<string, string | null>> {
  const found = columns.filter(({ type }) => isKind(type));
  if (!found.length) return new Map();
  const facts = found.flatMap(({ name, type }) => {
    const value = `nullif(trim(${ident(name)}), '')`;
    return [
      `coalesce(bool_or(regexp_full_match(${value}, ${lit(SHORT)})), false) AND NOT coalesce(bool_or(regexp_full_match(${value}, ${lit(YEAR_FIRST)})), false)`,
      `bool_and(${value} IS NULL OR ${dateSql(name, type as Kind)} IS NOT NULL)`,
    ];
  });
  const [row] = (await conn.runAndReadAll(`SELECT ${facts.join(", ")} FROM ${asTexts(file, found.map(({ name }) => name))}`)).getRows();
  return new Map(found.flatMap(({ name, type }, i): [string, string | null][] =>
    row[2 * i] === true ? [[name, row[2 * i + 1] === true ? dateSql(name, type as Kind) : null]] : []));
}

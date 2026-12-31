import type { DuckDBConnection } from "@duckdb/node-api";
import type { DateReading } from "@/lib/csv-columns";
import type { Column } from "./comma-numbers";
import { asTexts, ident, lit } from "./sql";

/**
 * Dates with a short year, as 31.12.25 or 31/12/25. Where nothing else fits,
 * the engine makes the year out of the first number, and beside a column with
 * whole years the year 25 out of the last. So a column in which it found dates
 * is looked at as the texts in the file.
 *
 * Between points the day comes first. Between slashes or dashes the column has
 * to say it, with all its values together: a second number above 12 is a day,
 * so the month comes first, and a first number above 31 is a year. With
 * slashes a first number above 12 is a day. With dashes it can be the year as
 * well, as in 25-12-31, and there only a last number above 31 says that the
 * day comes first. A column that says nothing stays text: a wrong date looks
 * like a right one.
 *
 * A dataset's own column keeps the reading it has, so no refresh makes texts
 * of its dates because one file says nothing.
 */

const TIME = String.raw`(?:[ T].*)?`;
const POINT = String.raw`\.`, SLASH = "/", DASH = "-";
const ANY = String.raw`\d{1,2}`, SHORT = String.raw`\d{2}`, LAST = String.raw`\d{2}(?:\d{2})?`;
/** Above 12, so no month. */
const DAY = String.raw`(?:1[3-9]|2\d|3[01])`;
/** No day is larger than 31 and none is 0. */
const SHORT_YEAR = String.raw`(?:00|3[2-9]|[4-9]\d)`, YEAR = String.raw`(?:00|3[2-9]|[4-9]\d|\d{4})`;
const three = (between: string, first: string, second: string, last: string) => [first, second, last].join(between) + TIME;

const FORMATS = {
  DATE: [""],
  TIMESTAMP: [" %H:%M:%S", " %H:%M:%S.%f", " %H:%M", "T%H:%M:%S", "T%H:%M:%S.%f", "T%H:%M", " %I:%M:%S %p", " %I:%M %p", ""],
};
type Kind = keyof typeof FORMATS;
const isKind = (type: string): type is Kind => type in FORMATS;

/** The rows that say of a file without a short year whether one is there. */
const FIRST_ROWS = 2_000;

/** What the engine calls the dates of a file: with points between their
 * numbers, but for those with the month in front, which it settles on only
 * where nothing else fits; or with a short year at one of their ends. */
const WITH_POINTS = /^%[dyY]\.%/, WITH_LINES = /^(?:%y[/-]%|%[dm][/-]%[dm][/-]%y)/;
/** Whole years at the end, and what stands in front of them. */
const WHOLE = /^%([dm])[/-]%[dm][/-]%Y/;

const matches = (value: string, pattern: string) => `regexp_full_match(${value}, ${lit(pattern)})`;
const some = (value: string, pattern: string) => `coalesce(bool_or(${matches(value, pattern)}), false)`;
const allFit = (name: string, sql: string) => `bool_and(nullif(trim(${ident(name)}), '') IS NULL OR ${sql} IS NOT NULL)`;

/** The date a text is, its year short or whole, and null where it is none.
 * `short` fits the texts with a short year, and `write` gives the format. */
function dateSql(name: string, kind: Kind, short: string, write: (year: string) => string[]): string {
  const value = `trim(${ident(name)})`;
  const read = (year: string) => `try_strptime(${value}, [${write(year).flatMap((date) => FORMATS[kind].map((time) => lit(date + time))).join(", ")}])`;
  return `CAST(CASE WHEN ${matches(value, short)} THEN ${read("%y")} ELSE ${read("%Y")} END AS ${kind})`;
}

const READINGS = ["year", "month", "day"] as const satisfies readonly DateReading[];
const WRITTEN: Record<DateReading, (between: string, year: string) => string> = {
  day: (between, year) => ["%d", "%m", year].join(between),
  month: (between, year) => ["%m", "%d", year].join(between),
  year: (between, year) => [year, "%m", "%d"].join(between),
};
const lineSql = (name: string, kind: Kind, reading: DateReading) =>
  dateSql(name, kind, three("[/-]", ANY, ANY, SHORT), (year) => [SLASH, DASH].map((between) => WRITTEN[reading](between, year)));

async function facts(conn: DuckDBConnection, columns: readonly string[], from: string): Promise<unknown[]> {
  return (await conn.runAndReadAll(`SELECT ${columns.join(", ")} FROM ${from}`)).getRows()[0];
}

/** Columns with points between the numbers. */
async function withPoints(conn: DuckDBConnection, file: string, columns: readonly Column[]): Promise<[string, string | null][]> {
  if (!columns.length) return [];
  const sql = columns.map(({ name, type }) => dateSql(name, type as Kind, three(POINT, ANY, ANY, SHORT), (year) => [`%d.%m.${year}`]));
  const row = await facts(conn, columns.flatMap(({ name }, i) => {
    const value = `trim(${ident(name)})`;
    return [`${some(value, three(POINT, ANY, ANY, SHORT))} AND NOT ${some(value, three(POINT, SHORT_YEAR, ANY, SHORT))}`, allFit(name, sql[i])];
  }), asTexts(file, columns.map(({ name }) => name)));
  return columns.flatMap(({ name }, i): [string, string | null][] => row[2 * i] === true ? [[name, row[2 * i + 1] === true ? sql[i] : null]] : []);
}

/** What a column says of itself, from what is there in it. */
function said([, yearFirst, dayFirst, monthFirst, slash, yearLast]: readonly unknown[]): DateReading | null {
  if (yearFirst) return "year";
  if (monthFirst && !dayFirst) return "month";
  return slash ? (dayFirst ? "day" : null) : yearLast ? "day" : null;
}

/** Columns with slashes or dashes, and how each is read. */
async function withLines(conn: DuckDBConnection, file: string, columns: readonly Column[], held: HeldDates | undefined): Promise<[string, DateReading | null][]> {
  if (!columns.length) return [];
  const line = "[/-]", each = columns.flatMap(({ name, type }) => {
    const value = `trim(${ident(name)})`, whole = String.raw`(?:\d{1,2}|\d{4})`;
    return [
      some(value, three(line, ANY, ANY, SHORT)),
      some(value, three(line, YEAR, ANY, LAST)), some(value, three(line, DAY, ANY, LAST)), some(value, three(line, whole, DAY, LAST)),
      some(value, three(SLASH, ANY, ANY, LAST)), some(value, three(line, ANY, ANY, YEAR)),
      ...READINGS.map((reading) => allFit(name, lineSql(name, type as Kind, reading))),
    ];
  });
  const row = await facts(conn, each, asTexts(file, columns.map(({ name }) => name))), size = each.length / columns.length;
  return columns.flatMap(({ name }, i): [string, DateReading | null][] => {
    const of = row.slice(i * size, (i + 1) * size), fits = (reading: DateReading) => of[size - READINGS.length + READINGS.indexOf(reading)] === true;
    if (of[0] !== true) return [];
    const kept = held?.readings[name], says = said(of);
    if (kept && fits(kept)) return [[name, kept]];
    if (says) return [[name, fits(says) ? says : null]];
    // A date from before readings were kept: it was read with the year first.
    return [[name, !kept && held?.dates.includes(name) && fits("year") ? "year" : null]];
  });
}

/** What a dataset holds of its dates. */
export interface HeldDates {
  /** The columns that are dates now. */
  dates: readonly string[];
  /** How a column was read, where that is remembered. */
  readings: Readonly<Record<string, DateReading>>;
}
export interface ShortDates {
  /** The date in SQL, or null for a column that stays text, as something else
   * stands in it too or nothing says which number is the day. */
  sql: Map<string, string | null>;
  /** What stands first in the columns that a later file can leave open. */
  readings: Record<string, DateReading>;
}

/** Those of the columns that have such a date in their first rows. */
async function inFirstRows(conn: DuckDBConnection, file: string, columns: readonly Column[]): Promise<Column[]> {
  if (!columns.length) return [];
  const names = columns.map(({ name }) => name);
  const row = await facts(conn, names.map((name) => some(`trim(${ident(name)})`, three("[/-]", ANY, ANY, SHORT))),
    `(SELECT ${names.map(ident).join(", ")} FROM ${asTexts(file, names)} LIMIT ${FIRST_ROWS})`);
  return columns.filter((_, i) => row[i] === true);
}

/** What the columns with such dates are. Any other column is what the engine
 * made of it. `formats` is what the engine calls the file's dates, by kind. */
export async function shortDates(conn: DuckDBConnection, file: string, columns: readonly Column[], formats: Readonly<Record<string, string>>, held?: HeldDates): Promise<ShortDates> {
  const called = (name: RegExp) => ({ type }: Column) => name.test(formats[type] ?? "");
  const found = columns.filter(({ type }) => isKind(type)), points = found.filter(called(WITH_POINTS)), others = found.filter((column) => !points.includes(column));
  // Any other name the engine gives to whole years too, which most dates have.
  const lines = [...others.filter(called(WITH_LINES)), ...await inFirstRows(conn, file, others.filter((column) => !called(WITH_LINES)(column)))];
  const read = await withLines(conn, file, lines, held), kinds = new Map(lines.map(({ name, type }) => [name, type as Kind]));
  const readings = new Map(others.flatMap(({ name, type }): [string, DateReading][] => {
    const first = WHOLE.exec(formats[type] ?? "")?.[1];
    return first ? [[name, first === "d" ? "day" : "month"]] : [];
  }));
  for (const [name, reading] of read) if (reading) readings.set(name, reading); else readings.delete(name);
  return {
    sql: new Map([...await withPoints(conn, file, points), ...read.map(([name, reading]): [string, string | null] => [name, reading && lineSql(name, kinds.get(name)!, reading)])]),
    readings: Object.fromEntries(readings),
  };
}

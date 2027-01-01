import type { DuckDBConnection } from "@duckdb/node-api";
import { FIRST_OF_LAST_CENTURY } from "@/lib/calendar-day";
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
 * day comes first. Spaces are like dashes. A column that says nothing stays
 * text: a wrong date looks like a right one.
 *
 * A dataset's own column keeps the reading it has, so no refresh makes texts
 * of its dates because one file says nothing.
 */

const TIME = String.raw`(?:[ T].*)?`;
export const POINT = String.raw`\.`;
const SLASH = "/", LINES = "[/ -]";
export const ANY = String.raw`\d{1,2}`, SHORT = String.raw`\d{2}`;
const LAST = String.raw`\d{2}(?:\d{2})?`;
/** Above 12, so no month. */
const DAY = String.raw`(?:1[3-9]|2\d|3[01])`;
/** No day is larger than 31 and none is 0. */
export const SHORT_YEAR = String.raw`(?:00|3[2-9]|[4-9]\d)`;
const YEAR = String.raw`(?:00|3[2-9]|[4-9]\d|\d{4})`;
export const three = (between: string, first: string, second: string, last: string) => [first, second, last].join(between) + TIME;

const FORMATS = {
  DATE: [""],
  TIMESTAMP: [" %H:%M:%S", " %H:%M:%S.%f", " %H:%M", "T%H:%M:%S", "T%H:%M:%S.%f", "T%H:%M", " %I:%M:%S %p", " %I:%M %p", ""],
};
export type Kind = keyof typeof FORMATS;
const isKind = (type: string): type is Kind => type in FORMATS;

/** The rows that say of a file without a short year whether one is there. */
export const FIRST_ROWS = 2_000;

/** What the engine calls the dates of a file: with points between their
 * numbers, or with a short year at one of their ends. */
const WITH_POINTS = /^%[dmyY]\.%/, WITH_LINES = /^(?:%y[/ -]%|%[dm][/ -]%[dm][/ -]%y)/;
/** Whole years at the end, and what stands in front of them. */
const WHOLE = /^%([dm])[/ -]%[dm][/ -]%Y/;
/** What stands first in the dates that the engine reads between lines. It
 * gives no format where that is the one it reads by itself, the year first. */
function firstOf(format: string | undefined): DateReading | null {
  const first = WHOLE.exec(format ?? "")?.[1];
  if (first) return first === "d" ? "day" : "month";
  return format !== undefined && /^(?:|null|%Y[/ -].*)$/.test(format) ? "year" : null;
}

export const matches = (value: string, pattern: string) => `regexp_full_match(${value}, ${lit(pattern)})`;
export const some = (value: string, pattern: string) => `coalesce(bool_or(${matches(value, pattern)}), false)`;
export const allFit = (name: string, sql: string) => `bool_and(nullif(trim(${ident(name)}), '') IS NULL OR ${sql} IS NOT NULL)`;

export const READINGS = ["year", "month", "day"] as const satisfies readonly DateReading[];
export const WRITTEN: Record<DateReading, (between: string, year: string) => string> = {
  day: (between, year) => ["%d", "%m", year].join(between),
  month: (between, year) => ["%m", "%d", year].join(between),
  year: (between, year) => [year, "%m", "%d"].join(between),
};
/** The dates with such a year under a reading: a short one, or a whole one of
 * four numbers. Those behind a year in front can be single ones. */
const yearBy = (reading: DateReading, between: string, year: string) => (reading === "year" ? three(between, year, ANY, ANY) : three(between, ANY, ANY, year));
export const shortBy = (reading: DateReading, between: string) => yearBy(reading, between, SHORT);
export const wholeBy = (reading: DateReading, between: string) => yearBy(reading, between, String.raw`\d{4}`);

/** A date the engine read out of a short year, in the century that the year
 * has here: for the engine the years up to 68 are to come. */
export const inItsCentury = (date: string) => `CASE WHEN year(${date}) BETWEEN ${2000 + FIRST_OF_LAST_CENTURY} AND 2068 THEN ${date} - INTERVAL 100 YEAR ELSE ${date} END`;

/** The date a text is under a reading, its year short or whole, and null where
 * it is none. `between` are the signs that can stand between its numbers, and
 * `times` what can stand behind it. */
export function dateSql(name: string, kind: Kind, reading: DateReading, between: readonly string[], times: readonly string[] = FORMATS[kind]): string {
  const value = `trim(${ident(name)})`, sign = `[${between.join("")}]`;
  const read = (year: string) => `try_strptime(${value}, [${between.flatMap((one) => times.map((time) => lit(WRITTEN[reading](one, year) + time))).join(", ")}])`;
  return `CAST(CASE WHEN ${matches(value, shortBy(reading, sign))} THEN ${inItsCentury(read("%y"))} WHEN ${matches(value, wholeBy(reading, sign))} THEN ${read("%Y")} END AS ${kind})`;
}
const BETWEEN = ["/", " ", "-"];
const lineSql = (name: string, kind: Kind, reading: DateReading) => dateSql(name, kind, reading, BETWEEN);

export async function facts(conn: DuckDBConnection, columns: readonly string[], from: string): Promise<unknown[]> {
  return (await conn.runAndReadAll(`SELECT ${columns.join(", ")} FROM ${from}`)).getRows()[0];
}

/** Columns with points between the numbers: the day comes first, but where a
 * first number can only be a year, or no day fits and the month does. */
async function withPoints(conn: DuckDBConnection, file: string, columns: readonly Column[]): Promise<[string, string | null][]> {
  if (!columns.length) return [];
  const sql = (["day", "month", "year"] as const)
    .map((reading) => columns.map(({ name, type }) => dateSql(name, type as Kind, reading, ["."])));
  const row = await facts(conn, columns.flatMap(({ name }, i) => {
    const value = `trim(${ident(name)})`;
    return [some(value, three(POINT, ANY, ANY, SHORT)), some(value, three(POINT, SHORT_YEAR, ANY, SHORT)), ...sql.map((each) => allFit(name, each[i]))];
  }), asTexts(file, columns.map(({ name }) => name)));
  return columns.flatMap(({ name }, i): [string, string | null][] => {
    const [short, yearFirst, day, month, year] = row.slice(5 * i, 5 * i + 5);
    const way = yearFirst === true ? (year === true ? 2 : -1) : [day, month].indexOf(true);
    return short === true ? [[name, sql[way]?.[i] ?? null]] : [];
  });
}

/** What is there in a column that says which number stands first, for
 * `saysFirst`. */
export function saidBy(value: string, between: string): string[] {
  const whole = String.raw`(?:\d{1,2}|\d{4})`;
  return [
    some(value, three(between, YEAR, ANY, LAST)), some(value, three(between, DAY, ANY, LAST)), some(value, three(between, whole, DAY, LAST)),
    some(value, three(SLASH, ANY, ANY, LAST)), some(value, three(between, ANY, ANY, YEAR)),
  ];
}
/** What a column with a short year between lines says of itself. */
export function saysFirst([yearFirst, dayFirst, monthFirst, slash, yearLast]: readonly unknown[]): DateReading | null {
  if (yearFirst) return "year";
  if (monthFirst && !dayFirst) return "month";
  return slash ? (dayFirst ? "day" : null) : yearLast ? "day" : null;
}

/** Columns with slashes or dashes, and how each is read. */
async function withLines(conn: DuckDBConnection, file: string, columns: readonly Column[], held: HeldDates | undefined): Promise<[string, DateReading | null][]> {
  if (!columns.length) return [];
  const each = columns.flatMap(({ name, type }) => {
    const value = `trim(${ident(name)})`;
    return [
      some(value, three(LINES, ANY, ANY, SHORT)), ...saidBy(value, LINES),
      ...READINGS.map((reading) => allFit(name, lineSql(name, type as Kind, reading))),
    ];
  });
  const row = await facts(conn, each, asTexts(file, columns.map(({ name }) => name))), size = each.length / columns.length;
  return columns.flatMap(({ name }, i): [string, DateReading | null][] => {
    const of = row.slice(i * size, (i + 1) * size), fits = (reading: DateReading) => of[size - READINGS.length + READINGS.indexOf(reading)] === true;
    if (of[0] !== true) return [];
    const kept = held?.readings[name], says = saysFirst(of.slice(1));
    if (kept && fits(kept)) return [[name, kept]];
    if (says) return [[name, fits(says) ? says : null]];
    // A date from before readings were kept: it was read with the year first.
    return [[name, !held?.recorded && held?.dates.includes(name) && fits("year") ? "year" : null]];
  });
}

/** What a dataset holds of its dates. */
export interface HeldDates {
  /** The columns that are dates now. */
  dates: readonly string[];
  /** How a column was read, where that is remembered. */
  readings: Readonly<Record<string, DateReading>>;
  /** Whether that is remembered at all: not in a dataset from before. */
  recorded: boolean;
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
  const row = await facts(conn, names.map((name) => some(`trim(${ident(name)})`, three(LINES, ANY, ANY, SHORT))),
    `(SELECT ${names.map(ident).join(", ")} FROM ${asTexts(file, names)} LIMIT ${FIRST_ROWS})`);
  return columns.filter((_, i) => row[i] === true);
}

/** Dates with the whole year behind lines that can be read in both ways, in
 * columns that a dataset reads in the other one than the engine now: a file of
 * which no number says it, or whose other columns are written differently. */
async function keptWhole(conn: DuckDBConnection, file: string, columns: readonly Column[], formats: Readonly<Record<string, string>>, held: HeldDates | undefined): Promise<[string, DateReading][]> {
  const turned = columns.flatMap(({ name, type }) => {
    const first = WHOLE.exec(formats[type] ?? "")?.[1], kept = held?.readings[name];
    return first && (kept === "day" || kept === "month") && kept[0] !== first ? [{ name, kind: type as Kind, kept }] : [];
  });
  if (!turned.length) return [];
  const row = await facts(conn, turned.map(({ name, kind, kept }) => allFit(name, lineSql(name, kind, kept))), asTexts(file, turned.map(({ name }) => name)));
  return turned.flatMap(({ name, kept }, i): [string, DateReading][] => (row[i] === true ? [[name, kept]] : []));
}

/** What the columns with such dates are. Any other column is what the engine
 * made of it. `formats` is what the engine calls the file's dates, by kind. */
export async function shortDates(conn: DuckDBConnection, file: string, columns: readonly Column[], formats: Readonly<Record<string, string>>, held?: HeldDates): Promise<ShortDates> {
  const called = (name: RegExp) => ({ type }: Column) => name.test(formats[type] ?? "");
  const found = columns.filter(({ type }) => isKind(type)), points = found.filter(called(WITH_POINTS)), others = found.filter((column) => !points.includes(column));
  // Any other name the engine gives to whole years too, which most dates have.
  const lines = [...others.filter(called(WITH_LINES)), ...await inFirstRows(conn, file, others.filter((column) => !called(WITH_LINES)(column)))];
  const short = await withLines(conn, file, lines, held);
  const whole = await keptWhole(conn, file, others.filter(({ name }) => !short.some(([one]) => one === name)), formats, held);
  const read = [...short, ...whole], kinds = new Map(others.map(({ name, type }) => [name, type as Kind]));
  const readings = new Map(others.flatMap(({ name, type }): [string, DateReading][] => {
    const first = firstOf(formats[type]);
    return first ? [[name, first]] : [];
  }));
  for (const [name, reading] of read) if (reading) readings.set(name, reading); else readings.delete(name);
  return {
    sql: new Map([...await withPoints(conn, file, points), ...read.map(([name, reading]): [string, string | null] => [name, reading && lineSql(name, kinds.get(name)!, reading)])]),
    readings: Object.fromEntries(readings),
  };
}

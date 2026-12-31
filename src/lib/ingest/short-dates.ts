import type { DuckDBConnection } from "@duckdb/node-api";
import type { Column } from "./comma-numbers";
import { asTexts, ident, lit } from "./sql";

/**
 * Dates with a short year, as 31.12.25 or 31/12/25. The engine settles on
 * them only in a file in which a number at the end is too large for a day. Of
 * any other it makes the year out of the first number, and beside a column
 * with whole years the year 25 out of the last. So a column in which it found
 * dates is looked at as the texts in the file.
 *
 * Between points the day comes first. Between slashes or dashes it can be the
 * month as well: a number above 12 is the day and says so for its column, and
 * where there is none the column stays text.
 */

const TIME = String.raw`(?:[ T].*)?`;
const POINT = String.raw`\.`, LINE = "[/-]";
/** Above 12, so no month. */
const DAY = String.raw`(?:1[3-9]|2\d|3[01])`;
/** No day is larger than 31 and none is 0. */
const YEAR = String.raw`(?:00|3[2-9]|[4-9]\d)`;
const short = (between: string, first = String.raw`\d{1,2}`) => [first, String.raw`\d{1,2}`, String.raw`\d{2}`].join(between) + TIME;
const anyYear = (first: string, second: string) => [first, second, String.raw`\d{2}(?:\d{2})?`].join(LINE) + TIME;

const FORMATS = {
  DATE: [""],
  TIMESTAMP: [" %H:%M:%S", " %H:%M:%S.%f", " %H:%M", " %I:%M:%S %p", " %I:%M %p", ""],
};
type Kind = keyof typeof FORMATS;
const isKind = (type: string): type is Kind => type in FORMATS;

/** The rows that say of a file without a short year whether one is there. */
const FIRST_ROWS = 2_000;

/** What the engine calls the dates of a file: with points between their
 * numbers, or with a short year at one of their ends. Those with a point and
 * the month in front it settles on only where nothing else fits. */
const WITH_POINTS = /^%[dyY]\.%/, WITH_LINES = /^(?:%y[/-]%|%[dm][/-]%[dm][/-]%y)/;

const matches = (value: string, pattern: string) => `regexp_full_match(${value}, ${lit(pattern)})`;
const some = (condition: string) => `coalesce(bool_or(${condition}), false)`;

/** The date a text is, its year at the end, short or whole, and null where it
 * is none. */
function dateSql(name: string, kind: Kind, between: string, dates: readonly string[]): string {
  const value = `trim(${ident(name)})`;
  const read = (year: string) => `try_strptime(${value}, [${dates.flatMap((date) => FORMATS[kind].map((time) => lit(`${date}${year}${time}`))).join(", ")}])`;
  return `CAST(CASE WHEN ${matches(value, short(between))} THEN ${read("%y")} ELSE ${read("%Y")} END AS ${kind})`;
}

/** The ways to read a column, by what says that it is read so. */
interface Way { when: (value: string) => string; date: (name: string, kind: Kind) => string }
const POINTS: readonly Way[] = [{ when: () => "true", date: (name, kind) => dateSql(name, kind, POINT, ["%d.%m."]) }];
const LINES: readonly Way[] = [
  { when: (value) => some(matches(value, anyYear(DAY, String.raw`\d{1,2}`))), date: (name, kind) => dateSql(name, kind, LINE, ["%d/%m/", "%d-%m-"]) },
  { when: (value) => some(matches(value, anyYear(String.raw`\d{1,2}`, DAY))), date: (name, kind) => dateSql(name, kind, LINE, ["%m/%d/", "%m-%d-"]) },
];

/** What the columns with dates written so are. */
async function readBy(conn: DuckDBConnection, file: string, columns: readonly Column[], between: string, ways: readonly Way[]): Promise<[string, string | null][]> {
  if (!columns.length) return [];
  const facts = columns.flatMap(({ name, type }) => {
    const value = `nullif(trim(${ident(name)}), '')`;
    return [
      `${some(matches(value, short(between)))} AND NOT ${some(matches(value, short(between, YEAR)))}`,
      ...ways.flatMap(({ when, date }) => [when(value), `bool_and(${value} IS NULL OR ${date(name, type as Kind)} IS NOT NULL)`]),
    ];
  });
  const [row] = (await conn.runAndReadAll(`SELECT ${facts.join(", ")} FROM ${asTexts(file, columns.map(({ name }) => name))}`)).getRows();
  return columns.flatMap(({ name, type }, i): [string, string | null][] => {
    const [found, ...said] = row.slice(i * (1 + 2 * ways.length), (i + 1) * (1 + 2 * ways.length));
    if (found !== true) return [];
    // The first way that something speaks for, where all of the column fits.
    const at = ways.findIndex((_, way) => said[2 * way] === true);
    return [[name, at !== -1 && said[2 * at + 1] === true ? ways[at].date(name, type as Kind) : null]];
  });
}

/** What the columns with such dates are: the date in SQL, or null for a column
 * that stays text, as something else stands in it too or nothing says which
 * number is the day. A column without any, or with the year in front, is what
 * the engine made of it. `formats` is what the engine calls the file's dates. */
export async function shortDates(conn: DuckDBConnection, file: string, columns: readonly Column[], formats: readonly string[]): Promise<Map<string, string | null>> {
  const found = columns.filter(({ type }) => isKind(type));
  if (!found.length) return new Map();
  if (formats.some((format) => WITH_POINTS.test(format))) return new Map(await readBy(conn, file, found, POINT, POINTS));
  // Any other name the engine gives to whole years too, which most dates have.
  let written = found;
  if (!formats.some((format) => WITH_LINES.test(format))) {
    const names = found.map(({ name }) => name);
    const [row] = (await conn.runAndReadAll(`SELECT ${names.map((name) => some(matches(`trim(${ident(name)})`, short(LINE)))).join(", ")}
      FROM (SELECT ${names.map(ident).join(", ")} FROM ${asTexts(file, names)} LIMIT ${FIRST_ROWS})`)).getRows();
    written = found.filter((_, i) => row[i] === true);
  }
  return new Map(await readBy(conn, file, written, LINE, LINES));
}

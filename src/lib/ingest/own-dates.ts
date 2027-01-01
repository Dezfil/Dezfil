import type { DuckDBConnection } from "@duckdb/node-api";
import type { DateReading } from "@/lib/csv-columns";
import { filledSql, isText, type Column } from "./comma-numbers";
import type { HeldColumns } from "./csv-record";
import { allFit, ANY, dateSql, facts, FIRST_ROWS, inItsCentury, matches, POINT, READINGS, saidBy, saysFirst, SHORT, shortBy, SHORT_YEAR, some, three, wholeBy, WRITTEN, type Kind } from "./short-dates";
import { asTexts, ident, lit } from "./sql";

/**
 * The engine settles on one way of writing dates for a whole file, the one of
 * the first column that begins with any, also where that column is text after
 * all. A column written in another way stays text beside it, and dates with
 * the year in front come as times at midnight. So the columns that the engine
 * did not read by its one way are read here, each by its own values: what it
 * is in a file of its own, it is beside any other.
 *
 * The first rows tell how a column is written, and one look over the whole
 * file whether all of it is. Only where they do not tell, or a later row is
 * written otherwise, is everything about every value asked.
 */
export interface OwnDates {
  /** The date in SQL, or null for a column that is text after all. */
  sql: Map<string, string | null>;
  kinds: Map<string, Kind>;
  /** What stands first in the columns that a later file can leave open. */
  readings: Record<string, DateReading>;
}

const ZONED = "TIMESTAMP WITH TIME ZONE";
const YEAR = String.raw`(?:\d{4}|\d{2})`;
/** With a year of four numbers or of two at one end: `1.2.3` is a version. */
export const DATE = String.raw`(?:${YEAR}[./ -]\d{1,2}[./ -]\d{1,2}|\d{1,2}[./ -]\d{1,2}[./ -]${YEAR})`;
/** The times that can stand after a date, none with a zone. */
export const TIME = String.raw`[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?: [AP]M)?`;
const CLOCK = String.raw`.* \d{1,2}:\d{2}(?::\d{2})?`, PARTS = String.raw`.* \d{1,2}:\d{2}:\d{2}(?:\.\d+)?`, NOON = `${CLOCK} [AP]M`, NOON_SECONDS = String.raw`.* \d{1,2}:\d{2}:\d{2} [AP]M`;

/** A column that can be dates by its first rows, and how they are written. */
interface Candidate {
  name: string;
  /** What stands between the numbers. */
  between: string;
  /** The formats of its times; none for days alone. */
  times: readonly string[] | null;
  /** The engine reads its values by itself, the year in front. */
  plain: boolean;
  /** The number that can stand first with such times. */
  first: readonly DateReading[];
  /** With a noon the month comes first, where no number is a day there: what
   * the engine has for a time with seconds. Without them it knows none, and
   * the numbers have to say it ("told"). */
  noon?: "month" | "told";
  /** How many rows tell so. */
  rows: number;
}

const every = (sql: string) => `bool_and(${sql})`;

/** Which columns the engine may have read otherwise than in a file of their
 * own: texts, times that can be days, and times with a zone that can have
 * none. A dataset's texts stay texts, and its times are no days. */
const doubtful = (columns: readonly Column[], held: HeldColumns | undefined): Column[] => columns.filter(({ name, type }) =>
  isText({ name, type }) ? !held?.texts.includes(name) : (type === "TIMESTAMP" || type === ZONED) && held?.types[name] !== type);

/** The rows by which the engine says what a column is: for one that is empty
 * in the first of them. */
const ENGINE_ROWS = 20_480;

/** Those that hold nothing but dates in their first rows. */
async function candidates(conn: DuckDBConnection, file: string, names: readonly string[], rows = FIRST_ROWS): Promise<Candidate[]> {
  if (!names.length) return [];
  const firstRows = (names: readonly string[]) => `(SELECT ${names.map(ident).join(", ")} FROM ${asTexts(file, names)} LIMIT ${rows})`;
  const dates = await facts(conn, names.map((name) => every(matches(filledSql(name), `${DATE}(?:${TIME})?`))), firstRows(names));
  const found = names.filter((_, i) => dates[i] === true), empty = names.filter((_, i) => dates[i] === null);
  const later = rows < ENGINE_ROWS ? await candidates(conn, file, empty, ENGINE_ROWS) : [];
  if (!found.length) return later;
  const each = found.map((name) => {
    const value = filledSql(name), between = `regexp_extract(${value}, '^[0-9]+(.)', 1)`;
    return [`min(${between})`, `max(${between})`, `bool_or(contains(${value}, ':'))`, every(`TRY_CAST(${value} AS TIMESTAMP) IS NOT NULL`),
      every(matches(value, CLOCK)), every(matches(value, PARTS)), every(matches(value, NOON)), every(matches(value, NOON_SECONDS))];
  });
  const row = await facts(conn, each.flat(), firstRows(found));
  return [...later, ...found.flatMap((name, i): Candidate[] => {
    const [between, other, timed, plain, clock, parts, noon, noonSeconds] = row.slice(i * each[i].length, (i + 1) * each[i].length);
    if (between !== other) return [];
    const of = { name, between: String(between), plain: plain === true && between !== ".", rows };
    if (timed !== true) return [{ ...of, times: null, first: READINGS }];
    if (of.plain) return [{ ...of, times: [" %H:%M:%S", " %H:%M", "T%H:%M:%S", "T%H:%M", " %H:%M:%S.%f", "T%H:%M:%S.%f", ""], first: READINGS }];
    if (noon === true) return [{ ...of, times: [" %I:%M:%S %p", " %I:%M %p"], first: ["month", "day"], noon: noonSeconds === true ? "month" : "told" }];
    if (clock === true) return [{ ...of, times: [" %H:%M:%S", " %H:%M"], first: READINGS }];
    return parts === true && between === "." ? [{ ...of, times: [" %H:%M:%S", " %H:%M:%S.%f"], first: ["year"] }] : [];
  })];
}

const escaped = (between: string) => (between === "." ? POINT : between);
const readSql = ({ name, between, times }: Candidate, reading: DateReading) =>
  dateSql(name, times ? "TIMESTAMP" : "DATE", reading, [between], times ?? [""]);

/** What the values of a column say, all of them or the first. */
interface Said {
  short: boolean; shortYearFirst: boolean; wholeYearFirst: boolean; monthFirst: boolean; dayFirst: boolean;
  /** What a column with a short year between lines says of itself. */
  says: DateReading | null;
  fits: (reading: DateReading) => boolean;
}
async function said(conn: DuckDBConnection, found: readonly Candidate[], from: string): Promise<Said[]> {
  if (!found.length) return [];
  const each = found.map((one) => {
    const value = filledSql(one.name), s = escaped(one.between);
    return [some(value, three(s, ANY, ANY, SHORT)), some(value, three(s, SHORT_YEAR, ANY, SHORT)), some(value, three(s, String.raw`\d{4}`, ANY, ANY)),
      ...saidBy(value, s), ...READINGS.map((reading) => (one.first.includes(reading) ? allFit(one.name, readSql(one, reading)) : "false"))];
  });
  const row = await facts(conn, each.flat(), from), size = each[0].length;
  return found.map((_, i) => {
    const of = row.slice(i * size, (i + 1) * size), by = of.slice(3, -READINGS.length), fit = of.slice(-READINGS.length);
    return { short: of[0] === true, shortYearFirst: of[1] === true, wholeYearFirst: of[2] === true, says: saysFirst(by), dayFirst: by[1] === true, monthFirst: by[2] === true,
      fits: (reading) => fit[READINGS.indexOf(reading)] === true };
  });
}

/** How a column is read; null where its values say nothing or do not fit. */
function readingOf({ between, first, noon }: Candidate, { short, shortYearFirst, wholeYearFirst, says, monthFirst, dayFirst, fits }: Said, kept: DateReading | undefined): DateReading | null {
  const can = (reading: DateReading | null | undefined) => !!reading && first.includes(reading) && fits(reading);
  if (short && between !== ".") return can(kept) ? kept! : can(says) ? says : null;
  if (short ? shortYearFirst : wholeYearFirst) return can("year") ? "year" : null;
  if (!short && can(kept)) return kept!;
  if (noon && !dayFirst) return (monthFirst || noon === "month") && can("month") ? "month" : null;
  // Between points the day comes first, and where every number can be a month
  // it does so for a whole year as well.
  const order: DateReading[] = !short && monthFirst && !dayFirst ? ["month"] : ["day", "month"];
  return order.find(can) ?? null;
}

interface Read { reading: DateReading; sql: string }

/** The readings that the first rows give and every other row fits, written
 * as they are: a row that says otherwise is no date under such a reading. */
async function likeTheirFirst(conn: DuckDBConnection, file: string, found: readonly Candidate[], held: HeldColumns | undefined): Promise<Map<string, Read>> {
  const looked: { name: string; read: Read; fit: string }[] = [];
  for (const rows of new Set(found.map((one) => one.rows))) {
    const those = found.filter((one) => one.rows === rows), names = those.map(({ name }) => name);
    const first = await said(conn, those, `(SELECT ${names.map(ident).join(", ")} FROM ${asTexts(file, names)} LIMIT ${rows})`);
    those.forEach((one, i) => {
      const { short } = first[i], reading = readingOf(one, first[i], held?.readings[one.name]);
      if (reading === null) return;
      const value = filledSql(one.name), year = short ? "%y" : "%Y";
      const parsed = `try_strptime(${value}, [${(one.times ?? [""]).map((time) => lit(WRITTEN[reading](one.between, year) + time)).join(", ")}])`;
      const alike = (short ? shortBy : wholeBy)(reading, escaped(one.between));
      looked.push({ name: one.name, read: { reading, sql: `CAST(${short ? inItsCentury(parsed) : parsed} AS ${one.times ? "TIMESTAMP" : "DATE"})` }, fit: every(`${value} IS NULL OR (${matches(value, alike)} AND ${parsed} IS NOT NULL)`) });
    });
  }
  if (!looked.length) return new Map();
  const fit = await facts(conn, looked.map((one) => one.fit), asTexts(file, looked.map(({ name }) => name)));
  return new Map(looked.flatMap(({ name, read }, i): [string, Read][] => (fit[i] === true ? [[name, read]] : [])));
}

export async function ownDates(conn: DuckDBConnection, file: string, columns: readonly Column[], held?: HeldColumns): Promise<OwnDates> {
  const asked = doubtful(columns, held), type = (name: string) => asked.find((column) => column.name === name)!.type;
  // Times that the engine took for times are that.
  const found = (await candidates(conn, file, asked.map(({ name }) => name))).filter(({ name, times }) => !times || type(name) !== "TIMESTAMP");
  const own: OwnDates = { sql: new Map(), kinds: new Map(), readings: {} };
  const alike = await likeTheirFirst(conn, file, found, held), others = found.filter(({ name }) => !alike.has(name));
  const all = await said(conn, others, asTexts(file, others.map(({ name }) => name)));
  others.forEach((one, i) => {
    const reading = readingOf(one, all[i], held?.readings[one.name]);
    if (reading) alike.set(one.name, { reading, sql: readSql(one, reading) });
  });
  for (const { name, between, times } of found) {
    const read = alike.get(name);
    if (!read) {
      // A date in its first rows, which the engine alone took for one.
      if (!type(name).startsWith("VARCHAR")) own.sql.set(name, null);
      continue;
    }
    own.sql.set(name, read.sql);
    own.kinds.set(name, times ? "TIMESTAMP" : "DATE");
    if (between !== ".") own.readings[name] = read.reading;
  }
  return own;
}

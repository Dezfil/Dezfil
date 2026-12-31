import { open } from "node:fs/promises";
import type { DuckDBConnection } from "@duckdb/node-api";
import { rethrowStorageFailure } from "@/lib/system/storage-errors";
import { isTrustedOperationRefusal } from "@/lib/trusted-operation";
import { namedDegrees } from "@/lib/coordinate-names";
import { commaNumberSql, commaNumbers, isCommaNumberSql, isText, type Column } from "./comma-numbers";
import { csvRecord, type AsText, type DateReading } from "@/lib/csv-columns";
import { columnsAsText, heldBy, type HeldColumns } from "./csv-record";
import { ownDates } from "./own-dates";
import { shortDates } from "./short-dates";
import { asTexts, ident, lit } from "./sql";

/**
 * How a CSV is read, by everything that reads one: the first import, a
 * refresh, and a refresh under a geometry chosen by hand. The engine finds
 * the separator, the header and each column's kind, and knows numbers with a
 * decimal point alone. Files from places that write a decimal comma separate
 * their columns by something else, a semicolon or a tab, and there the
 * columns the engine leaves as text are looked at for such numbers. Dates
 * with a short year are read once more too, and so are dates written in
 * another way than those of another column.
 *
 * All of this is a guess about a file the engine reads already. Where the
 * guess fails, the file is what the engine made of it.
 */

interface FileReading {
  /** The path and the options that the engine reads it with, in SQL. */
  file: string;
  /** A relation to select from. */
  from: string;
  columns: Column[];
  separator: string;
  /** The lines at the start that the reader passes over, for not fitting the
   * rest, or for naming the separator. */
  leftOut: number;
  /** Whether the reader took quotes for what they are: a text between them
   * can go on over several lines. It passes over them in a file where one is
   * not closed. */
  quoted: boolean;
  /** What the engine calls the dates and the times it found, by their kind. */
  dateFormats: Record<string, string>;
}
export interface CsvReading extends FileReading {
  /** The columns read as numbers with a decimal comma. */
  commas: string[];
  /** Those of them that no value settles. */
  unsettled: string[];
  /** What stands first in the columns of dates that a later file can leave
   * open. */
  readings: Record<string, DateReading>;
  /** Columns of a dataset's numbers that are text in this file. */
  asText: AsText[];
}

const OTHER_SEPARATORS = [";", "\t", "|"];
/** Enough of a file to hold its first lines. */
const FIRST_BYTES = 64 * 1024;

async function describe(conn: DuckDBConnection, from: string): Promise<Column[]> {
  return (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects()
    .map((column) => ({ name: String(column.column_name), type: String(column.column_type) }));
}

/** The columns that are numbers with a decimal comma, by their values and
 * their names, but for those that a dataset has as texts. In a column of a
 * dataset's own such numbers a point stands before thousands, also where the
 * engine takes it for the decimal point, and no value has to settle the
 * comma. A column of which only the decimals are known is read so too, and
 * told apart where no value settles it. */
async function numbersIn(conn: DuckDBConnection, file: string, columns: readonly Column[], held?: HeldColumns): Promise<Pick<CsvReading, "commas" | "unsettled">> {
  const degrees = namedDegrees(columns.map(({ name }) => name));
  const texts = columns.filter((column) => isText(column) && !held?.texts.includes(column.name));
  const known = columns.filter(({ name, type }) => held?.commas.includes(name) && type === "DOUBLE").map(({ name }) => ({ name, type: "VARCHAR" }));
  const settled = await commaNumbers(conn, `read_csv(${file})`, texts.filter(({ name }) => !held?.commas.includes(name)), degrees);
  const tried = texts.filter(({ name }) => held?.decimals.includes(name) && !settled.includes(name));
  const more = await commaNumbers(conn, asTexts(file, known.map(({ name }) => name)), [...tried, ...known], degrees, true);
  return { commas: [...settled, ...more], unsettled: more.filter((name) => !held?.commas.includes(name)) };
}

/** The file with its short dates and its numbers with a decimal comma as what
 * they are. */
async function withKinds(conn: DuckDBConnection, reading: FileReading, hasNumbers: boolean, held?: HeldColumns): Promise<CsvReading> {
  const { file, columns } = reading;
  const own = await unlessWrong(() => ownDates(conn, file, columns, held));
  const others = await unlessWrong(() => shortDates(conn, file, columns.filter(({ name }) => !own?.sql.has(name)), reading.dateFormats, held));
  const dates = new Map([...(own?.sql ?? []), ...(others?.sql ?? [])]), readings = { ...own?.readings, ...others?.readings };
  const { commas: numbers, unsettled } = (hasNumbers ? await unlessWrong(() => numbersIn(conn, file, columns, held)) : null) ?? { commas: [], unsettled: [] };
  const kinds = columns.map((column) => numbers.includes(column.name) ? { ...column, type: "DOUBLE" } : dates.get(column.name) === null ? { ...column, type: "VARCHAR" }
    : { ...column, type: own?.kinds.get(column.name) ?? column.type });
  const made = [
    ...numbers.map((name) => `${commaNumberSql(name)} AS ${ident(name)}`),
    ...[...dates].flatMap(([name, date]) => date === null ? [] : [`${date} AS ${ident(name)}`]),
  ];
  const found = columns.filter((column) => dates.has(column.name) || (numbers.includes(column.name) && !isText(column)));
  const texts = asTexts(file, found.map(({ name }) => name));
  return {
    ...reading,
    from: made.length ? `(SELECT * REPLACE (${made.join(", ")}) FROM ${texts})` : texts,
    columns: kinds,
    commas: numbers,
    unsettled,
    readings,
    asText: await unlessWrong(() => columnsAsText(conn, { ...reading, columns: kinds }, held)) ?? [],
  };
}

/** The lines the file begins with, without the mark some programs set at the
 * start, the last of them whole or not. */
export async function firstLines(sourcePath: string): Promise<string[]> {
  const file = await open(sourcePath);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(FIRST_BYTES), 0, FIRST_BYTES, 0);
    return buffer.toString("utf8", 0, bytesRead).replace(/^\ufeff/, "").split(/\r\n|\n|\r/);
  } finally { await file.close(); }
}

/** The separator that a file names in its first line, as Excel writes and
 * reads it: `sep=;` and nothing else. The line is no part of the data. */
export const separatorNamedIn = (lines: readonly string[]): string | null =>
  /^sep=([^\p{L}\p{N}"'])$/u.exec(lines[0] ?? "")?.[1] ?? null;

/** The answer of a guess, or nothing where the engine fails on it. A full
 * disk and a limit of the import's own are no wrong guess. */
async function unlessWrong<T>(guess: () => Promise<T>): Promise<T | null> {
  try { return await guess(); } catch (error) {
    rethrowStorageFailure(error);
    if (isTrustedOperationRefusal(error)) throw error;
    return null;
  }
}

/** What the engine finds out about a file before it reads it. */
async function sniffed(conn: DuckDBConnection, file: string): Promise<Pick<FileReading, "separator" | "leftOut" | "quoted" | "dateFormats">> {
  const [row] = (await conn.runAndReadAll(`SELECT Delimiter, SkipRows, Quote, DateFormat, TimestampFormat FROM sniff_csv(${file})`)).getRowObjects();
  const dateFormats = { DATE: String(row.DateFormat ?? ""), TIMESTAMP: String(row.TimestampFormat ?? "") };
  return { separator: String(row.Delimiter), leftOut: Number(row.SkipRows), quoted: row.Quote === '"', dateFormats };
}

/** Counting every column's values reads each of them, to the last line. */
const valuesCounted = (columns: readonly Column[]) => columns.map(({ name }) => `count(${ident(name)})`).join(", ");

/** Without a letter, as `52` or `01.02.2024`: rather a value than a name. A
 * year can be both, and stands above a column more often than alone in it. */
const isValue = (name: string) => /\d/.test(name) && !/\p{L}/u.test(name) && !/^(?:1[89]|20)\d\d$/.test(name);

/** What the first line that is not empty separates its names by, where that
 * is no comma and no comma stands in it. */
function headerOf(lines: readonly string[]): { separator: string; above: number } | null {
  const above = lines.findIndex((line) => line.trim() !== "");
  const line = above === -1 ? "" : lines[above];
  const [separator, other] = OTHER_SEPARATORS.filter((one) => line.includes(one));
  if (separator === undefined || other !== undefined || line.includes(",")) return null;
  return line.split(separator).some((name) => isValue(name.replaceAll('"', "").trim())) ? null : { separator, above };
}

/** Whether the plain reading keeps more of a dataset's columns than this one:
 * the dataset stays with the reading it was imported with. A single name says
 * nothing, as a file can use one that the engine gives by itself. */
function heldOtherwise(held: HeldColumns | undefined, plain: FileReading, columns: readonly Column[]): boolean {
  const kept = (all: readonly Column[]) => all.filter(({ name }) => held?.names.includes(name)).length;
  return kept(plain.columns) > kept(columns);
}

/** The file below a first line that names its separator, where all of it can
 * be read so. */
async function byNamedSeparator(conn: DuckDBConnection, sourcePath: string, plain: FileReading, held?: HeldColumns): Promise<FileReading | null> {
  const separator = separatorNamedIn(await firstLines(sourcePath));
  if (separator === null) return null;
  const file = `${lit(sourcePath)}, delim = ${lit(separator)}, skip = 1`, from = `read_csv(${file})`;
  const columns = await describe(conn, from);
  if (heldOtherwise(held, plain, columns)) return null;
  await conn.run(`SELECT ${valuesCounted(columns)} FROM ${from}`);
  return { file, from, columns, ...await sniffed(conn, file) };
}

/**
 * Where every line has the same number of decimal commas, the engine can take
 * them for the separators: it cuts the numbers in two and leaves out the
 * header, which has none. The header says it better. It is believed where the
 * whole file can be read by it, no row is lost, and one of its columns at
 * least holds nothing but numbers and has commas in them; the other columns
 * are then what they are, under their own names.
 */
async function byItsHeader(conn: DuckDBConnection, sourcePath: string, plain: FileReading, held?: HeldColumns): Promise<FileReading | null> {
  const header = headerOf(await firstLines(sourcePath));
  if (header === null) return null;
  const file = `${lit(sourcePath)}, delim = ${lit(header.separator)}, header = true`, from = `read_csv(${file})`;
  const columns = await describe(conn, from), facts = await sniffed(conn, file);
  if (columns.length < 2 || facts.leftOut !== header.above) return null;
  if (heldOtherwise(held, plain, columns)) return null;
  const decimals = columns.filter(isText).map(({ name }) => {
    const value = `trim(${ident(name)})`;
    return `(bool_and(${isCommaNumberSql(value)}) AND bool_or(contains(${value}, ',')))`;
  });
  if (!decimals.length) return null;
  const [[rows, found]] = (await conn.runAndReadAll(`SELECT count(*) >= (SELECT count(*) FROM ${plain.from}),
    coalesce(${decimals.join(" OR ")}, false), ${valuesCounted(columns)} FROM ${from}`)).getRows();
  return rows === true && found === true ? { file, from, columns, ...facts } : null;
}

export async function readCsv(conn: DuckDBConnection, sourcePath: string, held?: HeldColumns): Promise<CsvReading> {
  const file = lit(sourcePath), from = `read_csv(${file})`;
  const columns = await describe(conn, from);
  const plain = { file, from, columns, ...await unlessWrong(() => sniffed(conn, file)) ?? { separator: ",", leftOut: 0, quoted: false, dateFormats: {} } };
  const named = await unlessWrong(() => byNamedSeparator(conn, sourcePath, plain, held)), reading = named ?? plain;
  if (reading.separator !== ",") return withKinds(conn, reading, true, held);
  const other = named === null && plain.leftOut > 0 ? await unlessWrong(() => byItsHeader(conn, sourcePath, plain, held)) : null;
  return withKinds(conn, other ?? reading, other !== null, held);
}

/** What a dataset holds of its CSV, for a refresh. Its own file can be lost,
 * and a refresh is what brings it back. */
export async function heldColumns(conn: DuckDBConnection, artifact: string, sourceParams: Record<string, unknown> | null): Promise<HeldColumns | undefined> {
  return heldBy(await describe(conn, `read_parquet(${lit(artifact)})`).catch((error: unknown) => {
    if (isTrustedOperationRefusal(error)) throw error;
    return null;
  }), csvRecord(sourceParams));
}

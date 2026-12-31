import { open } from "node:fs/promises";
import type { DuckDBConnection } from "@duckdb/node-api";
import { rethrowStorageFailure } from "@/lib/system/storage-errors";
import { isTrustedOperationRefusal } from "@/lib/trusted-operation";
import { namedDegrees } from "@/lib/coordinate-names";
import { commaNumberSql, commaNumbers, isCommaNumberSql, isText, type Column } from "./comma-numbers";
import { ident, lit } from "./sql";

/**
 * How a CSV is read, by everything that reads one: the first import, a
 * refresh, and a refresh under a geometry chosen by hand. The engine finds
 * the separator, the header and each column's kind, and knows numbers with a
 * decimal point alone. Files from places that write a decimal comma separate
 * their columns by something else, a semicolon or a tab, and there the
 * columns the engine leaves as text are looked at for such numbers.
 *
 * All of this is a guess about a file the engine reads already. Where the
 * guess fails, the file is what the engine made of it.
 */

export interface CsvReading {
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
}
/** What a dataset holds of the file already. A dataset keeps the reading it
 * was imported with, so that a refresh from the same file changes no kind. */
export interface HeldColumns {
  names: string[];
  /** Kept as text, though every value is such a number. */
  asText: string[];
}

const OTHER_SEPARATORS = [";", "\t", "|"];
/** Enough of a file to hold its first lines. */
const FIRST_BYTES = 64 * 1024;

async function describe(conn: DuckDBConnection, from: string): Promise<Column[]> {
  return (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects()
    .map((column) => ({ name: String(column.column_name), type: String(column.column_type) }));
}

/** The columns of texts that are numbers, by their values and their names,
 * but for those that a dataset has as texts. */
const numbersIn = (conn: DuckDBConnection, from: string, columns: readonly Column[], held?: HeldColumns) =>
  commaNumbers(conn, from, columns.filter(({ name }) => !held?.asText.includes(name)), namedDegrees(columns.map(({ name }) => name)));

/** The relation with these columns as the numbers they are. */
function withNumbers(reading: CsvReading, names: readonly string[]): CsvReading {
  if (!names.length) return reading;
  const { from, columns } = reading;
  const numbers = names.map((name) => `${commaNumberSql(name)} AS ${ident(name)}`);
  return {
    ...reading,
    from: `(SELECT * REPLACE (${numbers.join(", ")}) FROM ${from})`,
    columns: columns.map((column) => names.includes(column.name) ? { ...column, type: "DOUBLE" } : column),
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
async function sniffed(conn: DuckDBConnection, file: string): Promise<Pick<CsvReading, "separator" | "leftOut" | "quoted">> {
  const [row] = (await conn.runAndReadAll(`SELECT Delimiter, SkipRows, Quote FROM sniff_csv(${file})`)).getRowObjects();
  return { separator: String(row.Delimiter), leftOut: Number(row.SkipRows), quoted: row.Quote === '"' };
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
function heldOtherwise(held: HeldColumns | undefined, plain: CsvReading, columns: readonly Column[]): boolean {
  const kept = (all: readonly Column[]) => all.filter(({ name }) => held?.names.includes(name)).length;
  return kept(plain.columns) > kept(columns);
}

/** The file below a first line that names its separator, where all of it can
 * be read so. */
async function byNamedSeparator(conn: DuckDBConnection, sourcePath: string, plain: CsvReading, held?: HeldColumns): Promise<CsvReading | null> {
  const separator = separatorNamedIn(await firstLines(sourcePath));
  if (separator === null) return null;
  const file = `${lit(sourcePath)}, delim = ${lit(separator)}, skip = 1`, from = `read_csv(${file})`;
  const columns = await describe(conn, from);
  if (heldOtherwise(held, plain, columns)) return null;
  await conn.run(`SELECT ${valuesCounted(columns)} FROM ${from}`);
  return { from, columns, ...await sniffed(conn, file) };
}

/**
 * Where every line has the same number of decimal commas, the engine can take
 * them for the separators: it cuts the numbers in two and leaves out the
 * header, which has none. The header says it better. It is believed where the
 * whole file can be read by it, no row is lost, and one of its columns at
 * least holds nothing but numbers and has commas in them; the other columns
 * are then what they are, under their own names.
 */
async function byItsHeader(conn: DuckDBConnection, sourcePath: string, plain: CsvReading, held?: HeldColumns): Promise<CsvReading | null> {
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
  return rows === true && found === true ? { from, columns, ...facts } : null;
}

export async function readCsv(conn: DuckDBConnection, sourcePath: string, held?: HeldColumns): Promise<CsvReading> {
  const from = `read_csv(${lit(sourcePath)})`;
  const columns = await describe(conn, from);
  const plain = { from, columns, ...await unlessWrong(() => sniffed(conn, lit(sourcePath))) ?? { separator: ",", leftOut: 0, quoted: false } };
  const named = await unlessWrong(() => byNamedSeparator(conn, sourcePath, plain, held)), reading = named ?? plain;
  return await unlessWrong(async () => {
    const other = reading.separator !== "," ? reading : named === null && plain.leftOut > 0 ? await byItsHeader(conn, sourcePath, plain, held) : null;
    return other && withNumbers(other, await numbersIn(conn, other.from, other.columns, held));
  }) ?? reading;
}

/** What a dataset's own file holds, for the refresh of a CSV. */
export async function heldColumns(conn: DuckDBConnection, artifact: string): Promise<HeldColumns> {
  const from = `read_parquet(${lit(artifact)})`;
  const columns = await describe(conn, from);
  return { names: columns.map((column) => column.name), asText: await numbersIn(conn, from, columns) };
}

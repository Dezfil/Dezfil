import { open } from "node:fs/promises";
import type { DuckDBConnection } from "@duckdb/node-api";
import { rethrowStorageFailure } from "@/lib/system/storage-errors";
import { isTrustedOperationRefusal } from "@/lib/trusted-operation";
import { ident, lit } from "./sql";

/**
 * How a CSV is read, by everything that reads one: the first import, a
 * refresh, and a refresh under a geometry chosen by hand. The engine finds
 * the separator, the header and each column's kind, and knows numbers with a
 * decimal point alone. Files from places that write a decimal comma separate
 * their columns by something else, a semicolon or a tab, and there a column
 * the engine leaves as text is a number when all of it can be one and at
 * least one value cannot be anything else. `1,234` can: it is also how
 * others write 1234, so a column of such values alone stays text.
 *
 * All of this is a guess about a file the engine reads already. Where the
 * guess fails, the file is what the engine made of it.
 */

interface Column { name: string; type: string }
export interface CsvReading {
  /** A relation to select from. */
  from: string;
  columns: Column[];
  /** The lines at the start that the reader passes over, for not fitting the
   * rest. */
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

/** Whole, with points before each three digits or with none. A leading zero
 * belongs to a code, and more than fifteen digits to no number that is kept
 * exactly. */
const WHOLE = String.raw`(?:0|[1-9]\d{0,14}|[1-9]\d{0,2}(?:\.\d{3}){1,4})`;
const NUMBER = String.raw`[+-]?(?:${WHOLE}|${WHOLE}?,\d+(?:[eE][+-]?\d{1,2})?)`;
/** A comma that can also stand before thousands. */
const THOUSANDS = String.raw`[+-]?[1-9]\d{0,2},\d{3}`;

/** The rows that rule a column out before the whole file is read for it. */
const FIRST_ROWS = 2_000;
const OTHER_SEPARATORS = [";", "\t", "|"];
/** Enough of a file to hold its first lines. */
const FIRST_BYTES = 64 * 1024;

const isText = (column: Column) => column.type.startsWith("VARCHAR");

async function describe(conn: DuckDBConnection, from: string): Promise<Column[]> {
  return (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects()
    .map((column) => ({ name: String(column.column_name), type: String(column.column_type) }));
}

/** Of these columns, the texts that hold nothing but such numbers. */
async function commaNumbers(conn: DuckDBConnection, from: string, columns: readonly Column[]): Promise<string[]> {
  const holding = async (names: string[], relation: string, settled: boolean) => {
    if (!names.length) return [];
    const facts = names.map((name) => {
      const value = `trim(${ident(name)})`, numbers = `bool_and(regexp_full_match(${value}, ${lit(NUMBER)}))`;
      return settled ? `${numbers} AND bool_or(contains(${value}, ',') AND NOT regexp_full_match(${value}, ${lit(THOUSANDS)}))` : numbers;
    });
    const [row] = (await conn.runAndReadAll(`SELECT ${facts.join(", ")} FROM ${relation}`)).getRows();
    // Null where every value is empty, which among the first rows says
    // nothing yet, and of the whole file that it is no number.
    return names.filter((_, i) => row[i] === true || (!settled && row[i] === null));
  };
  const texts = columns.filter(isText).map((column) => column.name);
  return holding(await holding(texts, `(SELECT * FROM ${from} LIMIT ${FIRST_ROWS})`, false), from, true);
}

/** The relation with these columns as the numbers they are. */
function withNumbers(reading: CsvReading, names: readonly string[]): CsvReading {
  if (!names.length) return reading;
  const { from, columns } = reading;
  const numbers = names.map((name) => `CAST(replace(replace(trim(${ident(name)}), '.', ''), ',', '.') AS DOUBLE) AS ${ident(name)}`);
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
async function sniffed(conn: DuckDBConnection, file: string): Promise<{ separator: string; leftOut: number; quoted: boolean }> {
  const [row] = (await conn.runAndReadAll(`SELECT Delimiter, SkipRows, Quote FROM sniff_csv(${file})`)).getRowObjects();
  return { separator: String(row.Delimiter), leftOut: Number(row.SkipRows), quoted: row.Quote === '"' };
}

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
  const columns = await describe(conn, from), { leftOut, quoted } = await sniffed(conn, file);
  if (columns.length < 2 || leftOut !== header.above) return null;
  // One that was imported with its numbers cut stays so.
  const has = (column: Column) => held?.names.includes(column.name) === true;
  if (plain.columns.some(has) && !columns.some(has)) return null;
  const decimals = columns.filter(isText).map(({ name }) => {
    const value = `trim(${ident(name)})`;
    return `(bool_and(regexp_full_match(${value}, ${lit(NUMBER)})) AND bool_or(contains(${value}, ',')))`;
  });
  if (!decimals.length) return null;
  // Counting every column's values reads each of them, to the last line.
  const [[rows, found]] = (await conn.runAndReadAll(`SELECT count(*) >= (SELECT count(*) FROM ${plain.from}),
    coalesce(${decimals.join(" OR ")}, false), ${columns.map(({ name }) => `count(${ident(name)})`).join(", ")} FROM ${from}`)).getRows();
  return rows === true && found === true ? { from, columns, leftOut, quoted } : null;
}

export async function readCsv(conn: DuckDBConnection, sourcePath: string, held?: HeldColumns): Promise<CsvReading> {
  const from = `read_csv(${lit(sourcePath)})`;
  const columns = await describe(conn, from);
  const { separator, ...found } = await unlessWrong(() => sniffed(conn, lit(sourcePath))) ?? { separator: ",", leftOut: 0, quoted: false };
  const plain = { from, columns, ...found };
  return await unlessWrong(async () => {
    const reading = separator !== "," ? plain : plain.leftOut > 0 ? await byItsHeader(conn, sourcePath, plain, held) : null;
    if (reading === null) return null;
    return withNumbers(reading, await commaNumbers(conn, reading.from, reading.columns.filter((column) => !held?.asText.includes(column.name))));
  }) ?? plain;
}

/** What a dataset's own file holds, for the refresh of a CSV. */
export async function heldColumns(conn: DuckDBConnection, artifact: string): Promise<HeldColumns> {
  const from = `read_parquet(${lit(artifact)})`;
  const columns = await describe(conn, from);
  return { names: columns.map((column) => column.name), asText: await commaNumbers(conn, from, columns) };
}

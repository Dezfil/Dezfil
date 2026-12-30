import { open } from "node:fs/promises";
import type { DuckDBConnection } from "@duckdb/node-api";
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
 */

interface Column { name: string; type: string }
export interface CsvReading {
  /** A relation to select from. */
  from: string;
  columns: Column[];
  /** The lines at the start that the reader passes over, for not fitting the
   * rest. */
  leftOut: number;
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
function withNumbers({ from, columns, leftOut }: CsvReading, names: readonly string[]): CsvReading {
  if (!names.length) return { from, columns, leftOut };
  const numbers = names.map((name) => `CAST(replace(replace(trim(${ident(name)}), '.', ''), ',', '.') AS DOUBLE) AS ${ident(name)}`);
  return {
    from: `(SELECT * REPLACE (${numbers.join(", ")}) FROM ${from})`,
    columns: columns.map((column) => names.includes(column.name) ? { ...column, type: "DOUBLE" } : column),
    leftOut,
  };
}

/** The lines the file begins with, the last of them whole or not. */
export async function firstLines(sourcePath: string): Promise<string[]> {
  const file = await open(sourcePath);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(FIRST_BYTES), 0, FIRST_BYTES, 0);
    return buffer.toString("utf8", 0, bytesRead).split(/\r\n|\n|\r/);
  } finally { await file.close(); }
}

/** What the engine finds out about a file before it reads it. */
async function sniffed(conn: DuckDBConnection, file: string): Promise<{ separator: string; header: boolean; leftOut: number }> {
  const [row] = (await conn.runAndReadAll(`SELECT Delimiter, HasHeader, SkipRows FROM sniff_csv(${file})`)).getRowObjects();
  return { separator: String(row.Delimiter), header: row.HasHeader === true, leftOut: Number(row.SkipRows) };
}

/** The separator the header names, where no comma stands in it. */
async function separatorOfHeader(sourcePath: string): Promise<string | null> {
  const [line] = await firstLines(sourcePath);
  const found = OTHER_SEPARATORS.filter((separator) => line.includes(separator));
  return found.length === 1 && !line.includes(",") ? found[0] : null;
}

/**
 * Where every cell has a decimal comma, each line has one comma more than it
 * has separators, and the engine takes the commas for the separators: it cuts
 * the numbers in two and loses the header. The header says it better. It is
 * believed only where every column under it then holds such numbers.
 */
async function cutAtItsCommas(conn: DuckDBConnection, sourcePath: string): Promise<CsvReading | null> {
  const separator = await separatorOfHeader(sourcePath);
  if (separator === null) return null;
  const file = `${lit(sourcePath)}, delim = ${lit(separator)}, header = true`, from = `read_csv(${file})`;
  const columns = await describe(conn, from);
  // A first line of numbers is no header.
  if (columns.length < 2 || !columns.every((column) => isText(column) && !/^\s*[+-]?\d/.test(column.name))) return null;
  const numbers = await commaNumbers(conn, from, columns);
  if (numbers.length < columns.length) return null;
  return withNumbers({ from, columns, leftOut: (await sniffed(conn, file)).leftOut }, numbers);
}

export async function readCsv(conn: DuckDBConnection, sourcePath: string, held?: HeldColumns): Promise<CsvReading> {
  const from = `read_csv(${lit(sourcePath)})`;
  const columns = await describe(conn, from);
  const { separator, header, leftOut } = await sniffed(conn, lit(sourcePath));
  const reading = { from, columns, leftOut };
  const texts = columns.filter((column) => isText(column) && !held?.asText.includes(column.name));
  if (!texts.length) return reading;
  if (separator !== ",") return withNumbers(reading, await commaNumbers(conn, from, texts));
  // One that was imported with its numbers cut stays so.
  const wasCut = held !== undefined && columns.every((column) => held.names.includes(column.name));
  return (!header && !wasCut ? await cutAtItsCommas(conn, sourcePath) : null) ?? reading;
}

/** What a dataset's own file holds, for the refresh of a CSV. */
export async function heldColumns(conn: DuckDBConnection, artifact: string): Promise<HeldColumns> {
  const from = `read_parquet(${lit(artifact)})`;
  const columns = await describe(conn, from);
  return { names: columns.map((column) => column.name), asText: await commaNumbers(conn, from, columns) };
}

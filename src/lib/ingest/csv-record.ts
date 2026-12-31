import type { DuckDBConnection } from "@duckdb/node-api";
import type { AsText, CsvRecord, DateReading } from "@/lib/csv-columns";
import { filledSql, isCommaNumberSql, isText, type Column } from "./comma-numbers";
import { isNumericCsvType } from "./csv-geometry";
import { firstNoDate } from "./no-date";
import { asTexts } from "./sql";

/** What a dataset holds of the file already. */
export interface HeldColumns {
  names: string[];
  /** Columns that no refresh makes numbers of, whatever the file brings, as
   * what is built on the dataset takes them for texts. */
  texts: string[];
  /** Columns of numbers with a decimal comma. */
  commas: string[];
  /** Columns read so once, without a value that settled it. */
  unsettled: string[];
  /** Columns of numbers with decimals, where a comma stands before them even
   * if no value of the file settles it. */
  decimals: string[];
  /** Columns of numbers of any kind. */
  numbers: string[];
  /** Columns of dates and times. */
  dates: string[];
  /** What stands first in them, where that is remembered. */
  readings: Record<string, DateReading>;
  /** Whether there is a record of the reading at all. */
  recorded: boolean;
  /** What each column is now, where the dataset's own file is there. */
  types: Record<string, string>;
}

const LONGEST = 40;
const cut = (value: string) => { const letters = [...value]; return letters.length > LONGEST ? `${letters.slice(0, LONGEST - 1).join("")}…` : value; };
/** What a dataset holds, by its own file and by its record. One imported
 * before there were records keeps the texts it has. */
export function heldBy(columns: readonly Column[] | null, record: CsvRecord | null): HeldColumns | undefined {
  if (!columns && !record) return undefined;
  const all = columns ?? [], numbers = all.filter(({ type }) => isNumericCsvType(type)).map(({ name }) => name);
  const names = (chosen: (column: Column) => boolean) => all.filter(chosen).map(({ name }) => name);
  const wereText = (dates: boolean) => (record?.asText ?? []).filter((one) => !!one.dates === dates).map(({ column }) => column);
  const dates = [...new Set([...names(({ type }) => type === "DATE" || type.startsWith("TIMESTAMP")), ...wereText(true)])];
  const types = Object.fromEntries(all.map(({ name, type }) => [name, type]));
  if (!record) return { names: names(() => true), texts: names(isText), commas: [], unsettled: [], decimals: names(({ type }) => type === "DOUBLE"), numbers, dates, readings: {}, recorded: false, types };
  const decimals = [...record.commaNumbers, ...record.unsettled];
  return {
    names: [...new Set([...names(() => true), ...record.texts, ...decimals])],
    texts: record.texts,
    commas: record.commaNumbers,
    unsettled: record.unsettled,
    decimals,
    numbers: [...new Set([...numbers, ...decimals, ...wereText(false)])],
    dates,
    readings: record.dates,
    recorded: true,
    types,
  };
}

/** The record after a file was read: what is new in it is remembered as it
 * came, and everything else as it was. */
export function recordAfter({ columns, commas, unsettled, readings, asText }: { columns: readonly Column[]; commas: readonly string[]; unsettled: readonly string[]; readings: Record<string, DateReading>; asText: AsText[] }, held: HeldColumns | undefined): CsvRecord {
  const settled = [...new Set([...(held?.commas ?? []), ...commas.filter((name) => !unsettled.includes(name))])];
  const cameAsText = columns.filter((column) => isText(column) && !held?.names.includes(column.name)).map(({ name }) => name);
  return {
    commaNumbers: settled,
    unsettled: [...new Set([...(held?.unsettled ?? []), ...unsettled])].filter((name) => !settled.includes(name)),
    texts: [...new Set([...(held?.texts ?? []), ...cameAsText])],
    dates: { ...held?.readings, ...readings },
    asText,
  };
}

/** The columns that held numbers or dates and are text in this file, each
 * with the first value that made it so. */
export async function columnsAsText(conn: DuckDBConnection, { file, columns, separator }: { file: string; columns: readonly Column[]; separator: string }, held: HeldColumns | undefined): Promise<AsText[]> {
  const lost = (kind: "numbers" | "dates") => columns.filter((column) => isText(column) && held?.[kind].includes(column.name) && !held.texts.includes(column.name));
  const found: AsText[] = [];
  for (const { name } of lost("numbers")) {
    const value = filledSql(name);
    // A comma is part of a number only where it does not separate the columns.
    const kinds = [
      ...(separator !== "," ? [isCommaNumberSql(value)] : []),
      ...(separator === "," || !held?.decimals.includes(name) ? [`TRY_CAST(${value} AS DOUBLE) IS NOT NULL`] : []),
    ];
    const isNumber = `(${kinds.join(" OR ")})`;
    const first = async (which: string) => (await conn.runAndReadAll(`SELECT ${value} FROM ${asTexts(file, [])} WHERE ${value} IS NOT NULL AND ${which} LIMIT 1`)).getRows()[0];
    const other = await first(`NOT (${isNumber})`);
    // A column without any value lost nothing.
    if (other ?? await first("true")) found.push({ column: name, value: other ? cut(String(other[0])) : null });
  }
  for (const { name } of lost("dates")) {
    const other = await firstNoDate(conn, file, name);
    if (other !== undefined) found.push({ column: name, value: other && cut(other), dates: true });
  }
  return found;
}

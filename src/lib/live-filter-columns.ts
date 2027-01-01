import type { DuckDBConnection } from "@duckdb/node-api";
import { ident, lit } from "@/lib/ingest/sql";
import { fieldKind } from "@/lib/layer-fields";
import type { LiveFilter } from "@/lib/live-filters";

/** What each filter reads. Dates may be written in a way that the browser does
 * not read, and one value among them may be none at all: that one is why the
 * column became text, and is the one to name. */
const READS = {
  // The browser reads a day with two numbers for its month, 2026-01-04.
  timerange: { kind: "time", as: "TIMESTAMP", form: String.raw`^\d{4}[-/]\d{2}[-/]\d{2}`, what: "dates", cure: "Write them like 2026-12-31 in the data",
    written: String.raw`^\d{1,4}[-/. ]\d{1,2}[-/. ]\d{1,4}` },
  range: { kind: "numeric", as: "DOUBLE", form: "", what: "numbers", cure: "Correct the data", written: null },
} as const;
const short = (text: string) => (text.length > 40 ? `${text.slice(0, 40)}…` : text);

/**
 * Why a filter that the browser applies can let nothing through, or null. The
 * data goes out without these filters, and the browser leaves out what it
 * cannot read, without a word. So a column that is gone, or became text when
 * its data was refreshed, left an empty map that looked as if it was right.
 * One value that cannot be read among others is left out, as before.
 */
export async function unreadableFilter(
  conn: DuckDBConnection,
  filters: readonly LiveFilter[],
  columns: readonly { name: string; type: string }[],
  from: string,
): Promise<string | null> {
  const first = async (sql: string) => (await conn.runAndReadAll(`${sql} LIMIT 1`)).getRows()[0]?.[0];
  for (const { field, kind, min, max } of filters) {
    if (min === null && max === null) continue;
    // The browser looks for the very name, capitals and all.
    const column = columns.find(({ name }) => name === field);
    if (!column) {
      const other = columns.find(({ name }) => name.toLowerCase() === field.toLowerCase());
      return other
        ? `A filter reads the column “${field}”, which is called “${other.name}” in the layer’s data. Remove the filter and add it again.`
        : `A filter reads the column “${field}”, and the layer’s data has none by that name. Remove the filter, or bring the column back.`;
    }
    const reads = READS[kind];
    if (column.type !== "VARCHAR") {
      if (fieldKind(column.type) === reads.kind) continue;
      return `A filter reads ${reads.what} in “${field}”, and the column holds none. Remove the filter, or choose another column.`;
    }
    const value = `nullif(trim(${ident(field)}), '')`;
    if (await first(`SELECT 1 FROM ${from} WHERE TRY_CAST(${value} AS ${reads.as}) IS NOT NULL AND regexp_matches(${value}, ${lit(reads.form)})`) !== undefined) continue;
    const none = reads.written && await first(`SELECT ${value} FROM ${from} WHERE NOT regexp_matches(${value}, ${lit(reads.written)})`);
    if (typeof none === "string") return `A filter reads dates in “${field}”, and the column holds texts, such as “${short(none)}”, which is no date. Correct such values in the data, or remove the filter.`;
    const some = await first(`SELECT ${value} FROM ${from} WHERE ${value} IS NOT NULL`);
    if (some === undefined) continue;
    return `A filter reads ${reads.what} in “${field}”, and the column holds texts, such as “${short(String(some))}”. ${reads.cure}, or remove the filter.`;
  }
  return null;
}

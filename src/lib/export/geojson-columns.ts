import type { DuckDBConnection } from "@duckdb/node-api";

/**
 * A GeoJSON file has no time differences: the engine's writer refuses a
 * column of them, alone or within a list, a row or a map. Such a column is
 * written as the text a CSV has for it, `1 day 02:00:00`.
 */

function ident(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** The type with text in the place of every time difference, or null when it
 * holds none. A field or a value may be called INTERVAL too, in quotes. */
function asText(type: string): string | null {
  const text = type.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|\bINTERVAL\b/g, (part) => (part === "INTERVAL" ? "VARCHAR" : part));
  return text === type ? null : text;
}

/** A column of a SELECT whose rows become GeoJSON features. */
export function geojsonColumn({ name, type }: { name: string; type: string }): string {
  const text = asText(type);
  return text === null ? ident(name) : `CAST(${ident(name)} AS ${text}) AS ${ident(name)}`;
}

/** The same for columns whose types only the engine knows: every column of
 * `from`, or those named, in their order. */
export async function geojsonColumns(conn: DuckDBConnection, from: string, names?: readonly string[]): Promise<string> {
  const described = (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects() as unknown as { column_name: string; column_type: string }[];
  const types = new Map(described.map((column) => [column.column_name, column.column_type]));
  return (names ?? [...types.keys()]).map((name) => geojsonColumn({ name, type: types.get(name) ?? "" })).join(", ");
}

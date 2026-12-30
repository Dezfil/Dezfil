import { deriveTableName } from "@/lib/ingest/naming";
import type { TableListing } from "../api";
import { writtenNames } from "./written-tables";

/**
 * The name proposed for a result that is saved: after the first table that
 * its query reads, `bike_lane_gaps_result`, and the next free one where that
 * is taken. A saved result that is queried again gives its own name on, not
 * `…_result_result`. Pure.
 */
export function resultName(
  sql: string,
  tables: readonly TableListing[],
  /** One's own SQL name, null while it is not known. */
  me: string | null,
  /** Names saved here that the list may not have yet. */
  saved: readonly string[] = [],
): string {
  const byName = new Map(tables.map((t) => [t.qualifiedName.toLowerCase(), t.name]));
  const read = writtenNames(sql).tables.map((t) => byName.get(me !== null && t.key.startsWith(`${me}.`) ? t.key.slice(me.length + 1) : t.key)).find((name) => name !== undefined);
  const base = read === undefined ? "query" : read.replace(/_result(?:_\d+)?$/, "");
  const taken = new Set([...tables.filter((t) => t.qualifiedName === t.name).map((t) => t.name), ...saved]);
  return deriveTableName(`${base}_result`, taken);
}

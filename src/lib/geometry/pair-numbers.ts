import type { DuckDBConnection } from "@duckdb/node-api";
import { commaNumberSql, commaNumbers, filledSql, FURTHEST, isCommaNumberSql, isText, type Axis } from "@/lib/ingest/comma-numbers";
import { ident } from "@/lib/ingest/sql";
import { inDegrees } from "./projections";
import { geometryColumns } from "./read";
import type { GeometryChoice } from "./types";

/**
 * The numbers of a coordinate pair somebody chose. A column of texts can hold
 * them with a decimal point, each read for itself, or with a decimal comma,
 * which only the whole column settles, as for the import of a file. What the
 * first rows show is therefore what all of them get.
 */

const AXES: readonly Axis[] = ["longitude", "latitude"];
const pointNumberSql = (name: string) => `TRY_CAST(${ident(name)} AS DOUBLE)`;

export interface PairNumbers {
  /** The two numbers of a row, as SQL. */
  sql: string[];
  /** The columns of texts that the point rules, not the comma. */
  withPoints: string[];
}
export async function pairNumbers(conn: DuckDBConnection, from: string, { columns, epsg }: GeometryChoice): Promise<PairNumbers> {
  const texts = (await geometryColumns(conn, from)).filter((column) => columns.includes(column.name) && isText(column));
  const commas = await commaNumbers(conn, from, texts, new Map(inDegrees(epsg) ? columns.map((name, i) => [name, AXES[i]]) : []));
  return {
    sql: columns.map((name) => commas.includes(name) ? commaNumberSql(name) : pointNumberSql(name)),
    withPoints: texts.map(({ name }) => name).filter((name) => !commas.includes(name)),
  };
}

/** How much of a value a sentence quotes. */
const QUOTED = 40;
const quote = (value: string) => `“${value.length > QUOTED ? `${value.slice(0, QUOTED)}…` : value}”`;

/** Why some of the first rows of a pair cannot be read, with one of the
 * values that stand in the way. Null where every value is a number, and where
 * there is none to name. */
export async function whyUnread(conn: DuckDBConnection, from: string, choice: GeometryChoice, { withPoints }: PairNumbers, sampleRows: number): Promise<string | null> {
  for (const [i, name] of choice.columns.entries()) {
    if (!withPoints.includes(name)) continue;
    const value = filledSql(name), number = isCommaNumberSql(value), excerpt = `left(${value}, ${QUOTED + 1})`;
    const [[unread, comma]] = (await conn.runAndReadAll(`SELECT first(${excerpt}) FILTER (${value} IS NOT NULL AND ${pointNumberSql(name)} IS NULL),
      first(${excerpt}) FILTER (contains(${value}, ',') AND ${number}) FROM (SELECT * FROM ${from} LIMIT ${sampleRows})`)).getRows() as (string | null)[][];
    if (unread === null) continue;
    if (comma === null) return `${quote(unread)} in ${name} is not a number.`;
    const furthest = FURTHEST[AXES[i]];
    // `13.452` can be a whole number with a mark for its thousands, and is
    // none where it stands for itself.
    const point = `contains(${value}, '.') AND ${pointNumberSql(name)} IS NOT NULL`;
    const [[other, outside]] = (await conn.runAndReadAll(`SELECT first(${excerpt}) FILTER (NOT ${number} OR (${point})),
      first(${excerpt}) FILTER (abs(${commaNumberSql(name, "TRY_CAST")}) > ${furthest}) FROM ${from}`)).getRows() as (string | null)[][];
    if (other !== null) return `Decimal commas, as in ${quote(comma)}, are read only if every value in ${name} is such a number. ${quote(other)} is not.`;
    if (inDegrees(choice.epsg) && outside !== null) return `${quote(outside)} in ${name} is not a ${AXES[i]}, which goes from -${furthest} to ${furthest}.`;
    return `${quote(comma)} in ${name} can be ${comma.replace(",", ".")} or ${comma.replace(",", "")}.`;
  }
  return null;
}

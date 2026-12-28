/** One calculation as the form holds it: what is taken, of which column,
 * and under what name. */
export interface Calculation { aggregate?: string; field?: string; as?: string }

/** The controls of a calculation's row. */
export type CalculationPart = "aggregate" | "field" | "as";

/** What the server will call it: the name typed, or one of its own making. */
const called = (row: Calculation) =>
  (row.as || ((row.aggregate ?? "count") === "count" ? "match_count" : `${row.field}_${row.aggregate}`)).toLowerCase();

/**
 * Which control of a list of calculations a refusal is about. The server
 * refuses the list as one setting, and its words name what is wrong: the
 * name a value would be called, or a column. Where they name neither, it is
 * the row that still lacks its column, else the first control there is.
 */
export function refusedCalculation(rows: readonly Calculation[], words: string): { row: number; part: CalculationPart } | null {
  if (rows.length === 0) return null;
  const names = [...words.matchAll(/["“]([^"”]+)["”]/g)].map((match) => match[1].toLowerCase());
  const name = words.match(/\bcalled ["“]([^"”]+)["”]/)?.[1].toLowerCase();
  // The later of two with one name: it is the one that came second to it.
  if (name !== undefined) for (let row = rows.length - 1; row >= 0; row -= 1) if (called(rows[row]) === name) return { row, part: "as" };
  const works = (row: Calculation) => row.aggregate !== undefined && row.aggregate !== "count";
  const column = rows.findIndex((row) => works(row) && !!row.field && names.includes(row.field.toLowerCase()));
  if (column >= 0) return { row: column, part: "field" };
  const lacking = rows.findIndex((row) => works(row) && !row.field);
  return lacking >= 0 ? { row: lacking, part: "field" } : { row: 0, part: "aggregate" };
}

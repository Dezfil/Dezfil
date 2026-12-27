import type { DuckDBConnection } from "@duckdb/node-api";
import { recordedInputs } from "./evaluation-inputs";
import { queryRetentionGeneration, registerQueryStore } from "./retained";
import { isSqlNode, parseSql } from "./sql-tree";

/**
 * Whether a statement answers the same for as long as the data it reads
 * stays the same. One that reads the clock, draws random rows or asks the
 * engine about itself does not, and nothing that names its data tells.
 *
 * The answer is read from the engine's own parse and the engine's own list
 * of functions, and is no unless every part is known: a function counts only
 * when each form of it is marked consistent, and a macro when what it stands
 * for is settled. Order is not judged: rows without an ORDER BY, or a LIMIT
 * without one, may come differently each time, and each time is as right.
 */

/** Written without parentheses these read the clock, unless a column goes by
 * the name; the parse does not say which, so either is taken for the clock. */
const CLOCK_WORDS = new Set(["current_date", "current_time", "current_timestamp", "localtime", "localtimestamp"]);
/** Marked consistent by the engine, though they read the clock (`age` with
 * one argument) or the engine's settings. */
const MOVING = new Set(["age", "current_localtime", "current_localtimestamp", "current_setting", "getvariable"]);
/** The engine marks no table function. These read their arguments alone. */
const SETTLED_TABLE_FUNCTIONS = new Set(["unnest", "range", "generate_series", "json_each", "json_tree"]);
/** A time put into this type takes the zone's offset of the day it is read. */
const ZONED_TIME = "TIME WITH TIME ZONE";
/** Macros name macros; none of the engine's goes near this deep. */
const DEPTH = 8;

/** The functions a parsed statement calls, or null when something else in it
 * moves on its own. */
function calledFunctions(tree: unknown): Set<string> | null {
  const names = new Set<string>();
  const settled = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.every(settled);
    if (!isSqlNode(value)) return true;
    if (value.sample || value.id === ZONED_TIME) return false;
    if (value.class === "COLUMN_REF" && Array.isArray(value.column_names) && value.column_names.length === 1
      && CLOCK_WORDS.has(String(value.column_names[0]).toLowerCase())) return false;
    if (typeof value.function_name === "string" && value.function_name) names.add(value.function_name.toLowerCase());
    return Object.values(value).every(settled);
  };
  return settled(tree) ? names : null;
}

/** The same question of a text alone, without what an evaluation of it read. */
export async function settledText(conn: DuckDBConnection, sql: string, depth = 0): Promise<boolean> {
  const tree = await parseSql(conn, sql);
  if (tree.error !== false || depth > DEPTH) return false;
  const called = calledFunctions(tree);
  if (!called) return false;
  const names = [...called].filter((name) => !SETTLED_TABLE_FUNCTIONS.has(name));
  if (names.some((name) => MOVING.has(name))) return false;
  if (!names.length) return true;
  const listed = await conn.runAndReadAll(
    `SELECT DISTINCT lower(function_name) AS name, function_type AS kind, stability, macro_definition AS body
      FROM duckdb_functions() WHERE function_type IN ('scalar', 'aggregate', 'macro')
        AND list_contains(from_json(?::JSON, '["VARCHAR"]'), lower(function_name))`, [JSON.stringify(names)]);
  const forms = listed.getRowObjects() as { name: string; kind: string; stability: string | null; body: string | null }[];
  if (names.some((name) => !forms.some((form) => form.name === name))) return false;
  for (const form of forms) {
    if (form.kind !== "macro" ? form.stability !== "CONSISTENT" : !form.body || !await settledText(conn, `SELECT ${form.body}`, depth + 1)) return false;
  }
  return true;
}

/** What an evaluation reads of a layer beside its data: its SQL, and the
 * columns its stored filters compare. */
export interface Judged { sql: string; filters: readonly { field: string }[] }

/** A column named like a clock is one only while the query has it. Once it has
 * not, the engine takes the name for its clock, quoted or not. */
const namesClock = (layers: readonly Judged[], fields: readonly (string | null)[]): boolean =>
  [...fields, ...layers.flatMap(({ filters }) => filters.map(({ field }) => field))]
    .some((field) => field !== null && CLOCK_WORDS.has(field.toLowerCase()));

/** The verdict on a text, by the text: reading the engine's list of functions
 * takes longer than most cards' own queries, and nothing but the text decides
 * it. A judgement that failed is none and is not kept. */
const MEMORY = 256;
const verdicts = new Map<string, boolean>();
async function verdictOn(conn: DuckDBConnection, sql: string): Promise<boolean> {
  const known = verdicts.get(sql);
  if (known !== undefined) return known;
  const generation = queryRetentionGeneration(), verdict = await settledText(conn, sql);
  if (generation === queryRetentionGeneration()) verdicts.set(sql, verdict);
  if (verdicts.size > MEMORY) verdicts.delete(verdicts.keys().next().value!);
  return verdict;
}
registerQueryStore({ drain: async () => {}, busy: () => false, clear: () => verdicts.clear() });

/** Whether what was drawn or counted from these layers, by these further
 * columns, stays the same while their data does. Asked on the connection that
 * evaluated them, whose notes say whether anything read the engine's
 * catalogue. What cannot be told is no. */
export async function settledLayers(conn: DuckDBConnection, layers: readonly Judged[], fields: readonly (string | null)[] = []): Promise<boolean> {
  if (namesClock(layers, fields) || recordedInputs(conn).catalogue) return false;
  try {
    for (const { sql } of layers) if (!await verdictOn(conn, sql)) return false;
    return true;
  } catch { return false; }
}

/** The same as far as it is known without asking the engine: no where a text
 * was not judged yet, or since the server started. */
export function knownSettled(layers: readonly Judged[], fields: readonly (string | null)[] = []): boolean {
  return !namesClock(layers, fields) && layers.every(({ sql }) => verdicts.get(sql) === true);
}

/** Tests reset shared state. */
export function forgetVerdicts(): void { verdicts.clear(); }
export function verdictsForTests(): string[] { return [...verdicts.keys()]; }

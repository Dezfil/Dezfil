import { firstName } from "@/lib/first-name";
import type { TableListing } from "../../api";
import { resultIsMappable } from "../../query-promote";
import type { QueryResult } from "../../query-types";
import { tableReference } from "../../sql/sql-draft";

/** Case-insensitive substring filter over table names.
 * The listing's server order — newest tables first — is preserved; this
 * never re-sorts. */
export function filterTables(
  tables: TableListing[],
  query: string,
): TableListing[] {
  const q = query.trim().toLowerCase();
  if (q === "") return tables;
  return tables.filter((t) => t.name.toLowerCase().includes(q));
}

/** The layer's name in the window, and whether a person wrote it. */
export interface LayerName {
  text: string;
  typed: boolean;
}
export const NO_NAME: LayerName = { text: "", typed: false };

/** What a person makes of the field. Emptied, it is the picked table's again. */
export const typeName = (text: string): LayerName => ({ text, typed: text.trim() !== "" });

/** Escape in the field: the name from before the typing, which goes on
 * following the picked table where it did. */
export const nameBefore = (old: string, auto: string | null): LayerName => (old === auto ? { text: old, typed: false } : typeName(old));

/** The name follows the table picked, by the readable name that `layerNameFor`
 * gives it, until a person types one. A typed name stays, also where it reads
 * the same as a table's. */
export const followName = (name: LayerName, auto: string): LayerName => (name.typed ? name : { text: auto, typed: false });

/**
 * A dataset as the map's SQL types it: a dataset of the map's SQL home by
 * its plain name, anyone else's with their SQL name, `<sql name>.<name>`,
 * one's own included when the map is someone else's. Without a known home
 * (no map), as the reader's own console types it.
 */
export function typedInHome(
  t: { name: string; qualifiedName: string; owner?: { sqlName: string } },
  home: string | null,
): string {
  if (home === null) return t.qualifiedName;
  return t.owner && t.owner.sqlName !== home ? `${t.owner.sqlName}.${t.name}` : t.name;
}

/** Whose datasets have plain names in a map's SQL, and what one's own start
 * with there. */
export interface HomeLine {
  /** The map owner's first name, or the SQL name of whoever else it is. */
  whose: string;
  /** `whose` is a SQL name, and is set as one. */
  asTyped: boolean;
  /** One's own SQL name with its dot. */
  mine: string;
}

/**
 * The one line under the catalogue's scope while the names in the map's SQL
 * are somebody else's: one's own datasets need one's SQL name there, which is
 * the surprise it names. That goes by the map's SQL home and not by who owns
 * the map, since a map that was handed over keeps its home: its new owner
 * needs the line on their own map, and the one who gave it away does not.
 */
export function homeLine(
  home: string | null,
  owner: { name: string; sqlName: string } | null,
  me: string | null,
): HomeLine | null {
  if (home === null || me === null || home === me) return null;
  const owners = owner?.sqlName === home;
  return { whose: owners ? firstName(owner.name) : home, asTyped: !owners, mine: `${me}.` };
}

/** The SQL a table pick compiles to — one definition, shared by the
 * create call, the footer disclosure, and the table-to-SQL carry, so
 * the stated query and the stored query cannot drift. The typed name is
 * written as the engine reads it back: a part that is a keyword is quoted. */
export function impliedQuery(table: string): string {
  return `SELECT * FROM ${tableReference(table)}`;
}

/** The preview's request: the SQL as typed, evaluated in the map's SQL
 * home (the context the saved layer is read in), so the layer saved is the
 * query that was previewed, whoever's map it is. */
export function previewRequest(sql: string, mapId?: string): { sql: string; writtenIn?: { kind: "map"; id: string } } {
  return mapId ? { sql, writtenIn: { kind: "map", id: mapId } } : { sql };
}

/** The table-to-SQL carry (spec decision 4), under an ownership rule as the
 * name has one: seed only while the draft is blank or still a
 * previous automatic seed — never over the user's own SQL. */
export function followSeed(
  draft: string,
  previousSeed: string | null,
  pickedTable: string | null,
): string {
  if (pickedTable === null) return draft;
  return draft === "" || draft === previousSeed
    ? impliedQuery(pickedTable)
    : draft;
}

/* ---------------- preview fencing (spec decisions 5/7) ---------------- */

export interface PreviewSettled {
  seq: number;
  /** The exact text that ran — currency is judged against this. */
  sql: string;
  result: QueryResult | null;
  error: string | null;
  /** The server said that the text itself is wrong, and not what it read or
   * how busy it was. */
  queryAtFault?: boolean;
  /** The note about the failure was closed. What the run said still holds. */
  dismissed?: boolean;
  ms: number | null;
}

export interface PreviewState {
  /** Last issued run id; anything settling under an older id is stale. */
  seq: number;
  running: boolean;
  settled: PreviewSettled | null;
}

export const IDLE_PREVIEW: PreviewState = {
  seq: 0,
  running: false,
  settled: null,
};

/** Issue a new run: bumps the fence so every earlier in-flight response
 * becomes stale, whatever order the network returns them in. */
export function beginPreview(state: PreviewState): [PreviewState, number] {
  const seq = state.seq + 1;
  return [{ ...state, seq, running: true }, seq];
}

/** Settle a run. A response carrying an old fence is dropped whole —
 * a slower superseded run can never replace a newer result (criterion
 * 11). */
export function settlePreview(
  state: PreviewState,
  settled: PreviewSettled,
): PreviewState {
  if (settled.seq !== state.seq) return state;
  return { seq: state.seq, running: false, settled };
}

/** What the result panel may claim: a settled result is
 * `current` only while the draft still equals the text that ran;
 * editing afterwards demotes it to `stale` — shown, but marked no
 * longer current. */
export function previewCurrency(
  state: PreviewState,
  draft: string,
): "none" | "current" | "stale" {
  if (state.settled === null || state.settled.result === null) {
    return state.settled?.error ? "current" : "none";
  }
  return state.settled.sql === draft ? "current" : "stale";
}

/** Close the note about a failed run. The run stays known, since the text it
 * was about is no better for it. */
export function dismissFailure(state: PreviewState): PreviewState {
  return state.settled === null || state.settled.error === null
    ? state
    : { ...state, settled: { ...state.settled, dismissed: true } };
}

export const NO_GEOMETRY = "No geometry column";
export const FIX_THE_QUERY = "Fix the query first";

/**
 * Why the text in the editor cannot become a layer, as far as its own run
 * showed, or null where it may be tried: another text, nothing run yet, or a
 * failure that says nothing about the text, such as a time limit.
 */
export function commitBlock(state: PreviewState, draft: string): string | null {
  const settled = state.settled;
  if (settled === null || settled.sql !== draft) return null;
  if (settled.result !== null) return resultIsMappable(settled.result) ? null : NO_GEOMETRY;
  return settled.queryAtFault ? FIX_THE_QUERY : null;
}

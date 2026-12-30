import { UNKNOWN_TABLE_MESSAGE } from "@/lib/query/engine-words";
import type { TableListing } from "../api";
import type { SqlPosition } from "../sql-editor-extensions";
import { identifierFor, tableReference } from "./sql-draft";
import { writtenNames, type WrittenTable } from "./written-tables";

/**
 * Which table a failed query could not find, and what may have been meant.
 *
 * The server says only that a table is unknown, whoever asks and whether it
 * exists or not. This adds what the person has in front of them already: the
 * word in their own SQL and the names in their own Sources. Pure.
 */
export type MissingTable = {
  /** The name as it was typed, without quotes. */
  written: string;
  /** The same as the engine reads it, by which the editor finds it again. */
  key: string;
  /** Where it stands in the SQL that ran. */
  at: SqlPosition;
} & (
  | { is: "close"; names: string[] }
  | { is: "theirs"; owner: string; name: string }
  | { is: "several"; example: string }
  | { is: "none" }
  /** It stands in Sources, and still could not be read. */
  | { is: "unread" }
);

/** Letters that may be wrong in a name of this length. */
const allowed = (length: number) => (length < 4 ? 0 : length < 8 ? 1 : length < 14 ? 2 : 3);

/** How many letters are wrong, too many or missing, two changed places
 * counting as one. */
export function wrongLetters(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = last;
    last = row;
  }
  return last[b.length];
}

/** A name, and every beginning of it that ends before an underscore. */
const beginnings = (name: string) => [name, ...[...name.matchAll(/_/g)].map((m) => name.slice(0, m.index)).filter((part) => part.length > 2)];

/** The names nearest to what was typed: the fewest wrong letters, then a
 * whole name before the beginning of a longer one, then one's own. */
function nearest(key: string, tables: readonly TableListing[]): string[] {
  const dot = key.indexOf(".");
  const typed = key.slice(dot + 1);
  const owner = dot < 0 ? null : key.slice(0, dot);
  const found: { rank: number; name: string }[] = [];
  for (const table of tables) {
    const name = table.name.toLowerCase();
    const theirs = table.qualifiedName !== table.name;
    // Another owner's name in front, with the same table behind it, is one
    // slip however many letters of the owner's name are wrong.
    const slip = owner === null || (theirs && table.owner.sqlName === owner) ? 0 : 1;
    beginnings(name).forEach((part, i) => {
      const wrong = wrongLetters(typed, part);
      if (wrong <= allowed(Math.min(typed.length, part.length))) found.push({ rank: (wrong + slip) * 4 + (i ? 2 : 0) + (theirs ? 1 : 0), name: table.qualifiedName });
    });
  }
  const best = Math.min(...found.map((f) => f.rank));
  return [...new Set(found.filter((f) => f.rank === best).map((f) => f.name))];
}

const offsetOf = (sql: string, at: SqlPosition) => sql.split("\n").slice(0, at.line - 1).reduce((n, line) => n + line.length + 1, 0) + at.column - 1;

function positionOf(sql: string, offset: number): SqlPosition {
  const before = sql.slice(0, offset);
  return { line: before.split("\n").length, column: offset - before.lastIndexOf("\n") };
}

/** One's own dataset, when its owner's SQL name is typed before it. */
const own = (key: string, me: string | null) => (me !== null && key.startsWith(`${me}.`) ? key.slice(me.length + 1) : key);

/** What to say of a failed query, or null where the server's sentence is all
 * that is known: another failure, no list of Sources, or no telling which of
 * the names was meant. */
export function missingTable(
  sql: string,
  failure: { code: string; message: string; position?: SqlPosition },
  tables: readonly TableListing[] | null,
  me: string | null,
): MissingTable | null {
  if (failure.message !== UNKNOWN_TABLE_MESSAGE || tables === null) return null;
  const { tables: written, hidden } = writtenNames(sql);
  const known = new Set(tables.map((t) => t.qualifiedName.toLowerCase()));
  const listed = (t: WrittenTable) => known.has(own(t.key, me));
  let which: WrittenTable | undefined;
  if (failure.position) {
    const offset = offsetOf(sql, failure.position);
    which = written.find((t) => t.from <= offset && offset < t.to);
  } else if (!hidden) {
    const unknown = written.filter((t) => !listed(t));
    // Nothing is unknown: then the one table there is could not be read.
    const left = unknown.length ? unknown : written;
    if (new Set(left.map((t) => own(t.key, me))).size === 1) which = left[0];
  }
  if (!which) return null;
  const said = { written: which.name, key: which.key, at: positionOf(sql, which.from) };
  if (listed(which)) return { ...said, is: "unread" };
  const key = own(which.key, me);
  const same = key.includes(".") ? [] : tables.filter((t) => t.qualifiedName !== t.name && t.name.toLowerCase() === key);
  if (same.length === 1) return { ...said, is: "theirs", owner: same[0].owner.name, name: same[0].qualifiedName };
  if (same.length > 1) return { ...said, is: "several", example: same[0].qualifiedName };
  const names = nearest(key, tables);
  return names.length === 1 || names.length === 2 ? { ...said, is: "close", names } : { ...said, is: "none" };
}

/** The one name that the button puts in, where there is one. */
export function nameToUse(missing: MissingTable): string | null {
  if (missing.is === "theirs") return missing.name;
  return missing.is === "close" && missing.names.length === 1 ? missing.names[0] : null;
}

/**
 * The SQL with another table in the place of a wrong name: wherever it stands
 * as a table and, in the same statement, in front of a column. There it goes
 * by the table's own name without its owner, unless the query gave it another
 * one. `from` and `to` are where the first one stands then. Null when the
 * wrong name is not there.
 */
export function withTableName(sql: string, key: string, name: string): { text: string; from: number; to: number } | null {
  const { tables, dotted } = writtenNames(sql);
  const uses = tables.filter((t) => t.key === key);
  if (uses.length === 0) return null;
  const edits = uses.map((t) => ({ from: t.from, to: t.to, put: tableReference(name) }));
  const plain = new Set(uses.filter((t) => !t.renamed).map((t) => t.statement));
  const short = identifierFor(name.slice(name.indexOf(".") + 1));
  const typed = key.split(".");
  for (const { statement, parts, spans } of dotted) {
    if (!plain.has(statement)) continue;
    // `ada.roads.name`, or `roads.name` for the same table.
    const front = [typed, typed.slice(-1)].find((f) => parts.length > f.length && f.every((part, i) => part === parts[i].toLowerCase()));
    if (front) edits.push({ from: spans[0].from, to: spans[front.length - 1].to, put: short });
  }
  edits.sort((a, b) => a.from - b.from);
  let text = "";
  let at = 0;
  let first = { from: 0, to: 0 };
  for (const edit of edits) {
    text += sql.slice(at, edit.from);
    if (edit.from === uses[0].from) first = { from: text.length, to: text.length + edit.put.length };
    text += edit.put;
    at = edit.to;
  }
  return { text: text + sql.slice(at), ...first };
}

/** Where the query that ran stands in the editor's text now: where it stood
 * when it ran, or wherever it stands once. Null when it was changed since. */
export function placeOf(draft: string, ran: string, stood: number): number | null {
  if (draft.startsWith(ran, stood)) return stood;
  const at = draft.indexOf(ran);
  return at >= 0 && draft.indexOf(ran, at + 1) < 0 ? at : null;
}

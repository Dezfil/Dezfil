import { UNKNOWN_TABLE_MESSAGE } from "@/lib/query/engine-words";
import type { TableListing } from "../api";
import type { SqlPosition } from "../sql-editor-extensions";
import { classifyReference } from "@/lib/query/reference-forms";
import { identifierFor, tableReference } from "./sql-draft";
import { statementsOf, writtenNames, type Dotted, type WrittenTable } from "./written-tables";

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

/** How many parts at the front of a dotted name are this table, 0 for none:
 * two in `ada.roads.name` and `main.roads.name`, one in `roads.name`. What a
 * name means is said by the nearest query that has it, so that `roads.name`
 * in `EXISTS (SELECT 1 FROM parks roads WHERE roads.name = …)` is the park's. */
function frontOf({ parts, star, scope }: Dotted, key: string): number {
  const short = key.slice(key.lastIndexOf(".") + 1);
  let near: Dotted["scope"] | null = scope;
  while (near && !near.names.has(short)) near = near.above;
  const called = near?.names.get(short) ?? [];
  for (let n = star ? parts.length : parts.length - 1; n > 0; n--) {
    const form = classifyReference(parts.slice(0, n));
    if (n === 1 && parts[0].toLowerCase() === short) return called.length > 0 && called.every((of) => of === key) ? 1 : 0;
    if (form.form !== "engine" && (form.form === "plain" ? form.name : `${form.qualifier}.${form.name}`) === key) return called.includes(key) ? n : 0;
  }
  return 0;
}

/**
 * The SQL with another table in the place of a wrong name: wherever it stands
 * as a table and, where the query calls it by that name, in front of a
 * column. There it goes by the table's own name without its owner. `from` and
 * `to` are where the first one stands then. Null when the wrong name is not
 * there.
 */
export function withTableName(sql: string, key: string, name: string): { text: string; from: number; to: number } | null {
  const { tables, dotted } = writtenNames(sql);
  const uses = tables.filter((t) => t.key === key);
  if (uses.length === 0) return null;
  const edits = uses.map((t) => ({ from: t.from, to: t.to, put: tableReference(name) }));
  const short = identifierFor(name.slice(name.indexOf(".") + 1));
  for (const one of dotted) {
    const front = frontOf(one, key);
    if (front > 0) edits.push({ from: one.spans[0].from, to: one.spans[front - 1].to, put: short });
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

/** A query that ran, and the editor's text around it at that time. */
export interface Ran {
  sql: string;
  /** Where it stood in `doc`. */
  from: number;
  doc: string;
}

/** The text that was sent, as it stood in the editor. One that did not come
 * from there stands alone. */
export const ranIn = (doc: string, sql: string, from: number): Ran => (doc.startsWith(sql, from) ? { sql, from, doc } : { sql, from: 0, doc: sql });

/** Where the query that ran stands in the editor's text now: where it stood
 * when it ran, or wherever it stands once. Null when it was changed since:
 * when a letter of its statement is another one, something was added to the
 * statement, or it is a comment now. */
export function placeOf(draft: string, { sql, from, doc }: Ran): number | null {
  if (draft === doc) return from;
  const within = (all: { from: number; to: number }[], begin: number, end: number) => all.filter((s) => s.from < end && s.to > begin);
  const ran = within(statementsOf(doc), from, from + sql.length);
  // What ran was a part of a comment, say: only the same text is sure.
  if (ran.length === 0) return null;
  const begin = Math.min(from, ran[0].from);
  const block = doc.slice(begin, Math.max(from + sql.length, ran[ran.length - 1].to));
  const now = statementsOf(draft);
  const places: number[] = [];
  for (let at = draft.indexOf(block); at >= 0; at = draft.indexOf(block, at + 1)) {
    const there = within(now, at, at + block.length);
    if (there.length === ran.length && there.every((s, i) => s.from - at === ran[i].from - begin && s.to - at === ran[i].to - begin)) places.push(at);
  }
  const place = places.includes(begin) ? begin : places.length === 1 ? places[0] : null;
  return place === null ? null : place + from - begin;
}

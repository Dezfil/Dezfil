import { columnTypeWords } from "@/lib/column-type-words";
import { splitEngineWords } from "./engine-words";

/**
 * The database's diagnosis of a query, said for a person.
 *
 * The engine names what it stumbled over in its own terms: a clause, a type,
 * a cast. This reads the diagnoses a person runs into while writing a query
 * or setting up a step, and says each in one sentence with what helps. One it
 * does not know gives null, and whoever asks says that it failed and leaves
 * the rest to the engine's own words: a guess at them would claim more than
 * is known. Pure, so that the server and every screen say the same.
 */
export interface Plain {
  /** What is wrong. */
  wrong: string;
  /** What to do about it. */
  helps: string;
}

/** The engine's names for a kind of value inside itself, by its SQL name. */
const INSIDE: readonly [RegExp, string][] = [
  [/^INTEGER_LITERAL$/, "INTEGER"],
  [/^STRING_LITERAL$/, "VARCHAR"],
  [/^U?INT(?:8|16|32|64|128)$/, "INTEGER"],
  [/^BOOL$/, "BOOLEAN"],
  [/^VARCHAR\[.*$/, "VARCHAR[]"],
];
const KINDS: Record<string, string> = {
  Text: "text", "Whole number": "a whole number", Decimal: "a number", "Yes or no": "true or false",
  Date: "a date", Time: "a time", "Date and time": "a date and time", List: "a list", Geometry: "a shape", INTERVAL: "a length of time",
};
/** A kind of value inside a sentence, or null for one no plain word fits. */
export function kindInWords(type: string): string | null {
  const named = INSIDE.find(([pattern]) => pattern.test(type.trim()))?.[1] ?? type.trim();
  const words = columnTypeWords(named);
  return KINDS[words.startsWith("Geometry") ? "Geometry" : words] ?? null;
}

const CHECK = "Check how it is written.";
/** A piece of a query or of the data, short enough for a sentence. */
function shown(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > 60 ? `${one.slice(0, 60)}…` : one;
}
const or = (names: readonly string[]) => names.map((name) => `“${name}”`).join(" or ");

/** A name in a diagnosis, whose own quotes stand twice. */
const NAME = `"((?:[^"]|"")+)"`;
const unquoted = (name: string) => name.replace(/""/g, '"');
const MISSING: readonly { pattern: RegExp; wrong: (column: string, table: string) => string; text?: boolean }[] = [
  { pattern: new RegExp(`^(?:Referenced column|Column) ${NAME} (?:in \\w+ list )?not found in (?:the )?FROM clause`, "i"), wrong: (column) => `There is no column called “${column}” in what this query reads.`, text: true },
  { pattern: new RegExp(`^(?:Table|Values list) ${NAME} does not have a column named ${NAME}`, "i"), wrong: (table, column) => `“${table}” has no column called “${column}”.` },
  { pattern: new RegExp(`^Column ${NAME} does not exist on (?:left|right) side of join`, "i"), wrong: (column) => `The tables that are joined do not both have a column called “${column}”.` },
];
const bare = (engine: string) => engine.replace(/^[A-Z][\w ]* Error: /, "").trim();

/** The column that a diagnosis says is not there, or null for another one. */
export function missingColumn(engine: string): string | null {
  const said = bare(engine);
  for (const { pattern } of MISSING) {
    const match = pattern.exec(said);
    if (match) return unquoted(match[2] ?? match[1]);
  }
  return null;
}

const NO_DATE = "Write it like 2026-12-31.";
const DIAGNOSES: readonly [RegExp, (...parts: string[]) => Plain][] = [
  [new RegExp(`^Referenced column ${NAME} was not found because the FROM clause is missing`, "i"), (column) => ({
    wrong: `There is no column called “${unquoted(column)}”, because the query reads no table.`, helps: "Add FROM and the name of a table." })],
  [new RegExp(`^Referenced table ${NAME} not found`, "i"), (table) => ({
    wrong: `The query uses “${unquoted(table)}”, but does not read a table with that name.`, helps: "Add it after FROM or JOIN, or check how it is written." })],
  [new RegExp(`^Ambiguous reference to column name ${NAME}`, "i"), (column) => ({
    wrong: `More than one table here has a column called “${unquoted(column)}”.`, helps: "Write the table’s name and a point before it." })],
  [new RegExp(`^Ambiguous reference to table ${NAME}`, "i"), (table) => ({
    wrong: `The query reads two tables under the name “${unquoted(table)}”.`, helps: "Give one of them another name with AS." })],
  [new RegExp(`^column ${NAME} must appear in the GROUP BY clause`, "i"), (column) => ({
    wrong: `The query puts rows into groups, but “${unquoted(column)}” has a value for each row.`, helps: `Add it to GROUP BY, or summarize it, for example with count(${unquoted(column)}).` })],
  [/^WHERE clause cannot contain aggregates/i, () => ({
    wrong: "WHERE looks at one row at a time, so it cannot use a summary such as count() or max().", helps: "Put that condition after GROUP BY, with HAVING." })],
  [/^Cannot compare values of type (.+?) and type (.+?) - an explicit cast is required/i, (one, other) => {
    const kinds = [kindInWords(one), kindInWords(other)];
    return {
      wrong: kinds[0] && kinds[1] && kinds[0] !== kinds[1] ? `The query compares ${kinds[0]} with ${kinds[1]}.` : "The query compares two kinds of value that do not go together.",
      helps: "Compare values of the same kind, or change one of them with CAST." };
  }],
  [/^(?:[\w ]*)Function with name "?([^\s"]+)"? does not exist/i, (name) => ({ wrong: `There is no function called “${name}”.`, helps: CHECK })],
  [/^No function matches the given name and argument types '([^'(]+)\(([^']*)\)'/i, (name, given) => {
    const kind = given.includes(",") || given === "" ? null : kindInWords(given);
    return kind && kind !== "a shape"
      ? { wrong: `“${name}” does not work with ${kind}.`, helps: "Give it another column, or change the kind of the values with CAST." }
      : { wrong: `“${name}” does not work with what it is given here.`, helps: "Check how many values it takes and of what kind." };
  }],
  [/^syntax error at or near "([\s\S]*)"/i, (token) => ({
    wrong: `The query cannot be read at “${shown(token)}”.`, helps: "Look there and just before it for a misspelled word, or for something that is missing." })],
  [/^syntax error at end of input/i, () => ({ wrong: "The query stops before it is complete.", helps: "Look at its end for what is missing." })],
  [/^unterminated (?:string literal|quoted (?:string|identifier))/i, () => ({ wrong: "A quote in the query is opened and never closed.", helps: "Add the quote where the text or the name ends." })],
  [/^Could not convert string (?:'([\s\S]*)'|"([\s\S]*)") to '?([A-Z0-9_()., ]+)/i, (single, double, type) => {
    const kind = kindInWords(type.replace(/ when casting[\s\S]*$/i, ""));
    return { wrong: kind ? `“${shown(single ?? double)}” cannot be read as ${kind}.` : `“${shown(single ?? double)}” is not of the kind that is needed here.`,
      helps: "Change or leave out such values. TRY_CAST in the place of CAST leaves them empty." };
  }],
  [/^invalid date field format: "([\s\S]*?)", expected/i, (value) => ({ wrong: `“${shown(value)}” cannot be read as a date.`, helps: NO_DATE })],
  [/^invalid timestamp field format: "([\s\S]*?)", expected/i, (value) => ({ wrong: `“${shown(value)}” cannot be read as a date and time.`, helps: "Write it like 2026-12-31 14:30:00." })],
];

/** A diagnosis for a person, with the names that may have been meant for a
 * column that is not there. Null for one that has no words here. */
export function plainEngine(engine: string, closest: readonly string[] = []): Plain | null {
  const said = bare(engine);
  for (const { pattern, wrong, text } of MISSING) {
    const match = pattern.exec(said);
    if (!match) continue;
    const column = unquoted(match[2] ?? match[1]);
    return {
      wrong: wrong(unquoted(match[1]), column),
      helps: closest.length > 0 ? `Did you mean ${or(closest)}?` : text ? `${CHECK} If you mean the text, put it in single quotes: '${shown(column).replace(/'/g, "''")}'.` : CHECK,
    };
  }
  for (const [pattern, say] of DIAGNOSES) {
    const match = pattern.exec(said);
    if (match) return say(...match.slice(1));
  }
  return null;
}

/** What stands for a diagnosis that has no words here. */
const NOT_RUN = "The query could not be run.";

/** A failure message in its two parts. */
export interface Said {
  /** What is in sight. It never speaks of the detail: a line, a tile and a
   * title have no place for one. */
  message: string;
  /** The engine's words, which are for whoever opens them. */
  detail: string | null;
}

/** The parts of a failure message. A sentence the app wrote before the
 * engine's words stands; where there is none, one is made here. */
export function saidOf(message: string, closest: readonly string[] = []): Said {
  const { lead, engine } = splitEngineWords(message);
  if (engine === null) return { message, detail: null };
  if (lead.trim()) return { message: lead.trim(), detail: engine };
  const plain = plainEngine(engine, closest);
  return { message: plain ? `${plain.wrong} ${plain.helps}` : NOT_RUN, detail: engine };
}

/** The sentence as it stands over the engine's words, for a note that shows
 * them: one that says nothing of the case points to them. */
export const overDetail = (message: string): string =>
  message === NOT_RUN ? `${NOT_RUN} Technical detail has the database’s own words for it.` : message;

/** The same in one text, for what is kept or passed on as a text: the
 * sentence, then the engine's words. Said once more it stays as it is. */
export function inPlainWords(message: string, closest?: readonly string[]): string {
  const said = saidOf(message, closest);
  return said.detail === null ? message : `${said.message} ${said.detail}`;
}

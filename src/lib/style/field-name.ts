import { AGG_COUNT, AGG_VALUE, isAggregated, type Aggregate, type LayerViz } from "../viz";

/**
 * A column's name written as words, for the places where a map or a chart
 * shows one that nobody named: "occurred_at" reads "Occurred at". The words
 * are only for showing. Whatever finds, compares, formats or saves by a
 * column goes on with its own name, which every model keeps beside them.
 */

/** Letters of any script, the marks and the joiners that belong to them,
 * digits, "_" and "-". A name with any other sign was written with care. */
const PLAIN = /^[\p{L}\p{M}\u200c\u200d\p{Nd}_-]+$/u;

/** A small letter before a capital: where one word ends in "occurredAt". */
const WORD_END = /(\p{Ll}\p{M}*)(?=\p{Lu})/gu;

/** A word that begins with a single capital: "At", but neither "ISO" nor
 * "ISOCode". */
const CAPITALIZED = /^\p{Lu}\p{M}*(?![\p{M}\p{Lu}]).*\p{Ll}/u;

/** Short names that are written in capitals. No other word is guessed. */
const IN_CAPITALS = new Set(["id", "utc", "url", "osm", "iata", "iso"]);

/** Georgian has capitals for whole lines only, never to begin a word. */
const NO_FIRST_CAPITAL = /^\p{Script=Georgian}/u;

/** "_" and "-" as spaces: several are one, and none is left at the ends. */
export function spaced(name: string): string {
  return name.replace(/[_-]+/g, " ").trim();
}

/** A word with its first letter in the other case, by the same rule for every
 * reader's language and only where it stays one letter: "ß" does not. */
function firstLetter(word: string, turn: "toUpperCase" | "toLowerCase"): string {
  const [first = ""] = word;
  const turned = first[turn]();
  return [...turned].length === 1 ? turned + word.slice(first.length) : word;
}

const inCapitals = (word: string) => (IN_CAPITALS.has(word.toLowerCase()) ? word.toUpperCase() : word);

/** The words of one piece between two spaces. */
function wordsOf(piece: string): string[] {
  const [first, ...more] = piece.replace(WORD_END, "$1 ").split(" ");
  return [first, ...more.map((word) => (CAPITALIZED.test(word) ? firstLetter(word, "toLowerCase") : word))].map(inCapitals);
}

/** A column's name as words. `inside` a sentence the first letter stays as
 * the name has it: "By depth class". */
export function columnWords(name: string, inside = false): string {
  if (!PLAIN.test(name)) return name;
  const words = spaced(name).split(" ").flatMap(wordsOf).join(" ");
  if (words === "") return name;
  return inside || NO_FIRST_CAPITAL.test(words) ? words : firstLetter(words, "toUpperCase");
}

const COUNTED = { sum: "sum of", avg: "average of", min: "lowest", max: "highest" } as const;

/** What a cell, a cluster, a height or a number counts, as words. `column`
 * says how the counted column is written. */
export function countedWords(
  counts: Aggregate,
  inside = false,
  column: (name: string) => string = (name) => columnWords(name, true),
): string {
  const words = counts.fn === "count" ? "count" : `${COUNTED[counts.fn]} ${column(counts.attribute)}`;
  return inside ? words : firstLetter(words, "toUpperCase");
}

/** What a field of a cell counts. Cells hold only columns that the app made,
 * and in every other layer the same names are columns like any. */
export function cellCounts(viz: LayerViz | undefined, field: string): Aggregate | undefined {
  if (!viz || !isAggregated(viz)) return undefined;
  if (field === AGG_VALUE) return viz.aggregate;
  return field === AGG_COUNT ? { fn: "count" } : undefined;
}

/** One line of a legend, a pop-up, a hint or a sentence: a column, or what
 * the app counts under a name of its own. */
export interface NamedField {
  name: string;
  counts?: Aggregate;
}

/** Those of the names that read the same as a different one. */
function alike(pairs: readonly (readonly [name: string, words: string])[]): Set<string> {
  const readers = new Map<string, string>();
  const found = new Set<string>();
  for (const [name, words] of pairs) {
    // "é" is one sign or a letter with a mark, and looks the same.
    const seen = words.normalize("NFC");
    const other = readers.get(seen);
    if (other === undefined) readers.set(seen, name);
    else if (other !== name) found.add(name).add(other);
  }
  return found;
}

/**
 * The words of fields that stand in one list, by their names. Two that would
 * read the same both keep their own names: two equal lines say less than an
 * underscore does.
 */
export function wordsTogether(fields: readonly NamedField[], inside = false): (name: string) => string {
  const columns = fields.flatMap(({ name, counts }) =>
    counts === undefined ? [name] : counts.fn === "count" ? [] : [counts.attribute]);
  const own = alike(columns.map((name) => [name, columnWords(name)]));
  const column = (name: string, within: boolean) => (own.has(name) ? name : columnWords(name, within));
  const pairs = fields.map(({ name, counts }) =>
    [name, counts === undefined ? column(name, inside) : countedWords(counts, inside, (counted) => column(counted, true))] as const);
  // A cell counted by its rows holds the same count twice.
  const twice = alike(pairs);
  const words = new Map(pairs.map(([name, said]) => [name, twice.has(name) ? name : said]));
  return (name) => words.get(name) ?? name;
}

import { firstLines, type CsvReading } from "./csv-reading";

/**
 * What the import of a CSV has to say, though it went through. The reader
 * settles on whatever fits a file best, and a damaged one still fits
 * something: one column with each line as its value, or the last lines alone.
 */

export const ONE_COLUMN =
  "its lines look like several columns but came as one: check it for rows of different lengths and for quotes that are not closed";

/** How many of the separators a line has outside of quotes and brackets. A
 * comma before a space belongs to a sentence. */
function separators(line: string, separator: string): number {
  const count = (nested: boolean) => {
    let found = 0, depth = 0, quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (nested && c === '"') quoted = !quoted;
      else if (quoted) continue;
      else if (nested && "([{".includes(c)) depth++;
      else if (nested && ")]}".includes(c)) depth--;
      else if (depth <= 0 && c === separator && !(c === "," && line[i + 1] === " ")) found++;
    }
    // One that is not closed closes nothing.
    return quoted || depth !== 0 ? null : found;
  };
  return count(true) ?? count(false)!;
}

/** The first line names the columns, or is the first row. A file of one
 * column can hold lists or numbers with commas under a name without any, so
 * the first line has to have the separator, and most of the others too. */
function looksLikeSeveral(lines: readonly string[]): boolean {
  const [first, ...others] = lines.filter((line) => line.trim() !== "");
  if (first === undefined || !others.length) return false;
  return [",", ";", "\t", "|"].some((separator) => separators(first, separator) > 0
    && others.filter((line) => separators(line, separator) > 0).length * 2 >= others.length);
}

export async function csvWarnings(sourcePath: string, { columns, leftOut }: CsvReading): Promise<string[]> {
  if (columns.length > 1 && leftOut === 0) return [];
  const lines = await firstLines(sourcePath);
  const lost = leftOut - lines.slice(0, leftOut).filter((line) => line.trim() === "").length;
  return [
    ...(columns.length === 1 && looksLikeSeveral(lines) ? [ONE_COLUMN] : []),
    ...(lost === 1 ? ["its first line is left out, because it does not fit the rest"] : []),
    ...(lost > 1 ? [`its first ${lost.toLocaleString("en-US")} lines are left out, because they do not fit the rest`] : []),
  ];
}

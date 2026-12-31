import { firstLines, separatorNamedIn, type CsvReading } from "./csv-reading";

/**
 * What the import of a CSV has to say, though it went through. The reader
 * settles on whatever fits a file best, and a damaged one still fits
 * something: one column with each line as its value, or the last lines alone.
 */

export const ONE_COLUMN =
  "its lines look like several columns but came as one: check it for rows of different lengths and for quotes that are not closed";

const SEPARATORS = [",", ";", "\t", "|"];

/** The lines as rows: a text between quotes can go on over several of them.
 * The last row is left out where it is not whole. */
function rowsOf(lines: readonly string[]): string[] {
  const rows: string[] = [];
  let row = "", open = false;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      if (line[i] !== '"') continue;
      if (!open) open = i === 0 || SEPARATORS.includes(line[i - 1]);
      else if (line[i + 1] === '"') i++;
      else open = false;
    }
    row += line;
    if (open) { row += " "; continue; }
    rows.push(row);
    row = "";
  }
  return rows;
}

/** How many of the separators a row has outside of quotes and brackets, which
 * count only where each is closed. A comma before a space belongs to a
 * sentence. */
function separators(row: string, separator: string): number {
  const count = (quotes: boolean, brackets: boolean) => {
    let found = 0, depth = 0, quoted = false;
    for (let i = 0; i < row.length; i++) {
      const c = row[i];
      if (quotes && c === '"') quoted = !quoted;
      else if (quoted) continue;
      else if (brackets && "([{".includes(c)) depth++;
      else if (brackets && ")]}".includes(c)) depth--;
      else if (depth <= 0 && c === separator && !(c === "," && row[i + 1] === " ")) found++;
    }
    return { found, quoted, depth };
  };
  const quotes = !count(true, true).quoted, { found, depth } = count(quotes, true);
  return depth === 0 ? found : count(quotes, false).found;
}

/** The first row can be the names of the columns. A file of one column can
 * hold lists or numbers with commas under a name without any, so the first
 * row has to have the separator, and most of the others too. */
function looksLikeSeveral(rows: readonly string[]): boolean {
  const [first, ...others] = rows.filter((row) => row.trim() !== "");
  if (first === undefined || !others.length) return false;
  return SEPARATORS.some((separator) => separators(first, separator) > 0
    && others.filter((row) => separators(row, separator) > 0).length * 2 >= others.length);
}

export async function csvWarnings(sourcePath: string, { columns, leftOut, quoted }: CsvReading): Promise<string[]> {
  if (columns.length > 1 && leftOut === 0) return [];
  const found = await firstLines(sourcePath);
  // A line that names the separator is no loss, and no row.
  const above = separatorNamedIn(found) === null ? 0 : 1, lines = found.slice(above);
  const lost = lines.slice(0, Math.max(leftOut - above, 0)).filter((line) => line.trim() !== "").length;
  return [
    ...(columns.length === 1 && looksLikeSeveral(quoted ? rowsOf(lines) : lines) ? [ONE_COLUMN] : []),
    ...(lost === 1 ? ["its first line is left out, because it does not fit the rest"] : []),
    ...(lost > 1 ? [`its first ${lost.toLocaleString("en-US")} lines are left out, because they do not fit the rest`] : []),
  ];
}

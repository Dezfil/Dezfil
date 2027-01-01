/**
 * The tables of a reply, read from its lines: a row of headings, the row of
 * dashes under it with as many parts, and the rows after that. Until the
 * dashes have arrived it is no table, and the lines stay as they are.
 */
export type Align = "left" | "center" | "right" | null;
export interface ReplyTable { align: Align[]; head: string[]; rows: string[][] }

const DASHES = /^:?-+:?$/;

/** The parts of a row, between bars that no backslash stands before. */
function cells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

export function tableAt(lines: readonly string[], from: number): { table: ReplyTable; next: number } | null {
  if (!lines[from]?.includes("|") || !lines[from + 1]?.includes("-")) return null;
  const head = cells(lines[from]), under = cells(lines[from + 1]);
  // One heading without a bar around it is a line above a rule.
  if (head.length !== under.length || !under.every((part) => DASHES.test(part)) || !lines[from + 1].includes("|")) return null;
  const align = under.map((part): Align => part.endsWith(":") ? (part.startsWith(":") ? "center" : "right") : part.startsWith(":") ? "left" : null);
  const rows: string[][] = [];
  let next = from + 2;
  for (; next < lines.length && lines[next].includes("|") && lines[next].trim() !== ""; next += 1) {
    const row = cells(lines[next]);
    // A short row is filled up, and what has no heading is left out.
    rows.push(head.map((_, at) => row[at] ?? ""));
  }
  return { table: { align, head, rows }, next };
}

/**
 * The lists of a reply, read from its lines: an item that stands further in
 * than the one above belongs to that one, a line that goes on under an item is
 * part of it, and a gap between two items does not end their list.
 */
export interface ListItem { text: string; lists: ItemList[] }
export interface ItemList {
  ordered: boolean;
  /** The number the first item was given: a list goes on behind a code block. */
  start: number;
  items: ListItem[];
}

const ITEM = /^( *)(?:[-*]|(\d{1,9})[.)]) +(.*)$/;
/** Deeper ones are read as this deep. */
const DEEPEST = 6;
/** An item within one stands at least this much further in. */
const STEP = 2;

const itemOf = (line: string | undefined) => {
  const parts = line === undefined ? null : ITEM.exec(line.replace(/\t/g, "    "));
  return parts && { indent: parts[1].length, number: parts[2] === undefined ? null : Number(parts[2]), text: parts[3] };
};
const listOf = (item: NonNullable<ReturnType<typeof itemOf>>): ItemList => ({ ordered: item.number !== null, start: item.number ?? 1, items: [] });

export const startsList = (line: string) => { const item = itemOf(line); return item !== null && item.indent <= 3; };

/** The list that starts at `from`, and the line after it. */
export function listAt(lines: readonly string[], from: number): { list: ItemList; next: number } {
  const first = itemOf(lines[from])!, list = listOf(first);
  const open = [{ indent: first.indent, list }];
  let next = from;
  for (;;) {
    let at = next;
    while (at < lines.length && lines[at].trim() === "") at += 1;
    const item = itemOf(lines[at]);
    if (!item) {
      const last = open.at(-1)!.list.items.at(-1);
      if (last && at === next && /^(?: {2}|\t)/.test(lines[at] ?? "")) { last.text += ` ${lines[at].trim()}`; next += 1; continue; }
      return { list, next };
    }
    while (open.length > 1 && item.indent < open.at(-1)!.indent) open.pop();
    const holder = open.at(-1)!.list.items.at(-1);
    if (holder && item.indent >= open.at(-1)!.indent + STEP && open.length < DEEPEST) {
      const inner = listOf(item);
      holder.lists.push(inner);
      open.push({ indent: item.indent, list: inner });
    } else if (open.at(-1)!.list.ordered !== (item.number !== null)) {
      // Bullets after numbers, at one depth, are another list.
      if (open.length === 1) return { list, next };
      open.pop();
      const beside = listOf(item);
      open.at(-1)!.list.items.at(-1)!.lists.push(beside);
      open.push({ indent: item.indent, list: beside });
    }
    open.at(-1)!.list.items.push({ text: item.text, lists: [] });
    next = at + 1;
  }
}

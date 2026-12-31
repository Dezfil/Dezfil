import { useState } from "react";

/**
 * Which row is which, in a list whose rows have no name of their own.
 *
 * A row that is taken out moves the ones under it up, and one that is added
 * makes the list as long as it was: neither its place nor the length of the
 * list says that a row is the one that was saved there. So each row keeps a
 * key for as long as it is on the page, and every list that was made here is
 * remembered with its keys until it is the one that is saved.
 */
type Keys = readonly string[];

/** The same for the same rows, however the server puts their settings. */
const textOf = (value: unknown): string => JSON.stringify(value, (_key, held: unknown) =>
  held && typeof held === "object" && !Array.isArray(held)
    ? Object.fromEntries(Object.entries(held).sort(([a], [b]) => (a < b ? -1 : 1))) : held) ?? "";

/** Keys for a list that was not made here: a row that is the same as one of
 * the list beside it is that one, and any other is new. */
function keysFor(rows: readonly unknown[], beside?: { rows: readonly unknown[]; keys: Keys }): Keys {
  const all = textOf(rows), left = beside ? beside.rows.map((row, at) => ({ text: textOf(row), key: beside.keys[at] })) : [];
  return rows.map((row, at) => {
    const same = left.findIndex((each) => each.text === textOf(row));
    return same < 0 ? `${at} of ${all}` : left.splice(same, 1)[0].key;
  });
}

export function useRowKeys<Row>(rows: readonly Row[], accepted: readonly Row[] | null) {
  const [made, setMade] = useState<{ next: number; lists: ReadonlyMap<string, Keys> }>({ next: 0, lists: new Map() });
  const shown = textOf(rows);
  const keys = made.lists.get(shown) ?? keysFor(rows);
  const ours = accepted && (textOf(accepted) === shown ? keys : made.lists.get(textOf(accepted)));
  const saved = accepted && (ours ?? keysFor(accepted, { rows, keys }));

  /** The list as it is about to be, with the place each row had in it before;
   * null for a new one. */
  const move = (next: readonly Row[], from: readonly (number | null)[]) => {
    const moved = from.map((at, index) => (at === null ? `new ${made.next + index}` : keys[at]));
    // Only what is still to be saved is of use: once this list is, or where
    // nothing is saved while it is typed, no older one is.
    const older = accepted && textOf(accepted) !== shown ? made.lists : [];
    const lists = new Map(older).set(shown, keys).set(textOf(next), moved);
    setMade({ next: made.next + from.length, lists });
  };
  return {
    keys,
    /** The row as it was saved last; null for one that never was, undefined
     * where nobody can say. */
    acceptedRow: (index: number): Row | null | undefined => {
      const at = saved ? saved.indexOf(keys[index]) : -1;
      return at >= 0 ? accepted![at] : ours ? null : undefined;
    },
    move,
  };
}

import { counted } from "@/lib/counted";
import { kindWord } from "@/lib/kind-word";
import type { PersonLabel } from "../sharing/people";

/**
 * What the two windows that fill a project say of things that belong to
 * somebody else: whose they are, and that only those people can add them.
 * Pure, so both windows say the same.
 */

/** Under one thing in a list: whose it is, for bold type, and the rest. */
export function onlyTheyAdd(owner: PersonLabel | undefined): { whose: string | null; rest: string } {
  return owner
    ? { whose: owner.name, rest: "’s. Only they can add it to a project." }
    : { whose: null, rest: "Only its owner can add it to a project." };
}

/** Something that would come along if it were the reader's own. */
export interface NotYours {
  kind: "dataset" | "workflow";
  name: string;
  owner?: PersonLabel;
}

/** What stays out of the project, in one line: by its name while it is one
 * thing, by its owner while they have one, and else as other people's. */
export function staysOutLine(items: readonly NotYours[]): string | null {
  if (items.length === 0) return null;
  const [first] = items, { owner } = first;
  if (items.length === 1) {
    return owner
      ? `${owner.name}’s ${first.name} stays out. Only they can add it.`
      : `${first.name} stays out. Only its owner can add it.`;
  }
  const what = counted(items.length, items.every((item) => item.kind === first.kind) ? kindWord(first.kind) : "item");
  return owner && items.every((item) => item.owner?.sqlName === owner.sqlName)
    ? `${what} of ${owner.name} stay out. Only they can add them.`
    : `${what} of other people stay out. Only their owners can add them.`;
}

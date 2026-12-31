import type { Saver } from "./saver";

/**
 * Why a page's document takes no more changes. A refusal says little: that
 * the document moved on, that something the change names is not there for this
 * person, or that they may look but not change. What a refusal leaves open is
 * asked of the document itself.
 */
export type Halt =
  /** Somebody saved a newer version. */
  | { kind: "changed"; part: Part | null }
  /** Something the change names is not there: the document, a part of it or
   * what the change was to use. Until the document has answered, it is not
   * known which. */
  | { kind: "missing"; part: Part | null }
  /** The document is there and this part of it is not. */
  | { kind: "removed"; part: Part; name: string | null; by: Saver }
  /** The document is not there for this person. Whether it was deleted or
   * they were taken out of its project is not said to them. */
  | { kind: "gone" }
  /** They may look at it, but not change it. */
  | { kind: "ended" };

/** A layer of a map or a step of a workflow. */
export interface Part { kind: "layer" | "step"; id: string }

export const CHANGED: Halt = { kind: "changed", part: null };

export const STALE_MESSAGE = "This item has changed. Reload it before trying again.";

/** The part of its document that a write was for, by its address. One that is
 * being brought back is not there yet, so its absence says nothing. */
export function partAt(path: string): Part | null {
  const [, parts, id, act] = /\/(layers|steps)\/([^/?#]+)(?:\/([^/?#]+))?/.exec(path) ?? [];
  return parts && act !== "restore" ? { kind: parts === "layers" ? "layer" : "step", id: decodeURIComponent(id) } : null;
}

const WEIGHT: Record<Halt["kind"], number> = { changed: 0, missing: 1, removed: 2, ended: 3, gone: 4 };
/** Whether what is learned later says more than what is known. */
export const saysMore = (next: Halt, known: Halt | null): boolean => !known || WEIGHT[next.kind] > WEIGHT[known.kind];

/** That a part was removed, and by whom where it can be told. */
export function removedWords({ part, name, by }: Extract<Halt, { kind: "removed" }>): string {
  const what = `${part.kind}${name ? ` “${name}”` : ""}`;
  if (by.kind === "other") return `${by.name} removed the ${what}`;
  return by.kind === "reader" ? `You removed the ${what} somewhere else` : `${name ? "The" : "A"} ${what} was removed`;
}
export const MISSING_WORDS = "Something your change needs is no longer available";

/** Every refusal after the halt, where nothing says more. */
export function haltMessage(halt: Halt | null): string {
  switch (halt?.kind) {
    case "gone": return "This item is no longer available.";
    case "ended": return "You can no longer edit this item. Reload the page to continue.";
    case "removed": return `${removedWords(halt)}. Reload before trying again.`;
    case "missing": return `${MISSING_WORDS}. Reload before trying again.`;
    default: return STALE_MESSAGE;
  }
}

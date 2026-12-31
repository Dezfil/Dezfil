import { MISSING_WORDS, removedWords, type Halt } from "./halt";
import { noLongerAvailable, WAYS_BACK } from "./no-longer-available";
import { saverWords, type DocumentNoun, type Saver } from "./saver";

export interface HaltWords {
  title: string;
  /** What a reload brings, or what to do before leaving. */
  version: string;
  /** The way on: the newest version read in place, the page loaded again so
   * that the server decides what the person may see, or the list the
   * document stood in. */
  way: "here" | "page" | "back";
}

/** What a page says once it can save nothing more: that the document was
 * changed, that a part of it was removed, that it is no longer available, or
 * that the person may no longer change it. */
export function haltWords(halt: Halt, saver: Saver | undefined, noun: DocumentNoun): HaltWords {
  const keep = "Copy what you want to keep.";
  switch (halt.kind) {
    case "gone": return { title: noLongerAvailable(noun), version: keep, way: "back" };
    case "ended": return { title: `You can no longer edit this ${noun}`, version: keep, way: "page" };
    case "removed": return { title: removedWords(halt), version: `You get the ${noun} without it.`, way: "here" };
    case "missing": return { title: MISSING_WORDS, version: "You get the saved version.", way: "here" };
    default: return { ...saverWords(saver ?? { kind: "unknown" }, noun), way: "here" };
  }
}

/** That a change was not made for a newer version of the workflow, and what
 * comes first, where the card with the reload says the rest. */
export const NEWER_VERSION = "There is a newer version of this workflow. Reload it first.";

/** Why a control that would change the document is off. */
export function waitingWords(halt: Halt, saver: Saver | undefined, noun: DocumentNoun): string {
  const { title, way } = haltWords(halt, saver, noun);
  return way === "here" ? `Reload the ${noun} to change it. ${title}.` : `${title}.`;
}

/** The button that goes on, and the question before it where changes are lost. */
export function wayWords(way: HaltWords["way"], noun: DocumentNoun): { go: string; question: string; drop: string } {
  if (way !== "back") return { go: "Reload", question: "Reload and drop your changes?", drop: "Drop my changes and reload" };
  const { back } = WAYS_BACK[noun];
  return { go: back, question: "Leave and drop your changes?", drop: `Drop my changes and ${back[0].toLowerCase()}${back.slice(1)}` };
}

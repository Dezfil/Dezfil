import type { HistoryAvailability } from "@/lib/metadata/history";
import type { HistoryTarget } from "@/lib/history-targets";
import type { DocumentSequence } from "../document-sequence";
import { haltWords } from "../document-states/halt-words";
import type { DocumentNoun, Saver } from "../document-states/saver";
import { blockedWords, offWords, stepWords, type HistoryDirection, type HistoryOff } from "./history-words";

export type { HistoryDirection, HistoryOff } from "./history-words";

export interface SharedHistory extends HistoryAvailability {
  editRevision?: string;
  /** Undefined until it is read, null when there is nothing to take. */
  undoTarget?: HistoryTarget | null;
  redoTarget?: HistoryTarget | null;
  /** An edit was saved and its history is not read yet: neither button works,
   * and each keeps the words it had. */
  waiting?: boolean;
}

/** What Undo takes before anything of the map's history: the last point of an
 * unfinished shape, or a change of a shape that is still on its way. */
export type Drawing = "point" | "shape" | null;

/** What an edit leaves of the history until the new one is read. */
export function awaitingHistory(known: SharedHistory): SharedHistory {
  return { ...known, canUndo: false, canRedo: false, waiting: true };
}

/** Why the page's document stopped taking changes, as far as its sequence of
 * writes knows. Who saved the newer version is not in a refusal: a host that
 * asked for it gives it. */
export function historyOff(sequence: Pick<DocumentSequence, "halted"> | undefined, saver?: Saver, noun: DocumentNoun = "map"): HistoryOff | null {
  const halted = sequence?.halted;
  if (!halted) return null;
  if (halted.kind !== "changed") {
    const { title, way } = haltWords(halted, saver, noun);
    return { kind: way === "here" ? "missing" : "ended", said: title };
  }
  return saver?.kind === "reader" ? { kind: "stale-own" } : { kind: "stale", saver: saver?.kind === "other" ? saver.name : null };
}

/** One of the two buttons: what its hint says, whether it works, and whether
 * the hint offers the shortcut, which a hint that says "off" does not. The
 * reason a step cannot be taken may have changed since it was read, as when
 * somebody took back their own newer change: such a button looks off, and a
 * press on it asks once more, as the keys do. */
export function historyControl(history: SharedHistory, direction: HistoryDirection, { me = null, off = null, saving = false, drawing = null }: {
  /** The reader's SQL name: their own steps are "your". */
  me?: string | null;
  off?: HistoryOff | null;
  /** A save is on its way: the button waits for it and says what it said. */
  saving?: boolean;
  drawing?: Drawing;
} = {}): { action: string; disabled: boolean; offered: boolean; asks?: boolean } {
  const drawn = (undo: string) => direction === "undo" ? { action: undo, disabled: false, offered: true }
    : { action: "Nothing to redo", disabled: true, offered: false };
  if (drawing === "point" && !off) return drawn("Undo the last point");
  if (off) return { action: offWords(direction, off), disabled: true, offered: false };
  if (drawing === "shape" && !saving && !history.waiting) return drawn("Undo your last change to the drawing");
  const target = history[direction === "undo" ? "undoTarget" : "redoTarget"];
  if (target === null) return { action: `Nothing to ${direction}`, disabled: true, offered: false };
  if (target && !target.eligible) return { action: blockedWords(direction, target, me), disabled: true, offered: false, asks: !saving && !history.waiting };
  const ready = !!target && history[direction === "undo" ? "canUndo" : "canRedo"];
  return { action: stepWords(direction, target, me), disabled: saving || !!history.waiting || !ready, offered: true };
}

/** The same for the button's element. */
export const pressable = ({ disabled, asks = false }: { disabled: boolean; asks?: boolean }) =>
  ({ disabled: disabled && !asks, "aria-disabled": asks || undefined });

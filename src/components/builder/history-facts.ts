import type { HistoryDirection } from "./history-words";
import type { SharedHistory } from "./shared-history";
import type { ReadStep } from "./draw/shape-lane";
import { ShownDrawings, type PageShown, type ShownVersion } from "./shown-drawings";
import type { Renders } from "./render-order";

/** What a press of Undo or Redo stands on, noted when it is made. */
export interface Press { round: number; lost: number; page: PageShown }

/**
 * What the page knows of the map's history, and which part of it the person
 * can see. A drawn shape does not move the map's revision, so the revision
 * cannot tell that somebody else, a program or another window has drawn
 * since. A press is only good for a shape as the page shows it: one that this
 * page put there or took away itself, or one of a drawing in the version that
 * is on the map.
 */
export class HistoryFacts {
  facts: SharedHistory = { canUndo: false, canRedo: false };
  /** Counts what was learned. An answer asked for before the last of it is
   * old: a shape leaves the revision as it was, so nothing else would tell. */
  at = 0;
  /** Counts the changes a waiting press did not know of. */
  round = 0;
  readonly drawings = new ShownDrawings();
  /** The steps this page made, undid or redid, and which way each would go
   * back to what the page had before. */
  private own = new Map<string, HistoryDirection>();

  /** The map changed in a way that no waiting press knew of. */
  moved(): void {
    this.round += 1;
  }
  learn(facts: SharedHistory): void {
    this.at += 1;
    this.facts = facts;
  }
  /** A step made on this page, or done again here. */
  made(id: string): void {
    this.own.set(id, "undo");
  }
  /** A step taken back here. */
  undone(id: string): void {
    this.own.set(id, "redo");
  }
  /** Whether going this way only reverses what this page did itself. */
  mine({ id }: ReadStep, direction: HistoryDirection): boolean {
    return this.own.get(id) === direction;
  }
  press(lost: number, renders: Readonly<Renders>): Press {
    return { round: this.round, lost, page: this.drawings.now(renders, this.facts) };
  }
  /** The state of a step's drawing that the person had before them. */
  shown(step: ReadStep, { page }: Press): ShownVersion {
    return this.drawings.version(step, page);
  }
  /** What keeps the next step from being taken as the page stands: its
   * drawing is on its way or could not be drawn, or null where nothing does. */
  awaits(step: ReadStep, direction: HistoryDirection, press: Press): "coming" | "failed" | null {
    const shown = step.scope === "shape" && !this.mine(step, direction) ? this.shown(step, press) : null;
    if (!shown) return null;
    if ("missing" in shown) return shown.missing;
    return shown.until && shown.version !== step.drawing?.version ? "coming" : null;
  }
}

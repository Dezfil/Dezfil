import type { HistoryTarget } from "@/lib/history-targets";
import type { Renders } from "./render-order";
import type { SharedHistory } from "./shared-history";

type Step = HistoryTarget["steps"][number];
/** Per layer, when the newest step was made that its drawing holds. */
type Seen = ReadonlyMap<string, string>;

/** What a press of Undo or Redo stands on, noted when it is made. */
export interface Press { round: number; seen: Seen; lost: number }

/**
 * What the page knows of the map's history, and which part of it the person
 * can see. A drawn shape does not move the map's revision, so the revision
 * cannot tell that somebody else, a program or another window has drawn
 * since. A press is only good for a shape the page shows: one drawn here, or
 * one that was there when its layer was last drawn again.
 */
export class HistoryFacts {
  facts: SharedHistory = { canUndo: false, canRedo: false };
  /** Counts what was learned. An answer asked for before the last of it is
   * old: a shape leaves the revision as it was, so nothing else would tell. */
  at = 0;
  /** Counts the changes a waiting press did not know of. */
  round = 0;
  /** The steps of this page's own shapes that stand. */
  private own = new Set<string>();
  private seen: Seen = new Map();

  /** The map changed in a way that no waiting press knew of. */
  moved(): void {
    this.round += 1;
  }
  learn(facts: SharedHistory): void {
    this.at += 1;
    this.facts = facts;
  }
  /** A shape drawn, moved or deleted on this page, or done again here. */
  made(id: string): void {
    this.own.add(id);
  }
  /** A step taken back here. Somebody else may do it again. */
  undone(id: string): void {
    this.own.delete(id);
  }
  /** The map's layers were drawn again, by answers asked for when this history
   * was here already. Every step up to its next undo stands, so a layer that
   * was drawn shows what they did; one that could not be drawn shows nothing. */
  drawn({ undoTarget }: SharedHistory, answers: Renders): void {
    const newest = undoTarget?.steps[0]?.createdAt ?? "";
    this.seen = new Map(Object.entries(answers).filter(([, { ok }]) => ok).map(([id]) => [id, newest]));
  }
  press(lost: number): Press {
    return { round: this.round, seen: this.seen, lost };
  }
  /** Whether the person could see this step's shape when they pressed. */
  shown({ id, targetId, createdAt }: Step, { seen }: Press): boolean {
    return this.own.has(id) || createdAt <= (seen.get(targetId) ?? "");
  }
}

import type { HistoryTarget } from "@/lib/history-targets";
import type { SharedHistory } from "./shared-history";

type Step = HistoryTarget["steps"][number];

/** What a press of Undo or Redo stands on, noted when it is made. */
export interface Press { round: number; seen: string; lost: number }

/**
 * What the page knows of the map's history, and which part of it the person
 * can see. A drawn shape does not move the map's revision, so the revision
 * cannot tell that somebody else, a program or another window has drawn
 * since. A press is only good for a shape the page shows: one drawn here, or
 * one that was there when everything was last drawn again.
 */
export class HistoryFacts {
  facts: SharedHistory = { canUndo: false, canRedo: false };
  /** Counts what was learned. An answer asked for before the last of it is
   * old: a shape leaves the revision as it was, so nothing else would tell. */
  at = 0;
  /** Counts the changes a waiting press did not know of. */
  round = 0;
  private own = new Set<string>();
  /** When the newest step was made that the drawn map holds. */
  private seen = "";

  /** The map changed in a way that no waiting press knew of. */
  moved(): void {
    this.round += 1;
  }
  learn(facts: SharedHistory): void {
    this.at += 1;
    this.facts = facts;
  }
  /** A shape drawn, moved or deleted on this page. */
  made(id: string): void {
    this.own.add(id);
  }
  /** The map was drawn again after this was read. */
  drawn(facts: SharedHistory): void {
    for (const target of [facts.undoTarget, facts.redoTarget])
      for (const { createdAt } of target?.steps ?? []) if (createdAt > this.seen) this.seen = createdAt;
  }
  press(lost: number): Press {
    return { round: this.round, seen: this.seen, lost };
  }
  /** Whether the person could see this step's shape when they pressed. */
  shown({ id, createdAt }: Step, { seen }: Press): boolean {
    return createdAt <= seen || this.own.has(id);
  }
}

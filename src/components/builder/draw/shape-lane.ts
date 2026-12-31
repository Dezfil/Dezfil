import type { HistoryTarget } from "@/lib/history-targets";
import type { HistoryDirection } from "../history-words";

/** One step of the map's history, as the page reads it. */
export type ReadStep = HistoryTarget["steps"][number];

type Replayed = (step: ReadStep | null, direction: HistoryDirection) => void;

/**
 * The changes of drawn shapes, sent to the server one after the other. An
 * undo or redo takes its turn among them: pressed while a shape is on its
 * way it means that shape, so it waits until the shape is stored, and a
 * shape drawn after the press waits for the press.
 */
export class ShapeLane {
  private tail: Promise<unknown> = Promise.resolve();
  private under = 0;
  private watching = new Set<() => void>();
  private showing: Replayed | null = null;
  /** How often a change was refused or lost: whoever waited for it can tell
   * that it never came to be. */
  lost = 0;
  refused(): void {
    this.lost += 1;
  }

  /** The map's history changed shapes: by the step that was taken back or
   * done again, or by null where any drawing may have changed. */
  replay(step: ReadStep | null, direction: HistoryDirection): void {
    this.showing?.(step, direction);
  }
  /** Who shows such a change. Ends with what it returns. */
  onReplay(shown: Replayed): () => void {
    this.showing = shown;
    return () => { if (this.showing === shown) this.showing = null; };
  }

  /** Whether a change of a shape is on its way. */
  busy = (): boolean => this.under > 0;
  subscribe = (told: () => void): (() => void) => {
    this.watching.add(told);
    return () => { this.watching.delete(told); };
  };

  /** Work in its turn, after everything that was asked for before it. */
  after<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work);
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** A change of a shape. */
  change(work: () => Promise<void>): Promise<void> {
    this.count(1);
    return this.after(work).finally(() => this.count(-1));
  }

  private count(by: number) {
    this.under += by;
    for (const told of this.watching) told();
  }
}

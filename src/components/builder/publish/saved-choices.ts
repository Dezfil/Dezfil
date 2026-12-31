import { readApiError } from "../../api";
import { serverUnreachable } from "../../failure-copy";
import { NOTHING_PICKED, type Picked, type SavedChoices } from "./reader-options";

interface Saved extends SavedChoices {
  /** What the next save says it was made from. */
  revision: string;
}

export interface ChoicesHeld {
  saved: Saved | null;
  /** Picked here and not stored yet: on its way, or refused. */
  picked: Picked;
  /** Why the choices were not read, are not stored, or are others by now, and
   * whether asking again can help. */
  trouble: { words: string; again: boolean } | null;
}

/** What did not happen, by itself and before the server's reason. */
const NOT_READ = { silent: serverUnreachable("read your choices for readers"), refused: "Your choices for readers could not be read." };
const NOT_SAVED = { silent: serverUnreachable("save your choices for readers"), refused: "Your choices for readers are not saved." };
const OTHERS = "The choices for readers were changed in another window. They are shown here as they are now.";

/**
 * The owner's choices for a draft's readers, as the server keeps them, with
 * each pick stored as it is made. The saves go one after the other, each made
 * from what the one before left; a pick that is not stored stays picked, and
 * is told why. A page that was overtaken by another window takes the other's
 * choices and says so, since a save would undo them unseen.
 */
export class DraftChoiceStore {
  private held: ChoicesHeld = { saved: null, picked: NOTHING_PICKED, trouble: null };
  private heard = new Set<() => void>();
  private lane: Promise<void> | null = null;

  constructor(private readonly mapId: string) {}

  readonly subscribe = (hear: () => void) => { this.heard.add(hear); return () => { this.heard.delete(hear); }; };
  readonly now = (): ChoicesHeld => this.held;

  /** Reads what is stored, where that is not known yet. */
  readonly read = (): Promise<void> => this.held.saved ? Promise.resolve() : this.next(() => this.held.saved ? Promise.resolve() : this.load());

  readonly pick = (change: Picked): void => {
    this.put({ picked: { ...this.held.picked, ...change }, trouble: null });
    void this.next(this.store);
  };

  /** Asks once more for what did not go: the read, or the save. */
  readonly again = (): void => {
    this.put({ trouble: null });
    void this.next(async () => { if (!this.held.saved) await this.load(); await this.store(); });
  };

  readonly dismiss = (): void => this.put({ trouble: null });

  /** Once nothing is on its way any more, whatever became of it. */
  readonly settled = async (): Promise<ChoicesHeld> => {
    while (this.lane) await this.lane;
    return this.held;
  };

  private put(change: Partial<ChoicesHeld>) {
    this.held = { ...this.held, ...change };
    for (const hear of [...this.heard]) hear();
  }

  private next(work: () => Promise<void>): Promise<void> {
    const mine = (this.lane ?? Promise.resolve()).then(work).finally(() => { if (this.lane === mine) this.lane = null; });
    return this.lane = mine;
  }

  /** One question to the server: what it has now, or why not. */
  private async ask(failed: typeof NOT_READ, init: RequestInit): Promise<{ saved: Saved } | { words: string; overtaken: boolean }> {
    try {
      const response = await fetch(`/api/maps/${this.mapId}/publish/settings`, init);
      if (response.ok) return { saved: await response.json() as Saved };
      return { words: `${failed.refused} ${await readApiError(response)}`, overtaken: response.status === 409 };
    } catch {
      return { words: failed.silent, overtaken: false };
    }
  }

  private async load() {
    const answer = await this.ask(NOT_READ, { cache: "no-store" });
    this.put("saved" in answer ? { saved: answer.saved } : { trouble: { words: answer.words, again: true } });
  }

  private readonly store = async () => {
    const { saved, picked } = this.held;
    if (!saved || Object.keys(picked).length === 0) return;
    // The page may be left right after a pick, which the save outlives.
    const answer = await this.ask(NOT_SAVED, { method: "PATCH", keepalive: true, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...picked, expectedRevision: saved.revision }) });
    if ("saved" in answer) {
      // What was picked again meanwhile is still to be stored.
      const still = Object.entries(this.held.picked).filter(([key, value]) => picked[key as keyof Picked] !== value);
      this.put({ saved: answer.saved, picked: Object.fromEntries(still) });
    } else if (answer.overtaken) {
      this.put({ saved: null, picked: NOTHING_PICKED });
      await this.load();
      if (this.held.saved) this.put({ trouble: { words: OTHERS, again: false } });
    } else this.put({ trouble: { words: answer.words, again: true } });
  };
}

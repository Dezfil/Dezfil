import { readApiError } from "../../api";
import { serverUnreachable } from "../../failure-copy";
import { alsoPicked, NOTHING_PICKED, notSent, type Picked, type SavedChoices } from "./reader-options";

interface Saved extends SavedChoices {
  /** The map is public by now, with these choices. */
  published: boolean;
  /** What the next save says it was made from. */
  revision: string;
}

export interface ChoicesHeld {
  saved: Saved | null;
  /** Picked here and not stored yet: on its way, or refused. */
  picked: Picked;
  /** Why the choices were not read, are not stored, or are others by now. */
  trouble: { about: "read" | "save" | "others"; words: string } | null;
}

/** What did not happen, by itself and before the server's reason. */
const NOT_READ = { about: "read", silent: serverUnreachable("read your choices for readers"), refused: "Your choices for readers could not be read." } as const;
const NOT_SAVED = { about: "save", silent: serverUnreachable("save your choices for readers"), refused: "Your choices for readers are not saved." } as const;
const OTHERS = { about: "others", words: "The choices for readers were changed in another window. They are shown here as they are now." } as const;

/**
 * The owner's choices for a draft's readers, as the server keeps them, with
 * each pick stored as it is made. The saves go one after the other, each made
 * from what the one before left; a pick that is not stored stays picked, and
 * is told why. A page that was overtaken by another window takes the other's
 * choices and says so, since a save would undo them unseen.
 *
 * A pick is on its way until the server has it, and leaving the page waits
 * for it as for any other save (auth/open-saves.ts).
 */
export class DraftChoiceStore {
  private held: ChoicesHeld = { saved: null, picked: NOTHING_PICKED, trouble: null };
  private heard = new Set<() => void>();
  private lane: Promise<void> | null = null;
  /** What is held is not what the server was last asked for, or nothing is. */
  private unread = true;
  /** A pick gave way to choices from elsewhere, which are not shown yet. */
  private overtaken = false;

  constructor(private readonly mapId: string) {}

  readonly subscribe = (hear: () => void) => { this.heard.add(hear); return () => { this.heard.delete(hear); }; };
  readonly now = (): ChoicesHeld => this.held;

  /** Reads what is stored now. It may be others than were read before:
   * another window, or a program, can have saved since. */
  readonly look = (): void => {
    this.unread = true;
    void this.next(async () => { if (this.unread) await this.load(); });
  };

  readonly pick = (change: Picked): void => {
    this.put({ picked: alsoPicked(this.held.picked, change), trouble: null });
    void this.next(this.store);
  };

  /** Asks once more for what did not go: the read, or the save. */
  readonly again = (): void => {
    this.put({ trouble: null });
    void this.next(this.catchUp);
  };

  readonly dismiss = (): void => this.put({ trouble: null });

  /** Whether a pick waits for the server's answer. */
  readonly open = (): boolean => this.lane !== null && this.picks();
  /** Whether a pick stands that the server has not taken. */
  readonly refused = (): boolean => this.lane === null && this.picks();

  /**
   * What a publication made now goes out with, once the server has all that
   * is shown here and shows the same itself; or why the map is not to be
   * published: a pick is not stored, nobody can tell what is, or it is not
   * what the person looks at. It is shown then.
   */
  readonly toPublish = async (): Promise<Saved | { why: string }> => {
    await this.next(this.catchUp);
    const { saved: shown, trouble } = this.held;
    // Said once more where the button is: the note may be out of sight.
    if (trouble?.about === "others") return this.others();
    if (!shown || this.unread || this.picks()) return { why: trouble?.words ?? NOT_READ.refused };
    this.look();
    await this.lane;
    const { saved } = this.held;
    if (!saved || this.unread) return { why: this.held.trouble?.words ?? NOT_READ.refused };
    // Published meanwhile, it is public with what it has.
    return saved.revision === shown.revision || saved.published ? saved : this.others();
  };

  /** Said where the publishing is, and not a second time at the choices. */
  private others(): { why: string } {
    this.put({ trouble: null });
    return { why: OTHERS.words };
  }

  private picks(): boolean { return Object.keys(this.held.picked).length > 0; }

  private readonly catchUp = async () => {
    if (this.unread) await this.load();
    if (this.held.saved && this.picks()) { this.put({ trouble: null }); await this.store(); }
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
  private async ask(failed: typeof NOT_READ | typeof NOT_SAVED, init: RequestInit): Promise<{ saved: Saved } | { trouble: ChoicesHeld["trouble"]; overtaken: boolean }> {
    try {
      const response = await fetch(`/api/maps/${this.mapId}/publish/settings`, init);
      if (response.ok) return { saved: await response.json() as Saved };
      return { trouble: { about: failed.about, words: `${failed.refused} ${await readApiError(response)}` }, overtaken: response.status === 409 };
    } catch {
      return { trouble: { about: failed.about, words: failed.silent }, overtaken: false };
    }
  }

  private async load() {
    const answer = await this.ask(NOT_READ, { cache: "no-store" });
    if (!("saved" in answer)) { this.put({ trouble: answer.trouble }); return; }
    this.unread = false;
    // What is shown is what there is; only a pick can still be missing.
    const still = this.held.trouble?.about === "save" ? this.held.trouble : null;
    this.put({ saved: answer.saved, trouble: this.overtaken ? { ...OTHERS } : still });
    this.overtaken = false;
  }

  private readonly store = async () => {
    const { saved, picked } = this.held;
    if (!saved || !this.picks()) return;
    const answer = await this.ask(NOT_SAVED, { method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...picked, expectedRevision: saved.revision }) });
    if ("saved" in answer) {
      // What was picked again meanwhile is still to be stored.
      this.put({ saved: answer.saved, picked: notSent(this.held.picked, picked) });
    } else if (answer.overtaken) {
      this.unread = this.overtaken = true;
      this.put({ saved: null, picked: NOTHING_PICKED });
      await this.load();
    } else this.put({ trouble: answer.trouble });
  };
}

import { readApiFailure } from "../../api";
import { serverUnreachable } from "../../failure-copy";
import { alsoPicked, NOTHING_PICKED, notSent, type Picked, type SavedChoices } from "./reader-options";

interface Saved extends SavedChoices {
  /** The map is public by now, with these choices. */
  published: boolean;
  /** The map as it was when they were read. */
  editRevision?: string;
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
export const CHANGED_ELSEWHERE = "The choices for readers were changed elsewhere.";
const OTHERS = { about: "others", words: `${CHANGED_ELSEWHERE} They are shown here as they are now.` } as const;

/** The server's answer to a call made from choices that are others by now. */
export const SETTINGS_CHANGED = "settings_changed";

/**
 * The owner's choices for a map's readers, as the server keeps them, with
 * each pick stored as it is made. The saves go one after the other, each made
 * from what the one before left and naming that one thing alone; a pick that
 * is not stored stays picked, and is told why. A page that was overtaken by
 * another window takes the other's choices and says so, since a save would
 * undo them unseen. It is the same before the map is public and after.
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
  /** A pick gave way to choices from elsewhere. Said however often they are
   * read again, until the person picks anew or closes the panel. */
  private overtaken = false;

  private save: typeof fetch = (input, init) => fetch(input, init);

  constructor(private readonly mapId: string) {}

  /** What sends the picks. On a published map one reaches the page, which is a
   * change of the map as well, so it takes its turn among the map's edits. */
  readonly through = (save: typeof fetch): void => { this.save = save; };

  readonly subscribe = (hear: () => void) => { this.heard.add(hear); return () => { this.heard.delete(hear); }; };
  readonly now = (): ChoicesHeld => this.held;

  /** Reads what is stored now. It may be others than were read before:
   * another window, or a program, can have saved since. */
  readonly look = (): void => {
    this.unread = true;
    void this.next(async () => { if (this.unread) await this.load(); });
  };

  readonly pick = (change: Picked): void => {
    this.overtaken = false;
    this.put({ picked: alsoPicked(this.held.picked, change), trouble: null });
    void this.next(this.store);
  };

  /** Asks once more for what did not go: the read, or the save. */
  readonly again = (): void => {
    this.put({ trouble: null });
    void this.next(this.catchUp);
  };

  readonly dismiss = (): void => { this.overtaken = false; this.put({ trouble: null }); };

  /** The panel closes: what was read in it is said no more, and a pick that
   * is not stored stays with its reason. */
  readonly closes = (): void => { if (this.held.trouble?.about === "others") this.dismiss(); };

  /** Whether a pick waits for the server's answer. */
  readonly open = (): boolean => this.lane !== null && this.picks();
  /** Whether a pick stands that the server has not taken. */
  readonly refused = (): boolean => this.lane === null && this.picks();

  /**
   * What a publication made now goes out with, once the server has all that
   * is shown here; or why the map is not to be published: a pick is not
   * stored, or nobody can tell what is. The publishing names their revision,
   * and the server publishes nothing where it has others by then. Where the
   * map was published elsewhere meanwhile there is nothing left to publish.
   */
  readonly toPublish = async (): Promise<Saved | "published" | { why: string; published?: boolean }> => {
    const shown = this.held.saved;
    // Public when it was last asked: it may be a draft again by now.
    if (shown?.published) this.unread = true;
    await this.next(this.catchUp);
    const { saved, trouble } = this.held;
    if (!saved || this.unread || this.picks()) return { why: trouble?.words ?? NOT_READ.refused, published: saved?.published };
    if (saved.published) { this.dismiss(); return "published"; }
    // Said once more where the button is: the note may be out of sight.
    if (trouble?.about === "others" || (shown?.published && shown.revision !== saved.revision)) return this.others();
    return saved;
  };

  /** The server had others than a publication named: shows them and says so.
   * Where the map was published meanwhile it is public with what it has. */
  readonly outdated = async (): Promise<"published" | { why: string }> => {
    this.look();
    await this.lane;
    const { saved, trouble } = this.held;
    if (!saved || this.unread) return { why: trouble?.words ?? NOT_READ.refused };
    return saved.published ? "published" : this.others();
  };

  /** Said where the publishing is, and not a second time at the choices. */
  private others(): { why: string } {
    this.dismiss();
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
  private async ask(failed: typeof NOT_READ | typeof NOT_SAVED, init: RequestInit): Promise<{ saved: Saved } | { trouble: ChoicesHeld["trouble"]; code?: string }> {
    try {
      const response = await (failed === NOT_SAVED ? this.save : fetch)(`/api/maps/${this.mapId}/publish/settings`, init);
      if (response.ok) return { saved: await response.json() as Saved };
      const { message, code } = await readApiFailure(response);
      return { trouble: { about: failed.about, words: `${failed.refused} ${message}` }, code };
    } catch {
      return { trouble: { about: failed.about, words: failed.silent } };
    }
  }

  private async load() {
    const answer = await this.ask(NOT_READ, { cache: "no-store" });
    if (!("saved" in answer)) { this.put({ trouble: answer.trouble }); return; }
    this.unread = false;
    // What is shown is what there is; only a pick can still be missing.
    const still = this.held.trouble?.about === "save" ? this.held.trouble : null;
    this.put({ saved: answer.saved, trouble: this.overtaken ? { ...OTHERS } : still });
  }

  private readonly store = async () => {
    const { saved, picked } = this.held;
    if (!saved || !this.picks()) return;
    const answer = await this.ask(NOT_SAVED, { method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...picked, settingsRevision: saved.revision }) });
    if ("saved" in answer) {
      // What was picked again meanwhile is still to be stored.
      this.put({ saved: answer.saved, picked: notSent(this.held.picked, picked) });
    } else if (answer.code === SETTINGS_CHANGED) {
      this.unread = this.overtaken = true;
      this.put({ saved: null, picked: NOTHING_PICKED });
      await this.load();
    } else if (answer.code === "stale_revision") {
      // The map waits for a reload, and the page says so once for all of it.
      this.put({ picked: NOTHING_PICKED });
    } else this.put({ trouble: answer.trouble });
  };
}

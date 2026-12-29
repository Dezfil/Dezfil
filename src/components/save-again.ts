import { isLater, pause, retryAfterMs, waitAfter } from "./server-wait";
import type { DocumentSequence } from "./document-sequence";

/**
 * A save that the page makes by itself is sent until the server has
 * answered it. A busy, starting or missing server has not refused the edit,
 * so the edit stays on the page and the save waits its turn, each time a
 * little longer.
 */

export interface SaveState {
  /** A save is on its way, or waits for its next try. */
  readonly out: boolean;
  /** When the oldest edit was made that was sent and not stored. */
  readonly since: number | null;
  /** A save that had to wait is stored. */
  readonly late: boolean;
}
const QUIET: SaveState = { out: false, since: null, late: false };

/** What a document's own saves are doing, for the page to say. */
export class SaveWatch {
  /** The saves on their way, and since when each has waited. */
  private open = new Set<{ since: number | null }>();
  private state = QUIET;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = (): SaveState => this.state;
  private tell(late: boolean) {
    const waiting = [...this.open].flatMap(({ since }) => since === null ? [] : [since]);
    const since = waiting.length ? Math.min(...waiting) : null;
    const state = { out: this.open.size > 0, since, late: late && since === null };
    if (state.out === this.state.out && state.since === this.state.since && state.late === this.state.late) return;
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }
  /** A save sets out. What is said of it ends with it, whatever else is on
   * its way. */
  begin(): { waits: (since: number) => void; end: (stored: boolean) => void } {
    const save: { since: number | null } = { since: null };
    this.open.add(save);
    this.tell(this.state.late);
    return {
      waits: (since) => { save.since ??= since; this.tell(false); },
      end: (stored) => { this.open.delete(save); this.tell(this.state.late || (stored && save.since !== null)); },
    };
  }
  /** The page has said long enough that a late save is stored. */
  said(): void { this.tell(false); }
}

/** A read the server did not answer. */
class Unanswered extends Error {
  constructor(readonly asked: number) { super("The server did not answer."); }
}

/** Reads what the server holds, for a save whose own answer never came. A
 * refused read finds nothing: the save is sent again and hears the refusal
 * itself. */
export async function readStored<T>(path: string): Promise<T | null> {
  const response = await fetch(path, { cache: "no-store" });
  if (isLater(response.status)) throw new Unanswered(retryAfterMs(response.headers));
  return response.ok ? await response.json() as T : null;
}

const isStale = async (response: Response): Promise<boolean> => response.status === 409 &&
  (await response.clone().json().catch(() => null) as { error?: { code?: unknown } } | null)?.error?.code === "stale_revision";

export type Saved<T, F> =
  | { kind: "stored"; body: T }
  /** Stored by a try whose answer was lost, and found by a read. */
  | { kind: "found"; body: F }
  | { kind: "refused"; response: Response }
  /** The editor, or the session, ended first. */
  | { kind: "over" };

/**
 * Sends one save inside its turn of the document's sequence. `find` reads
 * the document and answers with it when it holds what this save writes, so
 * a try that did arrive is never written a second time. The save keeps the
 * revision its turn began with: a document changed by somebody else is
 * refused as ever, and never overwritten.
 */
export async function saveUntilAnswered<T, F = T>({ sequence, path, init, made, find }: {
  sequence: DocumentSequence;
  path: string;
  init: RequestInit;
  /** When the edit was made: its turn may have come much later. */
  made: number;
  find: () => Promise<F | null>;
}): Promise<Saved<T, F>> {
  const method = init.method ?? "GET";
  const over = () => sequence.stale || sequence.disposed;
  let stored = false;
  const save = sequence.saves.begin();
  try {
    if (over()) return { kind: "refused", response: sequence.refusal() };
    const headers = sequence.headers(init.headers);
    for (let sent = false, waits = 0; ; sent = true) {
      let asked = 0, cut = false;
      try {
        if (sent) {
          const found = await find();
          if (found) { stored = true; return { kind: "found", body: found }; }
          if (over()) return { kind: "over" };
        }
        const response = await fetch(path, { ...init, headers });
        if (response.ok) {
          const body = await response.json() as T;
          stored = true;
          return { kind: "stored", body };
        }
        if (!isLater(response.status)) {
          // The change it is stale against can be its own earlier try: one
          // that arrived after the read, or one the browser itself repeated
          // when the connection broke before the answer. A server that broke
          // over a save may have stored it first, and the page is about to
          // put the old value back: it asks. While that is not answered
          // either, nobody knows, and the save waits as any other.
          const found = await isStale(response) || response.status >= 500 ? await find() : null;
          if (found) { stored = true; return { kind: "found", body: found }; }
          return { kind: "refused", response: await sequence.observe(response, method, path, init.body) };
        }
        asked = retryAfterMs(response.headers);
      } catch (cause) {
        // The session ended: the page is on its way out.
        if (cause instanceof Error && cause.name === "AbortError") return { kind: "over" };
        if (cause instanceof Unanswered) asked = cause.asked;
        else cut = true;
      }
      // A connection that dropped once is most often back at once.
      if (cut && !sent) continue;
      save.waits(made);
      await pause(waitAfter(++waits, asked), sequence.ended);
      if (over()) return { kind: "over" };
    }
  } finally { save.end(stored); }
}

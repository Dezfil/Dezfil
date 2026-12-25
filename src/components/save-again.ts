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
  private open = 0;
  private state = QUIET;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = (): SaveState => this.state;
  private set(state: SaveState) { this.state = state; this.listeners.forEach((listener) => listener()); }
  begin(): void { if (this.open++ === 0) this.set({ ...this.state, out: true }); }
  waits(since: number): void { if (this.state.since === null) this.set({ ...this.state, since, late: false }); }
  end(stored: boolean): void {
    if (--this.open > 0) return;
    this.set({ out: false, since: null, late: this.state.late || (stored && this.state.since !== null) });
  }
  /** The page has said long enough that a late save is stored. */
  said(): void { if (this.state.late) this.set({ ...this.state, late: false }); }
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
  sequence.saves.begin();
  try {
    if (over()) return { kind: "refused", response: sequence.refusal() };
    for (let sent = false, waits = 0; ; sent = true) {
      let asked = 0, cut = false;
      try {
        if (sent) {
          const found = await find();
          if (found) { stored = true; return { kind: "found", body: found }; }
          if (over()) return { kind: "over" };
        }
        const response = await fetch(path, { ...init, headers: sequence.headers(init.headers) });
        if (response.ok) {
          const body = await response.json() as T;
          stored = true;
          return { kind: "stored", body };
        }
        if (!isLater(response.status)) {
          // The change it is stale against can be its own earlier try: one
          // that arrived after the read, or one the browser itself repeated
          // when the connection broke before the answer.
          const found = await isStale(response) ? await find() : null;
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
      sequence.saves.waits(made);
      await pause(waitAfter(++waits, asked), sequence.ended);
      if (over()) return { kind: "over" };
    }
  } finally { sequence.saves.end(stored); }
}

import type { SaveWatch } from "./save-again";
import { pause, retryAfterMs, waitAfter } from "./server-wait";

/** A proxy's own "too many requests" or "come back later": it handed
 * nothing on, so the app has done nothing yet. The app's own words for
 * the same come in JSON and are for the person to read. */
const notTaken = (answer: Response): boolean =>
  (answer.status === 429 || answer.status === 503) && !/json/.test(answer.headers.get("content-type") ?? "");

/**
 * Sends what must not be done twice, and sends it again only while the
 * server has not taken it at all. A lost connection is not that: the work
 * may be done, so the caller hears of it as ever.
 */
export async function sendUntilTaken(send: () => Promise<Response>, { saves, signal, longest = Infinity, waits: said }: {
  /** Says on the page meanwhile that the work is not stored. */
  saves?: SaveWatch;
  signal?: AbortSignal;
  /** Hands the last answer on after this many milliseconds. */
  longest?: number;
  /** Hears that the work has to wait. */
  waits?: () => void;
} = {}): Promise<Response> {
  const began = Date.now();
  let stored = false;
  const save = saves?.begin();
  try {
    for (let waits = 1; ; waits++) {
      const answer = await send();
      const wait = waitAfter(waits, retryAfterMs(answer.headers));
      if (!notTaken(answer) || signal?.aborted || Date.now() - began + wait > longest) {
        stored = answer.ok;
        return answer;
      }
      if (waits === 1) { save?.waits(began); said?.(); }
      await pause(wait, signal);
      if (signal?.aborted) return answer;
    }
  } finally { save?.end(stored); }
}

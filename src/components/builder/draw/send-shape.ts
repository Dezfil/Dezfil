import { readApiFailure } from "../../api";
import type { SaveWatch } from "../../save-again";
import { isLater, pause, retryAfterMs, waitAfter } from "../../server-wait";

export type ShapeAnswer<T> =
  | { kind: "taken"; body: T; again: boolean }
  | { kind: "refused"; response: Response; again: boolean }
  /** The page ended first. */
  | { kind: "over" };

/** The answers of a server that has no such drawing any more. */
const DRAWING_GONE = new Set(["not_found", "not_a_sketch", "sketch_gone"]);

/** Whether a shape was refused because its drawing was deleted. */
export async function isDrawingGone(answer: Response): Promise<boolean> {
  if (answer.status !== 404 && answer.status !== 409) return false;
  const { code } = await readApiFailure(answer.clone());
  return code !== null && DRAWING_GONE.has(code);
}

/** Whether a change was refused because its shape is not there any more, as
 * after another window deleted it. */
export async function isShapeGone(answer: Response): Promise<boolean> {
  return answer.status === 404 && (await readApiFailure(answer.clone())).code === "feature_not_found";
}

/**
 * Sends one change of a drawn shape until the server has answered it. A
 * change sent twice does what it does once: a new shape bears an id of its
 * own, a corner is moved to a place and not by a distance, and a shape that
 * is gone cannot be deleted again. So also a change whose answer was lost is
 * sent again. `again` tells that an earlier try may have arrived.
 */
export async function sendShape<T>(send: () => Promise<Response>, { saves, signal, made }: {
  /** Says beside the map that a change waits for the server. */
  saves?: SaveWatch;
  /** Ends with the page, and so does the waiting. */
  signal?: AbortSignal;
  /** When the change was made: its turn may have come much later. */
  made: number;
}): Promise<ShapeAnswer<T>> {
  let stored = false;
  const save = saves?.begin();
  try {
    for (let again = false, waits = 0; ; again = true) {
      if (signal?.aborted) return { kind: "over" };
      let asked = 0, cut = false;
      try {
        const response = await send();
        if (response.ok) {
          const body = (await response.json()) as T;
          stored = true;
          return signal?.aborted ? { kind: "over" } : { kind: "taken", body, again };
        }
        if (!isLater(response.status)) return signal?.aborted ? { kind: "over" } : { kind: "refused", response, again };
        asked = retryAfterMs(response.headers);
      } catch (cause) {
        // The session ended: the page is on its way out.
        if (cause instanceof Error && cause.name === "AbortError") return { kind: "over" };
        cut = true;
      }
      // A connection that dropped once is most often back at once.
      if (cut && !again) continue;
      save?.waits(made);
      await pause(waitAfter(++waits, asked), signal);
    }
  } finally {
    save?.end(stored);
  }
}

import { readApiError } from "../../api";
import { serverUnreachable } from "../../failure-copy";
import { isLater, pause, retryAfterMs, waitAfter } from "../../server-wait";

/** The map is a draft, and the page knows it. */
export const NOT_PUBLISHED = serverUnreachable("publish the map");
/** The request may have arrived all the same. */
export const NOT_KNOWN = "The connection was lost. It is not known whether the map is published. This panel asks again until the server answers.";

/** Whether an answer that is none of the app's own words leaves it open what
 * became of the request: something in front of the app gave up waiting. A
 * busy one was not taken. */
export const answerLost = (status: number, unread: boolean | undefined): boolean => unread === true && status !== 429 && status !== 503;

export type Standing = "published" | "draft" | { refused: string };

/**
 * What the server has of a map's publication, asked until it answers: the
 * answer to the request that was to publish it is lost, and only the server
 * knows whether the map is public. `silent` is told once, when the first
 * question is not answered either. Null where the page ended before.
 */
export async function readStanding(mapId: string, silent: () => void, ended?: AbortSignal): Promise<Standing | null> {
  for (let waits = 0; !ended?.aborted; ) {
    let asked = 0;
    try {
      const response = await fetch(`/api/maps/${mapId}/publish`, { cache: "no-store", signal: ended });
      if (response.status === 204) return "draft";
      if (response.ok) return "published";
      if (!isLater(response.status) && response.status < 500) return { refused: await readApiError(response) };
      asked = retryAfterMs(response.headers);
    } catch {
      // Still out of reach, or the page ended, which the loop sees.
    }
    if (waits === 0 && !ended?.aborted) silent();
    await pause(waitAfter(++waits, asked), ended);
  }
  return null;
}

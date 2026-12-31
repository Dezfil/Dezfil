import type { MapWithLayers } from "@/lib/metadata/maps";
import type { DocumentSequence } from "../../document-sequence";
import { readAgain } from "../../read-again";

/** Two people who draw at once meet more than one time in a row. */
const TRIES = 5;

const isStale = async (response: Response): Promise<boolean> =>
  response.status === 409 && (await response.clone().json().catch(() => null))?.error?.code === "stale_revision";

/**
 * Sends the shape that begins a drawing, also to a map that somebody else has
 * changed since this page read it. The shape changes nothing of theirs: it
 * only adds a layer. So the map is read again, the page goes on with it, and
 * the shape is sent once more. Where the page cannot go on, as something else
 * on it is not saved, it stops as at any other refused change.
 */
export async function sendOnNewestMap(sequence: DocumentSequence, mapId: string, goOn: (read: MapWithLayers) => boolean, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (sequence.stale || sequence.disposed) return sequence.refusal();
  for (let tries = 1; ; tries++) {
    const response = await fetch(input, { ...init, headers: sequence.headers(init?.headers) });
    if (tries < TRIES && await isStale(response)) {
      const read = await readAgain(`/api/maps/${mapId}`, { cache: "no-store", signal: sequence.ended }).catch(() => null);
      if (read?.ok) {
        if (!goOn((await read.json()) as MapWithLayers)) return response;
        continue;
      }
    }
    return sequence.observe(response, init?.method, String(input), init?.body);
  }
}

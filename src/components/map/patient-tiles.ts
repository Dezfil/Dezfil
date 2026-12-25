import { MVTLayer } from "@deck.gl/geo-layers";
import { passesSoon, pause, retryAfterMs, waitAfter } from "../server-wait";

/** A failure to load a tile says by its answer whether to come back; one
 * without an answer is the browser's own word for a lost connection. */
function comesBack(cause: unknown): { asked: number } | null {
  const answer = (cause as { response?: unknown } | null)?.response;
  if (answer instanceof Response) return passesSoon(answer) ? { asked: retryAfterMs(answer.headers) } : null;
  return cause instanceof TypeError ? { asked: 0 } : null;
}

/**
 * Loads a tile until the server has answered it. The waits grow to a
 * minute, and a tile keeps its place among the few that load at the same
 * time, so a busy server is asked less and less. A tile that left the view
 * is given up.
 */
export async function loadPatiently<T>(load: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let waits = 1; ; waits++) {
    try { return await load(); }
    catch (cause) {
      const later = signal?.aborted ? null : comesBack(cause);
      if (!later) throw cause;
      await pause(waitAfter(waits, later.asked), signal);
      if (signal?.aborted) throw cause;
    }
  }
}

/** A vector tile layer that loads its tiles so. */
export class PatientMVTLayer extends MVTLayer {
  static layerName = "PatientMVTLayer";
  getTileData(tile: Parameters<MVTLayer["getTileData"]>[0]) {
    return loadPatiently(() => super.getTileData(tile), tile.signal);
  }
}

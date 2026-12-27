import { useEffect, useRef } from "react";
import type { PublishedView as ViewData } from "@/lib/publish/publish-service";
import { waitAfter } from "../server-wait";

/** What a layer is refused for when the server has too much to do at once. */
const BUSY = "query_memory_exceeded";
/** How often a page asks again by itself. A layer that is too large for this
 * instance is refused in the same words every time. */
const TRIES = 3;

/**
 * Reads the map again where a layer was refused for want of memory, since the
 * server may have it a moment later: after four seconds, eight and sixteen,
 * each a little longer at random, and then no more until the reader asks.
 */
export function useAskAgain(view: ViewData | null, failedReads: number, ask: () => void): void {
  const asked = useRef(0);
  useEffect(() => {
    if (!view?.layers.some((l) => !l.render.ok && l.render.error?.code === BUSY)) { asked.current = 0; return; }
    if (asked.current >= TRIES) return;
    const timer = setTimeout(() => { asked.current += 1; ask(); }, waitAfter(asked.current + 3));
    return () => clearTimeout(timer);
  }, [view, failedReads, ask]);
}

import { useEffect, useState } from "react";
import type { PublishedLayer, PublishedView as ViewData } from "@/lib/publish/publish-service";
import { waitAfter } from "../server-wait";

/** How often a page asks again by itself. A layer that is too large for this
 * instance is refused in the same words every time. */
const TRIES = 3;

/** Whether a layer was refused because the server has too much to do at once. */
export const isRefusedAsBusy = ({ render }: Pick<PublishedLayer, "render">): boolean =>
  !render.ok && render.error?.code === "query_memory_exceeded";

const NONE = { made: 0, view: null as ViewData | null, reads: 0 };

/**
 * Reads the map again where a layer was refused for want of memory, since the
 * server may have it a moment later: after four seconds, eight and sixteen,
 * each a little longer at random, and then no more until the reader asks.
 * `reads` counts the reads of the map that have ended. Answers whether such a
 * layer is still on its way, the answer to the last try included.
 */
export function useAskAgain(view: ViewData | null, reads: number, ask: () => void): boolean {
  const [last, setLast] = useState(NONE);
  const busy = view?.layers.some(isRefusedAsBusy) ?? false;
  if (!busy && last !== NONE) setLast(NONE);
  const unanswered = last.made > 0 && last.view === view && last.reads === reads;
  const due = busy && last.made < TRIES && !unanswered;
  useEffect(() => {
    if (!due) return;
    const timer = setTimeout(() => { setLast({ made: last.made + 1, view, reads }); ask(); }, waitAfter(last.made + 3));
    return () => clearTimeout(timer);
  }, [due, last, view, reads, ask]);
  return busy && (due || unanswered);
}

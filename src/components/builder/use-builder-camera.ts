"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { Viewport } from "@/lib/metadata/maps";
import { builderPhoneNow } from "./phone/builder-phone";
import { isLater, pause, retryAfterMs, waitAfter } from "../server-wait";

/** Writes one position: null once the server has answered it, or what the
 * server asked to wait before the next try. Never a rejection. */
async function put(mapId: string, position: Viewport): Promise<number | null> {
  try {
    const response = await fetch(`/api/maps/${mapId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ viewport: position }),
    });
    return isLater(response.status) ? retryAfterMs(response.headers) : null;
  } catch { return 0; }
}

export function useBuilderCamera(
  mapId: string,
  viewportRef: RefObject<Viewport | null>,
  track: <T>(work: Promise<T>) => Promise<T>,
) {
  // The camera keeps its own lane, outside the ordered map queue: it is
  // latest-wins by nature — the newest position is the truth whatever the
  // arrival order — and persisting it must never delay or reorder a real
  // edit. Its response is deliberately never read, so it cannot regress
  // anything. A failed write never surfaces: a refused one is dropped and
  // the next movement persists normally, one the server had no time for
  // or never answered goes out again after a wait. Single-flight
  // makes latest-wins real on the server too: at most one camera write is
  // in the air, and a burst coalesces to the newest position — so arrival
  // order can never settle an older viewport.
  const cameraFlightRef = useRef(false);
  const cameraPendingRef = useRef<Viewport | null>(null);
  const closedRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const closed = closedRef.current = new AbortController();
    return () => closed.abort();
  }, [mapId]);
  const persistViewport = useCallback(
    (v: Viewport) => {
      viewportRef.current = v;
      // Where the map stands on a phone is where someone looked, not the
      // view it opens at for everybody: that is set in a wide window.
      if (builderPhoneNow() !== null) return;
      if (cameraFlightRef.current) {
        // Coalesce, never queue: only the newest position matters.
        cameraPendingRef.current = v;
        return;
      }
      const send = async (position: Viewport) => {
        cameraFlightRef.current = true;
        const closed = closedRef.current?.signal;
        for (let next: Viewport | null = position, waits = 0; next && !closed?.aborted;) {
          const asked = await track(put(mapId, next));
          if (asked !== null) {
            await pause(waitAfter(++waits, asked), closed);
            // Only the newest position matters.
            next = cameraPendingRef.current ?? next;
          } else {
            waits = 0;
            next = cameraPendingRef.current;
          }
          cameraPendingRef.current = null;
        }
        cameraFlightRef.current = false;
      };
      void send(v);
    },
    [mapId, track, viewportRef],
  );

  return persistViewport;
}

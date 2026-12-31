"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Viewport } from "@/lib/metadata/maps";
import type { Bounds } from "@/lib/geo-bounds";
import type { CameraHandle } from "../map/camera-handle";
import type { DocumentSequence } from "../document-sequence";
import { useOpensFramed } from "../map-opening";
import { builderPhoneNow } from "./phone/builder-phone";
import { stageCovers } from "./phone/sheet-stops";
import type { PhoneSheet } from "./phone/use-phone-sheet";
import { renderBounds, type LayerRenderData } from "./render-data";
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

/** What the camera stands on in a window that changes. */
export interface CameraStage {
  cameraRef: RefObject<CameraHandle | null>;
  /** The view the map opens at for everybody, as the server gave it. */
  saved: Viewport | undefined;
  /** The card on a phone; null in a wide window. */
  sheet: PhoneSheet | null;
  /** The stage's two edges in a wide window. */
  stageEdges: { left: number; right: number };
  /** What the map draws, and how to frame it. */
  rendersRef: RefObject<Record<string, LayerRenderData>>;
  setFitBounds: (bounds: Bounds) => void;
  /** Whether the map still takes changes. The view is one for everybody, so
   * a map that waits for a reload does not send it either. */
  sequence?: Pick<DocumentSequence, "stale">;
}

export function useBuilderCamera(
  mapId: string,
  viewportRef: RefObject<Viewport | null>,
  track: <T>(work: Promise<T>) => Promise<T>,
  stage?: CameraStage,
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
  // On a phone the map is looked at and not framed: where it stands there is
  // never the view it opens at for everybody. A window that grows wide again
  // gets that view back, and the first move away from it is written. A map
  // with no view of its own is framed to its data, as it is when it opens in
  // a wide window.
  const opensFramed = useOpensFramed();
  const framedRef = useRef<Viewport | null>(null);
  const lookedRef = useRef(false);
  const putBackRef = useRef<Viewport | null>(null);
  useEffect(() => {
    const closed = closedRef.current = new AbortController();
    framedRef.current = putBackRef.current = null;
    return () => closed.abort();
  }, [mapId]);
  // Before the canvas follows its new padding, which would glide from where
  // the phone left it.
  useLayoutEffect(() => {
    if (!stage) return;
    if (stage.sheet) { lookedRef.current = true; return; }
    if (!lookedRef.current) return;
    const camera = stage.cameraRef.current;
    const data = opensFramed && !framedRef.current ? renderBounds(Object.values(stage.rendersRef.current)) : null;
    const view = framedRef.current ?? (data ? camera?.currentViewport() : stage.saved);
    if (view && camera) {
      camera.showView({ ...view, pitch: view.pitch ?? 0, bearing: view.bearing ?? 0 }, stageCovers(null, stage.stageEdges));
      // As the canvas reported it, which is how it will report it again.
      putBackRef.current = viewportRef.current;
      if (data) stage.setFitBounds([...data]);
    }
    lookedRef.current = false;
  });
  const sequence = stage?.sequence;
  const persistViewport = useCallback(
    (v: Viewport) => {
      viewportRef.current = v;
      if (lookedRef.current || builderPhoneNow() !== null || sequence?.stale) return;
      // The new size and padding are reported too, and move nothing.
      if (putBackRef.current && sameView(putBackRef.current, v)) return;
      putBackRef.current = null;
      framedRef.current = v;
      if (cameraFlightRef.current) {
        // Coalesce, never queue: only the newest position matters.
        cameraPendingRef.current = v;
        return;
      }
      const send = async (position: Viewport) => {
        cameraFlightRef.current = true;
        const closed = closedRef.current?.signal;
        for (let next: Viewport | null = position, waits = 0; next && !closed?.aborted && !sequence?.stale;) {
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
    [mapId, track, viewportRef, sequence],
  );

  return persistViewport;
}

/** The same view, but for what a camera's sums leave behind the point. */
const sameView = (a: Viewport, b: Viewport) =>
  Math.abs(a.lng - b.lng) < 1e-7 && Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.zoom - b.zoom) < 1e-6 &&
  (a.pitch ?? 0) === (b.pitch ?? 0) && (a.bearing ?? 0) === (b.bearing ?? 0);

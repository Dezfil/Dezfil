"use client";

import { useEffect, type RefObject } from "react";
import type { ViewTheme } from "./view-theme";

/**
 * Keeps the published-scope wrapper's attribute equal to the page's tone: an
 * attribute flip, never a remount, so viewport, filters, selections and
 * timeline state stay put. The wrapper lives above the viewer (the route
 * stamps it), so it is reached from the viewer's root. It covers both ways a
 * tone changes: the reader's own pick, and a payload refresh that carries an
 * authored update made in the builder. Without this the chrome would hold the
 * original server stamp while the canvas followed the new payload.
 */
export function useSyncViewTheme(
  rootRef: RefObject<HTMLDivElement | null>,
  effective: ViewTheme | null,
): void {
  useEffect(() => {
    if (!effective) return;
    rootRef.current
      ?.closest("[data-published-view]")
      ?.setAttribute("data-view-theme", effective);
  }, [rootRef, effective]);
}

"use client";

import { useCallback, useState } from "react";
import { useViewOnlyReason } from "./view-only";

/**
 * The canvas lock: a way of looking, this page's alone. Locked, the
 * canvas makes no recipe or layout edit; every control that would carries
 * the one reason. Nothing is persisted and no API sees it, like full and
 * framed view; a reload starts unlocked.
 */

export const LOCK_REASON = "Canvas locked. Unlock to edit.";

/** The lock as the page holds it: a view-only page is locked for good,
 * with the API's refusal as its reason and nothing that toggles it; any
 * other page locks and unlocks at the person's word. */
export function canvasLock(viewOnly: string | null, locked: boolean) {
  if (viewOnly) return { locked: true, reason: viewOnly, canToggle: false };
  return { locked, reason: locked ? LOCK_REASON : null, canToggle: true };
}

/** The page's lock, and with it the API's refusal where the page is
 * view-only, which nobody here can lift. */
export function useCanvasLock() {
  const viewOnly = useViewOnlyReason();
  const [chosen, setLocked] = useState(false);
  const { locked, reason, canToggle } = canvasLock(viewOnly, chosen);
  const toggle = useCallback(() => {
    if (canToggle) setLocked((v) => !v);
  }, [canToggle]);
  const unlock = useCallback(() => {
    if (canToggle) setLocked(false);
  }, [canToggle]);
  return { locked, toggle, unlock, reason, viewOnly };
}

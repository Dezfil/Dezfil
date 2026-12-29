"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { SaveWatch } from "./save-again";
import { SAVE_STATUS_EXIT_MS, type SaveStatusChannel } from "./ui/SaveStatusChip";
import { useLingering } from "./ui/use-lingering";
import { useStanding } from "./ui/use-standing";
import { noteUnsaved } from "./unsaved-note";
import { useUnsavedNavigation } from "./use-unsaved-navigation";
import { formatClock } from "./when";

/** After this long the line also says since when. */
const SINCE_AFTER_MS = 60_000;
/** How long the line says that the edit is stored after all. */
const SAID_MS = 4_000;
/** A save out for longer than this may never be answered. */
const SLOW_MS = 2_000;

/** What a page says while an edit waits for a busy or missing server, and
 * once it is stored after all. Until then leaving the page asks first. */
export function useSaveLine(saves: SaveWatch): { waiting: boolean; line: SaveStatusChannel } {
  const { out, since, late } = useSyncExternalStore(saves.subscribe, saves.snapshot, saves.snapshot);
  const waiting = since !== null;
  const long = useStanding(waiting, SINCE_AFTER_MS), slow = useStanding(out, SLOW_MS);
  useUnsavedNavigation(waiting || slow);
  // A page that breaks says so from the first moment a save is out.
  useEffect(() => noteUnsaved(() => {
    const now = saves.snapshot();
    return now.out || now.since !== null;
  }), [saves]);
  useEffect(() => {
    if (!late) return;
    const timer = setTimeout(() => saves.said(), SAID_MS);
    return () => clearTimeout(timer);
  }, [late, saves]);
  const on = waiting || late;
  const words = waiting
    ? long
      ? `Not saved since ${formatClock(since)}. Trying again…`
      : "Not saved yet. Trying again…"
    : late ? "Saved" : null;
  const [last, setLast] = useState(words);
  if (words !== null && words !== last) setLast(words);
  const shown = useLingering(on, SAVE_STATUS_EXIT_MS);
  return { waiting, line: { key: "waiting", on, announce: true, message: shown && last !== null ? { text: words ?? last, ...(waiting ? { tone: "warn" as const } : {}) } : null } };
}

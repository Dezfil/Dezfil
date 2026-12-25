"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { SaveWatch } from "./save-again";
import { SAVE_STATUS_EXIT_MS, type SaveStatusChannel } from "./ui/SaveStatusChip";
import { useLingering } from "./ui/use-lingering";
import { useUnsavedNavigation } from "./use-unsaved-navigation";

/** After this long the line also says since when. */
const SINCE_AFTER_MS = 60_000;
/** How long the line says that the edit is stored after all. */
const SAID_MS = 4_000;
/** A save out for longer than this may never be answered. */
const SLOW_MS = 2_000;

/** Whether `on` has stayed so for this long. */
function useStanding(on: boolean, ms: number): boolean {
  const [standing, setStanding] = useState(false);
  if (!on && standing) setStanding(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setStanding(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && standing;
}

/** What a page says while an edit waits for a busy or missing server, and
 * once it is stored after all. Until then leaving the page asks first. */
export function useSaveLine(saves: SaveWatch): { waiting: boolean; line: SaveStatusChannel } {
  const { out, since, late } = useSyncExternalStore(saves.subscribe, saves.snapshot, saves.snapshot);
  const waiting = since !== null;
  const long = useStanding(waiting, SINCE_AFTER_MS), slow = useStanding(out, SLOW_MS);
  useUnsavedNavigation(waiting || slow);
  useEffect(() => {
    if (!late) return;
    const timer = setTimeout(() => saves.said(), SAID_MS);
    return () => clearTimeout(timer);
  }, [late, saves]);
  const on = waiting || late;
  const words = waiting
    ? long
      ? `Not saved since ${new Date(since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. Trying again…`
      : "Not saved yet. Trying again…"
    : late ? "Saved" : null;
  const [last, setLast] = useState(words);
  if (words !== null && words !== last) setLast(words);
  const shown = useLingering(on, SAVE_STATUS_EXIT_MS);
  return { waiting, line: { key: "waiting", on, announce: true, message: shown && last !== null ? { text: words ?? last } : null } };
}

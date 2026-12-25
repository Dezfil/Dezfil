"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** How long a transient notice stays up — the import-whisper timing the
 * builder has used. */
const NOTICE_MS = 4000;

/** How a notice reads: a plain success, or a warning or failure in the
 * failure note's tones. */
export type NoticeTone = "ok" | "warn" | "danger";

/** One thing to do next, offered beside the words. */
export interface NoticeAction {
  label: string;
  onAct: () => void;
}

type Shown = { notice: string | null; tone: NoticeTone; action: NoticeAction | null };
const NOTHING: Shown = { notice: null, tone: "ok", action: null };

/**
 * A transient, self-clearing notice (extraction of the builder's
 * import-notice mechanics): `show` replaces the current text and
 * re-arms the timer; showing null clears immediately. A warning or a
 * failure stays until it is dismissed or replaced, since it may be the
 * only account of what went wrong, and so does one that offers an action,
 * which must not go away under the hand. The pending timer is cleaned up on
 * unmount.
 */
export function useTransientNotice(): {
  notice: string | null;
  tone: NoticeTone;
  action: NoticeAction | null;
  show: (text: string | null, tone?: NoticeTone, action?: NoticeAction | null) => void;
} {
  const [shown, setShown] = useState<Shown>(NOTHING);
  const timer = useRef<number | null>(null);
  const show = useCallback((text: string | null, tone: NoticeTone = "ok", action: NoticeAction | null = null) => {
    setShown({ notice: text, tone, action });
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    if (text !== null && tone === "ok" && action === null) {
      timer.current = window.setTimeout(() => setShown(NOTHING), NOTICE_MS);
    }
  }, []);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  return { ...shown, show };
}

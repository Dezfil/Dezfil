"use client";

import { usePathname } from "next/navigation";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PAUSE_LEAD, type PublishedPause } from "@/lib/publish/published-pause";
import { PauseSentence, usePublishedPause } from "../published-pause";
import { popoverTriggerProps, usePopoverDismiss } from "../ui/Popover";
import { ChevronIcon, PauseIcon } from "../ui/icons";
import styles from "./PauseMark.module.css";

/** How far the note stays from the window's sides, and from the mark. */
const EDGE = 14;
const GAP = 8;

/** Where the note's left edge stands: under the mark's, moved in where the
 * window is too narrow for that. */
export function noteLeft(mark: number, width: number, windowWidth: number): number {
  return Math.max(EDGE, Math.min(mark, windowWidth - EDGE - width));
}

function Mark({ pause }: { pause: PublishedPause }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss({ open, onClose: useCallback(() => setOpen(false), []), contentRef: noteRef, triggerRef });

  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const mark = triggerRef.current?.getBoundingClientRect(), note = noteRef.current;
      if (mark && note) setPlace({ left: noteLeft(mark.left, note.offsetWidth, window.innerWidth), top: mark.bottom + GAP });
    };
    measure();
    // The note stands at the end of the page: focus goes to it, so that its
    // link is the next stop of the keyboard.
    noteRef.current?.focus({ preventScroll: true });
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open]);

  return (
    <>
      <button type="button" ref={triggerRef} className={styles.mark} aria-label={PAUSE_LEAD.replace(/\.$/, "")}
        onClick={() => setOpen(shown => !shown)} {...popoverTriggerProps("pause-note", open)}>
        <PauseIcon />
        <span className={styles.long}>Published maps are paused</span>
        <span className={styles.short}>Maps paused</span>
        <span className={styles.shortest}>Paused</span>
        <ChevronIcon />
      </button>
      {open && createPortal(
        <div id="pause-note" ref={noteRef} className={styles.note} tabIndex={-1} style={{ left: place?.left ?? EDGE, top: place?.top ?? 0, visibility: place ? "visible" : "hidden" }}>
          <PauseSentence pause={pause} />
        </div>,
        document.body,
      )}
    </>
  );
}

/** The mark of a pause in the header, on every page but the map builder's,
 * whose Publish button is that mark. A press opens what it means and where
 * to go from it. */
export function PauseMark() {
  const pause = usePublishedPause();
  const builder = /^\/maps\/[^/]+$/.test(usePathname() ?? "");
  return pause && !builder ? <Mark pause={pause} /> : null;
}

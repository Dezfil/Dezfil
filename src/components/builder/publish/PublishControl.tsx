"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import {
  popoverTriggerProps,
  usePopoverDismiss,
} from "@/components/ui/Popover";
import { PauseIcon } from "@/components/ui/icons";
import { usePreviewOpen } from "../../map-preview/preview-door";
import { usePublishedPause } from "../../published-pause";
import { useOtherOwner } from "../map-owner";
import { OthersPublication } from "./OthersPublication";
import { PublishPopover } from "./PublishPopover";
import styles from "./PublishControl.module.css";

/** How far above the window's bottom edge the panel stops. */
const EDGE = 12;

/** The tallest the panel may be: from where it starts down to the
 * window's bottom edge, less the margin. */
export function panelMaxHeight(panelTop: number, windowHeight: number): number {
  return Math.max(0, Math.floor(windowHeight - panelTop - EDGE));
}

/**
 * The header's publish surface: the toolbar trigger and the popover it
 * owns, extracted from the header chrome. While published maps are paused
 * the trigger of a published one says so. On somebody else's map it only
 * tells: a map not yet published reads Draft there, and the panel says who
 * can publish it. Dismissal is the kit's
 * popover contract: an outside pointer or Escape closes, the trigger is
 * excluded so its own click does not close and reopen, and Escape hands
 * focus back to it. While the panel's Unpublish question is up, the panel
 * stays open and the question answers the pointer and Escape. The open panel is bounded to the room below its
 * anchor, so a long list inside it scrolls rather than running off the
 * window.
 */
export function PublishControl({
  map,
  onChange,
}: {
  map: MapWithLayers;
  onChange: () => void;
}) {
  const [open, setOpen] = useState(false);
  const paused = usePublishedPause() !== null && map.published;
  const otherOwner = useOtherOwner(map);
  // The panel's Unpublish question is up: dismissal waits for it.
  const [held, setHeld] = useState(false);
  // A preview opened from the panel comes back to it.
  const previewed = usePreviewOpen();
  const [maxHeight, setMaxHeight] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  usePopoverDismiss({
    open,
    onClose: useCallback(() => setOpen(false), []),
    contentRef: popRef,
    triggerRef,
    held: held || previewed,
  });

  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const wrap = wrapRef.current;
      const pop = popRef.current;
      if (!wrap || !pop) return;
      // The panel's top from its offset, which its rise-in transform
      // does not move.
      const top = wrap.getBoundingClientRect().top + pop.offsetTop;
      setMaxHeight(panelMaxHeight(top, window.innerHeight));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open]);

  return (
    <div ref={wrapRef} className={styles.wrap}>
      <button
        ref={triggerRef}
        className={styles.trigger}
        data-published={map.published}
        data-paused={paused || undefined}
        data-draft={(otherOwner !== null && !map.published) || undefined}
        onClick={() => setOpen((o) => !o)}
        {...popoverTriggerProps("publish-popover", open)}
      >
        {paused ? <><PauseIcon />Paused</> : map.published ? "Published" : otherOwner !== null ? "Draft" : "Publish"}
      </button>
      {open && (
        <div
          id="publish-popover"
          ref={popRef}
          className={styles.pop}
          style={maxHeight === null ? undefined : { maxHeight }}
        >
          {otherOwner !== null
            ? <OthersPublication map={map} owner={otherOwner} />
            : <PublishPopover map={map} onChange={onChange} onHold={setHeld} />}
        </div>
      )}
    </div>
  );
}

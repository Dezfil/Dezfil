"use client";

import { useId, useRef, useState } from "react";
import gallery from "../gallery.module.css";
import { usePopoverDismiss } from "../ui/Popover";
import { formatExactTime, formatRelativeTime } from "../when";

/** When a table's data came in, on the page once. The exact time is in the
 * hint, which a tap and the keyboard open too: a phone has no pointer to
 * rest on the chip. */
export function UpdatedChip({ at }: { at: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const chip = useRef<HTMLButtonElement>(null);
  const hint = useRef<HTMLSpanElement>(null);
  usePopoverDismiss({ open, onClose: () => setOpen(false), contentRef: hint, triggerRef: chip });
  return (
    <span className={gallery.chipDoorWrap} data-open={open || undefined}>
      <button
        ref={chip}
        type="button"
        className={`${gallery.chip} ${gallery.chipTime}`}
        aria-describedby={id}
        onClick={() => setOpen((was) => !was)}
        onBlur={() => setOpen(false)}
        data-updated-chip=""
      >
        updated {formatRelativeTime(at)}
      </button>
      <span ref={hint} className={gallery.tip} role="tooltip" id={id}>{formatExactTime(at)}</span>
    </span>
  );
}

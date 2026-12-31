"use client";

import { useEffect, useRef } from "react";
import { creditOnPart, pictureFaults, type Box } from "../../map/stage-room";

/**
 * What a person who makes an image is told before they download it: which of
 * its parts lie on each other. The parts are measured where they are drawn,
 * in the image's own pixels, so the size the preview is shown at plays no
 * part. Nothing is moved here: an image stands as it was composed.
 *
 * The same boxes say whether the credit lies on a part instead of the map. It
 * then gets a ground of its own, in every image, so that it can be read.
 */

/** The boxes of the image's parts, in the image's own pixels. */
function boxesOf(picture: HTMLElement) {
  const frame = picture.getBoundingClientRect();
  const shown = frame.width / picture.offsetWidth || 1;
  const boxOf = (element: Element | null): Box | null => {
    const at = element?.getBoundingClientRect();
    if (!at || at.width === 0 || at.height === 0) return null;
    return { left: (at.left - frame.left) / shown, top: (at.top - frame.top) / shown, right: (at.right - frame.left) / shown, bottom: (at.bottom - frame.top) / shown };
  };
  const part = (name: string) => boxOf(picture.querySelector(`[data-picture-part="${name}"]`));
  const stack = picture.querySelector("[data-widget-stack]"), aside = picture.querySelector("[data-widget-rail]");
  const seen = boxOf(stack), rail = boxOf(aside);
  return {
    picture: { left: 0, top: 0, right: picture.offsetWidth, bottom: picture.offsetHeight },
    title: part("title"),
    legend: part("legend"),
    credit: part("credit"),
    // A legend at the foot of the column leaves the widgets less than all of it.
    column: rail && seen ? { ...rail, bottom: Math.min(rail.bottom, seen.bottom) } : rail,
    // A legend that stands in the column is cut where the column ends.
    legendRoom: aside?.querySelector('[data-picture-part="legend"]') ? rail : null,
    widgets: [...(stack?.children ?? [])].map(boxOf).filter((box) => box !== null),
  };
}

/** Gives the credit a ground where it needs one, and tells `onFaults`, where a
 * host asks, what a reader of the image would miss, whenever that changes. */
export function usePictureFaults(picture: HTMLElement | null, onFaults: ((faults: string[]) => void) | undefined): void {
  const told = useRef("");
  const tell = useRef(onFaults);
  useEffect(() => { tell.current = onFaults; });
  const watch = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!picture) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const parts = boxesOf(picture);
      // On the element itself: a render of the composition per answer would
      // come a frame later, and an image may be taken in that frame.
      const credit = picture.querySelector('[data-picture-part="credit"]');
      if (creditOnPart(parts)) credit?.setAttribute("data-on-part", "");
      else credit?.removeAttribute("data-on-part");
      if (!tell.current) return;
      const faults = pictureFaults(parts);
      const words = faults.join(" ");
      if (words === told.current) return;
      told.current = words;
      tell.current(faults);
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(measure); };
    // It answers after the layout and before the paint.
    const sizes = new ResizeObserver(measure);
    watch.current = () => {
      sizes.observe(picture);
      for (const part of picture.querySelectorAll("[data-picture-part], [data-widget-rail], [data-widget-stack]")) {
        sizes.observe(part);
        if (part.matches("[data-widget-stack]")) for (const card of part.children) sizes.observe(card);
      }
      queue();
    };
    watch.current();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      sizes.disconnect();
      watch.current = null;
    };
  }, [picture]);

  // A part that came, went, moved to another corner or took another size step
  // did so in a render of the composition, and a corner is no size.
  useEffect(() => { watch.current?.(); });
}

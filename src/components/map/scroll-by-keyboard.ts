"use client";

import { useLayoutEffect, type RefObject } from "react";

/** A box that is too full for its height takes the keyboard's focus, so that
 * its arrow keys can scroll it; one that shows everything is no stop. Asked
 * again when the content changes, and when the window gives it more or less room. */
export function useScrollByKeyboard(ref: RefObject<HTMLElement | null>, content: unknown): void {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const look = () => {
      if (box.scrollHeight > box.clientHeight) box.setAttribute("tabindex", "0");
      else box.removeAttribute("tabindex");
    };
    look();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(look);
    sizes.observe(box);
    return () => sizes.disconnect();
  }, [ref, content]);
}

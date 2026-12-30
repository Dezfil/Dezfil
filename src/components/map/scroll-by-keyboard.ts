"use client";

import { useLayoutEffect, type RefObject } from "react";

/** A box that is too full for its height takes the keyboard's focus, so that
 * its arrow keys can scroll it; one that shows everything is no stop. */
export function useScrollByKeyboard(ref: RefObject<HTMLElement | null>, content: unknown): void {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    if (box.scrollHeight > box.clientHeight) box.tabIndex = 0;
    else box.removeAttribute("tabindex");
  }, [ref, content]);
}

"use client";

import { useSyncExternalStore } from "react";
import type { LookAttributes } from "@/lib/look";

/**
 * A pick of the look that a page works by, read off the document's root. The
 * attribute there is the store, as it is for the side menu's pick: the
 * workspace is served with it, Appearance restamps it, and the workspace's
 * shell puts another tab's pick there as soon as it is kept.
 */
export function rootPick<Usual extends string, Other extends string>(
  attribute: keyof LookAttributes, usual: Usual, other: Other,
): () => Usual | Other {
  const read = () => (document.documentElement.getAttribute(attribute) === other ? other : usual);
  const served = () => usual;
  const subscribe = (onChange: () => void) => {
    if (typeof MutationObserver === "undefined") return () => {};
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: [attribute] });
    return () => observer.disconnect();
  };
  return function usePick() {
    return useSyncExternalStore<Usual | Other>(subscribe, read, served);
  };
}

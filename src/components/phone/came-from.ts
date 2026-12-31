"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { readEntry, writeEntry } from "./entry-memory";

/** On an entry that a step inside the workspace made: the one before it is a
 * page of the workspace too. */
const STEPPED = "dezfilStepped";
/** By then the router has written the entry for the last time: it writes it
 * again as a page's data comes in, and leaves out what it did not put there. */
const WRITTEN_MS = 1000;

interface Entries { currentEntry: { index: number } | null }

/** The page was opened from another page of this site, so the browser's own
 * Back leads there. A browser that lists its entries lists only this site's;
 * of an older one the mark is asked. */
export function openedFromWithin(): boolean {
  const index = (window as { navigation?: Entries }).navigation?.currentEntry?.index;
  return index === undefined ? readEntry(STEPPED) === true : index > 0;
}

/** Marks every entry a step inside the workspace makes. Draws nothing. */
export function CameFrom() {
  const pathname = usePathname();
  const last = useRef(pathname);
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    const mark = () => writeEntry(STEPPED, true);
    mark();
    const timer = setTimeout(mark, WRITTEN_MS);
    return () => clearTimeout(timer);
  }, [pathname]);
  return null;
}

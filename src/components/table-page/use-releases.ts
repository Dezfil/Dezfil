"use client";

import { useEffect, useState } from "react";
import { pause, whenShown, whenShownAgain } from "../server-wait";
import { freshForMs, type ReleaseList } from "./overture-release";

/** A sleeping computer's timers sleep too, so the clock is asked this often. */
const LOOK_AT_CLOCK_MS = 60_000;

async function readReleases(signal: AbortSignal): Promise<{ list: ReleaseList; freshMs: number } | null> {
  try {
    const response = await fetch("/api/imports/overture/releases", { cache: "no-store", signal });
    if (!response.ok) return null;
    const list = (await response.json()) as ReleaseList;
    // The server's clock wrote the reading time; its answer says what it shows.
    return { list, freshMs: freshForMs(list, Date.parse(response.headers.get("date") ?? "") || Date.now()) };
  } catch {
    return null;
  }
}

/** Overture's releases, asked for only on the page of one's own Overture
 * table: each question may go on to Overture. A list that has grown old on an
 * open page is called old, and asked for again when somebody looks. Null
 * while none was read: then nothing is said, and Refresh still works. */
export function useReleases(wanted: boolean): ReleaseList | null {
  const [list, setList] = useState<ReleaseList | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const left = new AbortController();
    const { signal } = left;
    void (async () => {
      while (!signal.aborted) {
        const read = await readReleases(signal);
        if (signal.aborted) return;
        if (read) setList(read.list);
        if (!read || read.freshMs === 0) {
          await whenShownAgain(signal);
          continue;
        }
        for (const until = Date.now() + read.freshMs; Date.now() < until && !signal.aborted;) {
          await pause(Math.min(LOOK_AT_CLOCK_MS, until - Date.now()), signal);
        }
        if (signal.aborted) return;
        setList({ ...read.list, source: "earlier" });
        await whenShown(signal);
      }
    })();
    return () => left.abort();
  }, [wanted]);
  return list;
}

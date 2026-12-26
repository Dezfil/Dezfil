"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { PublishedPause } from "@/lib/publish/published-pause";
import { ExternalIcon } from "./ui/icons";
import styles from "./published-pause.module.css";

/**
 * Whether published maps are paused, as the workspace shell read it on the
 * server when the page was served, and what the signed-in person reads about
 * it. The pause begins and ends with a start of the server, which a page left
 * open does not see: it asks again when the person comes back to the tab, and
 * keeps what it knew when that read fails. Outside the shell nothing is
 * paused.
 */
const PublishedPauseContext = createContext<PublishedPause | null>(null);

export function PublishedPauseProvider({ initial, children }: { initial: PublishedPause | null; children: ReactNode }) {
  const [pause, setPause] = useState(initial);
  useEffect(() => {
    let latest = 0;
    const read = async () => {
      const asked = ++latest;
      try {
        const response = await fetch("/api/config", { cache: "no-store" });
        if (!response.ok) return;
        const { publishedPause } = (await response.json()) as { publishedPause?: PublishedPause | null };
        if (asked !== latest || publishedPause === undefined) return;
        setPause(known => JSON.stringify(known) === JSON.stringify(publishedPause) ? known : publishedPause);
      } catch { /* the page keeps what it knew */ }
    };
    window.addEventListener("focus", read);
    return () => { latest = -1; window.removeEventListener("focus", read); };
  }, []);
  return <PublishedPauseContext.Provider value={pause}>{children}</PublishedPauseContext.Provider>;
}

/** The pause of the published maps, or null while they are open. */
export function usePublishedPause(): PublishedPause | null {
  return useContext(PublishedPauseContext);
}

/** The sentence of the pause and the way on from it. */
export function PauseSentence({ pause }: { pause: PublishedPause }) {
  return (
    <>
      {pause.sentence}
      {pause.link && (
        <>
          {" "}
          <a className={styles.wayOut} href={pause.link.href} target="_blank" rel="noreferrer">
            {pause.link.label}
            <ExternalIcon />
          </a>
        </>
      )}
    </>
  );
}

"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ViewOnly } from "./view-only";
import styles from "./CanvasAside.module.css";

/**
 * Holds the canvas while the window is too narrow for it. A canvas that was
 * open stays mounted, out of sight and out of reach, so that a window made
 * wide again shows it as it was, with its Undo. What its open panel holds is
 * saved, and from then on it changes nothing: it is not that the reader may
 * not, so the page over it still says what they may do.
 */
export function CanvasAside({ aside, viewOnly, runs, land, children }: {
  aside: boolean;
  viewOnly: boolean;
  runs: boolean;
  /** Saves what is typed and not saved yet. */
  land: () => Promise<unknown>;
  children: ReactNode;
}) {
  const [landed, setLanded] = useState(false);
  if (!aside && landed) setLanded(false);
  useEffect(() => {
    if (!aside) return;
    let still = true;
    void land().catch(() => {}).then(() => { if (still) setLanded(true); });
    return () => { still = false; };
  }, [aside, land]);
  const locked = aside && landed;
  return (
    <div className={styles.holder} inert={aside} data-aside={aside || undefined}>
      <ViewOnly value={viewOnly || locked} runs={runs && !locked}>{children}</ViewOnly>
    </div>
  );
}

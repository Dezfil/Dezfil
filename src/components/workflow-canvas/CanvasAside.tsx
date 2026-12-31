"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import type { LayoutRead } from "./placement";
import type { UnsavedChange } from "./unsaved-changes";
import styles from "./CanvasAside.module.css";

/** What the canvas says of itself to the page over it. */
export interface CanvasTells {
  /** What it holds that the server refused or could not take. */
  unsaved: readonly UnsavedChange[];
  /** Its places and its notes as they stand, saved or not. */
  layout: Pick<LayoutRead, "steps" | "sources" | "notes"> | null;
}

interface Aside {
  outOfSight: boolean;
  tell: (canvas: CanvasTells) => void;
}
const AsideContext = createContext<Aside>({ outOfSight: false, tell: () => {} });

/** Whether another page stands over the canvas. Then no key and no press
 * changes the workflow, since nobody would see what it did. It is not that
 * the reader may not: a change that was made before is still saved, and
 * tried again where that failed. */
export const useOutOfSight = (): boolean => useContext(AsideContext).outOfSight;

/** Tells the page over the canvas what stands on it. That page shows the same
 * words, and asks before it drops what the server does not have. */
export function useTellPage(canvas: CanvasTells): void {
  const { outOfSight, tell } = useContext(AsideContext);
  // By what it says: this is made anew with every drawing of the canvas, and
  // telling it draws the canvas again.
  const said = outOfSight ? JSON.stringify(canvas) : null;
  useLayoutEffect(() => { if (said !== null) tell(JSON.parse(said) as CanvasTells); }, [said, tell]);
}

/**
 * Holds the canvas while the window is too narrow for it. A canvas that was
 * open stays mounted, out of sight and out of reach, so that a window made
 * wide again shows it as it was, with its Undo. What is typed on it is left
 * as a person leaves it, and saved.
 */
export function CanvasAside({ aside, land, onTold, children }: {
  aside: boolean;
  /** Saves what is typed and not saved yet. */
  land: () => Promise<unknown>;
  onTold: (canvas: CanvasTells) => void;
  children: ReactNode;
}) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aside) return;
    const field = document.activeElement as HTMLElement | null;
    if (holder.current?.contains(field)) field?.blur();
    void land().catch(() => {});
  }, [aside, land]);
  const value = useMemo(() => ({ outOfSight: aside, tell: onTold }), [aside, onTold]);
  return (
    <div ref={holder} className={styles.holder} inert={aside} data-aside={aside || undefined}>
      <div className={styles.room}>
        <AsideContext.Provider value={value}>{children}</AsideContext.Provider>
      </div>
    </div>
  );
}

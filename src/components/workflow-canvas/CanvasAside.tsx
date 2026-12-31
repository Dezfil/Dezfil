"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import type { UnsavedChange } from "./unsaved-changes";
import styles from "./CanvasAside.module.css";

interface Aside {
  outOfSight: boolean;
  tell: (unsaved: readonly UnsavedChange[]) => void;
}
const AsideContext = createContext<Aside>({ outOfSight: false, tell: () => {} });

/** Whether another page stands over the canvas. Then no key and no press
 * changes the workflow, since nobody would see what it did. It is not that
 * the reader may not: a change that was made before is still saved, and
 * tried again where that failed. */
export const useOutOfSight = (): boolean => useContext(AsideContext).outOfSight;

/** Says what the canvas holds that the server does not to the page over it,
 * which asks before it drops that. */
export function useTellUnsaved(unsaved: readonly UnsavedChange[]): void {
  const { outOfSight, tell } = useContext(AsideContext);
  // By what it says: the list is made anew with every drawing of the canvas,
  // and telling it draws the canvas again.
  const said = outOfSight ? JSON.stringify(unsaved) : null;
  useLayoutEffect(() => { if (said !== null) tell(JSON.parse(said) as UnsavedChange[]); }, [said, tell]);
}

/**
 * Holds the canvas while the window is too narrow for it. A canvas that was
 * open stays mounted, out of sight and out of reach, so that a window made
 * wide again shows it as it was, with its Undo. What is typed on it is left
 * as a person leaves it, and saved.
 */
export function CanvasAside({ aside, land, onUnsaved, children }: {
  aside: boolean;
  /** Saves what is typed and not saved yet. */
  land: () => Promise<unknown>;
  onUnsaved: (unsaved: readonly UnsavedChange[]) => void;
  children: ReactNode;
}) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aside) return;
    const field = document.activeElement as HTMLElement | null;
    if (holder.current?.contains(field)) field?.blur();
    void land().catch(() => {});
  }, [aside, land]);
  const value = useMemo(() => ({ outOfSight: aside, tell: onUnsaved }), [aside, onUnsaved]);
  return (
    <div ref={holder} className={styles.holder} inert={aside} data-aside={aside || undefined}>
      <div className={styles.room}>
        <AsideContext.Provider value={value}>{children}</AsideContext.Provider>
      </div>
    </div>
  );
}

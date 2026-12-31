"use client";

import { useEffect, useRef } from "react";

/**
 * What the page on screen still has to save.
 *
 * A field that saves when it is left is also left by the browser's Back,
 * which would end the document before the server has the change. Whoever
 * saves such changes says here what is on its way and what was not taken,
 * and the step waits for it (steps-away.ts).
 */
export interface OpenSaves {
  /** Sends what waits for a pause in the typing. */
  send?: () => void;
  /** Whether a change is on its way. */
  open: () => boolean;
  /** Whether a change stands on the page that was not taken. */
  refused: () => boolean;
}

const pages = new Set<OpenSaves>();
const some = (ask: (of: OpenSaves) => boolean) => [...pages].some((of) => {
  try { return ask(of); } catch { return false; }
});

/** Say it for as long as the page may hold a change; what comes back lets go. */
export function watchSaves(of: OpenSaves): () => void {
  pages.add(of);
  return () => { pages.delete(of); };
}

/** The same for a component's life, always as it last drew. */
export function useOpenSaves(of: OpenSaves): void {
  const now = useRef(of);
  useEffect(() => { now.current = of; });
  useEffect(() => watchSaves({
    send: () => now.current.send?.(), open: () => now.current.open(), refused: () => now.current.refused(),
  }), []);
}

export const sendSaves = (): void => { some((of) => { of.send?.(); return false; }); };
export const savesOpen = (): boolean => some((of) => of.open());
export const savesRefused = (): boolean => some((of) => of.refused());

/** A field that saves when it is left and holds what cannot be saved. */
export const WRONG_TYPED = '[data-on-leave][aria-invalid="true"]';
/** Something stood refused as the last press or key began. */
let refusedBefore = false;
export const pressBegins = (): void => { refusedBefore = savesRefused(); };
/** Whether something typed stands on the page that was not taken, or cannot be
 * sent as it is. A press that leaves the field of a refused text has sent it
 * once more: it is still that text. */
export const unsavedStands = (): boolean =>
  savesRefused() || (refusedBefore && savesOpen()) || document.querySelector(WRONG_TYPED) !== null;

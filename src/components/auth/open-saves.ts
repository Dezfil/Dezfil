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

let givenUp = false;
/** The person said, to the page's own question, that what is not saved may go
 * with the document. It ends now, and nothing asks a second time. */
export const giveUpUnsaved = (): void => { givenUp = true; };
export const unsavedGivenUp = (): boolean => givenUp;

export const sendSaves = (): void => { some((of) => { of.send?.(); return false; }); };
export const savesOpen = (): boolean => some((of) => of.open());
export const savesRefused = (): boolean => !givenUp && some((of) => of.refused());

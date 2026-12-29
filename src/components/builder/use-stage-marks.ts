"use client";

import { useEffect, useSyncExternalStore } from "react";
import { statusPillStore } from "./builder-shell-state";

/** The builder's marks on the page itself, by which the shell's header and
 * every fixed card restyle with the map: the map has the whole screen, and
 * the status pill is hidden, which is also the answer. */
export function useStageMarks(mapFull: boolean): boolean {
  const pillHidden = useSyncExternalStore(statusPillStore.subscribe, statusPillStore.read, () => false);
  useEffect(() => {
    const { body } = document;
    const set = (name: string, on: boolean) => (on ? body.setAttribute(name, "") : body.removeAttribute(name));
    set("data-map-full", mapFull);
    set("data-status-pill-hidden", pillHidden);
    return () => {
      body.removeAttribute("data-map-full");
      body.removeAttribute("data-status-pill-hidden");
    };
  }, [mapFull, pillHidden]);
  return pillHidden;
}

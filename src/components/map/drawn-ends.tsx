"use client";

import { createContext, useCallback, useContext, useState, useSyncExternalStore, type ComponentType } from "react";
import type { ClusterEnds } from "@/lib/style/drawn";

/**
 * What only the drawing knows and the legend beside it says: between which
 * numbers the clusters on the map take their colors. It changes with the zoom
 * and with every filter, so the map tells it as it draws. One map and its
 * legend share one of these, since a page can hold two maps of the same layers.
 */
interface DrawnEnds {
  read: () => ReadonlyMap<string, ClusterEnds>;
  tell: (layerId: string, ends: ClusterEnds | null) => void;
  subscribe: (heard: () => void) => () => void;
}

function createDrawnEnds(): DrawnEnds {
  let drawn: ReadonlyMap<string, ClusterEnds> = new Map();
  const listeners = new Set<() => void>();
  return {
    read: () => drawn,
    tell: (layerId, ends) => {
      const was = drawn.get(layerId);
      if (ends ? was?.[0] === ends[0] && was[1] === ends[1] : !was) return;
      const next = new Map(drawn);
      if (ends) next.set(layerId, ends);
      else next.delete(layerId);
      drawn = next;
      for (const heard of listeners) heard();
    },
    subscribe: (heard) => { listeners.add(heard); return () => listeners.delete(heard); },
  };
}

const Shared = createContext<DrawnEnds | null>(null);
const NONE: ReadonlyMap<string, ClusterEnds> = new Map();
const never = () => () => {};
const none = () => NONE;

/** For a component that holds one map and the legend that belongs to it. */
export function drawnTogether<Props extends object>(Host: ComponentType<Props>) {
  function Together(props: Props) {
    const [ends] = useState(createDrawnEnds);
    return <Shared.Provider value={ends}><Host {...props} /></Shared.Provider>;
  }
  Together.displayName = Host.displayName ?? Host.name;
  return Together;
}

/** How the map tells what it draws. */
export function useTellEnds(): DrawnEnds["tell"] {
  const shared = useContext(Shared);
  return useCallback((layerId, ends) => shared?.tell(layerId, ends), [shared]);
}

/** What the map beside it draws, by layer. */
export function useDrawnEnds(): ReadonlyMap<string, ClusterEnds> {
  const shared = useContext(Shared);
  const read = shared?.read ?? none;
  return useSyncExternalStore(shared?.subscribe ?? never, read, read);
}

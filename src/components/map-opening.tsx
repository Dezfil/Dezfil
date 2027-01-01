"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { readEntry, writeEntry } from "./phone/entry-memory";

/**
 * How a map's first view is framed. The map page decides on the server as
 * it is served: a map opens at its saved view, and only one with no view of
 * its own yet opens framed to its data. The builder and the reader take the
 * answer from here, so neither reads an instance default. Outside a page
 * that hands one down (a test, a template's preview) a map opens at its
 * saved view.
 *
 * `landed` is a layer that was just added to the map from another page, which
 * frames the map as any added layer does. That is so once: the address names
 * the layer for as long as it stands, and a reload of it, or a way Back to it,
 * comes to the view that the map was left at. The entry in the browser's
 * history knows.
 */
const MapOpeningContext = createContext(false);
const LANDED = "dezfilLanded";

export function MapOpeningProvider({ framed, landed = null, children }: { framed: boolean; landed?: string | null; children: ReactNode }) {
  const [lands] = useState(() => landed !== null && readEntry(LANDED) !== landed);
  useEffect(() => { if (landed !== null) writeEntry(LANDED, landed); }, [landed]);
  return <MapOpeningContext.Provider value={framed || lands}>{children}</MapOpeningContext.Provider>;
}

/** Whether the map opens framed to its data. */
export function useOpensFramed(): boolean {
  return useContext(MapOpeningContext);
}

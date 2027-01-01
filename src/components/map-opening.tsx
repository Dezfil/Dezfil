"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Viewport } from "@/lib/metadata/maps";
import { onPrivateReset, privateStateOpen } from "./auth/private-state";

/**
 * How a map's first view is framed. The map page decides on the server as
 * it is served: a map opens at its saved view, and only one with no view of
 * its own yet opens framed to its data. The builder and the reader take the
 * answer from here, so neither reads an instance default. Outside a page
 * that hands one down (a test, a template's preview) a map opens at its
 * saved view.
 *
 * `landed` is the layer that the address names, which "Add to a map" has
 * added from another page. In the tab that added it the map is framed as
 * after any added layer, for as long as `view`, the map's saved one, is the
 * view it had then: also in a page that is loaded anew before the new view is
 * saved, and on a phone, which saves none. Once a view is saved, and for
 * whoever has the address from somebody else, the map opens there.
 */
interface Opening { framed: boolean; view: string | null }
const MapOpeningContext = createContext<Opening>({ framed: false, view: null });

const wordOf = (view: Viewport) => JSON.stringify([view.lng, view.lat, view.zoom, view.pitch ?? 0, view.bearing ?? 0]);

/** The layers added from this tab, each with the view that its map had at the
 * first opening after that, or null before it. The tab's own store has them
 * too, for the next document; where it refuses, the page still knows. */
const landings = new Map<string, string | null>();
const LANDINGS_KEY = "dezfil:landings";
onPrivateReset(() => landings.clear());

function stored(): Record<string, string | null> {
  if (!privateStateOpen()) return {};
  try { return JSON.parse(globalThis.sessionStorage?.getItem(LANDINGS_KEY) ?? "{}"); } catch { return {}; }
}
function landingOf(layerId: string): string | null | undefined {
  if (landings.has(layerId)) return landings.get(layerId);
  const kept = stored();
  return Object.hasOwn(kept, layerId) ? kept[layerId] : undefined;
}
function keepLanding(layerId: string, view: string | null): void {
  landings.set(layerId, view);
  if (!privateStateOpen()) return;
  try { globalThis.sessionStorage?.setItem(LANDINGS_KEY, JSON.stringify({ ...stored(), [layerId]: view })); } catch { /* the page still knows */ }
}
/** A layer was added to a map, which opens next. */
export const landsWith = (layerId: string): void => keepLanding(layerId, null);
/** The tab as the next document finds it. */
export const nextDocumentForTests = (): void => landings.clear();

export function MapOpeningProvider({ framed, view, landed = null, children }: { framed: boolean; view?: Viewport; landed?: string | null; children: ReactNode }) {
  // As the page was served when it opened.
  const [opened] = useState(() => view ? wordOf(view) : null);
  const [lands] = useState(() => {
    const at = landed === null ? undefined : landingOf(landed);
    return at === null || (at !== undefined && at === opened);
  });
  useEffect(() => { if (lands && landed !== null) keepLanding(landed, opened); }, [lands, landed, opened]);
  const opening = useMemo(() => ({ framed: framed || lands, view: opened }), [framed, lands, opened]);
  return <MapOpeningContext.Provider value={opening}>{children}</MapOpeningContext.Provider>;
}

/** A map that is read again in the page that stands, and opens anew there at
 * `view`. Once that is another one than the page opened with, somebody has
 * set it, and the map is not framed again. */
export function MapReopening({ view, children }: { view: Viewport | undefined; children: ReactNode }) {
  const first = useContext(MapOpeningContext), now = view ? wordOf(view) : first.view;
  const opening = useMemo(() => ({ framed: first.framed && now === first.view, view: first.view }), [first, now]);
  return <MapOpeningContext.Provider value={opening}>{children}</MapOpeningContext.Provider>;
}

/** Whether the map opens framed to its data. */
export function useOpensFramed(): boolean {
  return useContext(MapOpeningContext).framed;
}

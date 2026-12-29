"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { useTheme } from "../../theme";
import { draftChoices, NOTHING_PICKED, type Picked, type ReaderChoices } from "./reader-options";

type OfMap = Pick<MapWithLayers, "id" | "published">;

/** How the publishing of a draft stands. */
interface Attempt {
  /** The request is out with the choices as they were, so they wait. */
  publishing: boolean;
  /** Why the map is not published, or that nobody knows. */
  note: string | null;
}

export interface Draft extends Attempt {
  choices: ReaderChoices;
  pick: (change: Picked) => void;
  tell: (change: Partial<Attempt>) => void;
  /** Ends with the map's page. */
  ended: () => AbortSignal | undefined;
}

const Kept = createContext<Draft | null>(null);

const fresh = (of: string) => ({ of, picked: NOTHING_PICKED, publishing: false, note: null as string | null });

function useKept(map: OfMap): Draft {
  const { theme } = useTheme();
  const [kept, setKept] = useState(() => fresh(map.id));
  if (kept.of !== map.id) setKept(fresh(map.id));
  else if (map.published && (kept.picked !== NOTHING_PICKED || kept.note !== null)) setKept({ ...kept, picked: NOTHING_PICKED, note: null });
  const { picked, publishing, note } = kept;
  const pick = useCallback((change: Picked) => setKept((now) => ({ ...now, picked: { ...now.picked, ...change } })), []);
  // An answer that comes late says nothing about the map that is open by then.
  const tell = useCallback((change: Partial<Attempt>) => setKept((now) => (now.of === map.id ? { ...now, ...change } : now)), [map.id]);
  const life = useRef<AbortController | null>(null);
  useEffect(() => {
    const page = life.current = new AbortController();
    return () => page.abort();
  }, [map.id]);
  const ended = useCallback(() => life.current?.signal, []);
  return useMemo(() => ({ choices: draftChoices(picked, theme), publishing, note, pick, tell, ended }), [picked, theme, publishing, note, pick, tell, ended]);
}

/**
 * What a draft is going to be published with, for the Publish panel, which
 * sets it, and for the preview, which shows the page with it; and how the
 * publishing stands, since a request outlives the panel it was sent from. It
 * stands around the builder: the panel goes with every closing, and its
 * button with the change to a phone's form, and neither takes any of it
 * along. Nothing of it is stored, so it is gone with the map's page, and once
 * the map is published it has done its work.
 */
export function DraftChoicesProvider({ map, children }: { map: OfMap; children: ReactNode }) {
  return <Kept.Provider value={useKept(map)}>{children}</Kept.Provider>;
}

/** A panel drawn without a builder around it keeps them itself, for as long
 * as it is there. */
export function useDraft(map: OfMap): Draft {
  const own = useKept(map);
  return useContext(Kept) ?? own;
}

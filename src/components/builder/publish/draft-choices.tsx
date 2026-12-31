"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { MapWithLayers, PublishedTheme } from "@/lib/metadata/maps";
import { useOpenSaves } from "../../auth/open-saves";
import { useTheme } from "../../theme";
import { useOtherOwner } from "../map-owner";
import { draftChoices, type Picked, type ReaderChoices } from "./reader-options";
import { DraftChoiceStore, type ChoicesHeld } from "./saved-choices";

/** How the publishing of a draft stands. */
interface Attempt {
  /** The request is out with the choices as they were, so they wait. */
  publishing: boolean;
  /** Why the map is not published, or that nobody knows. */
  note: string | null;
}

export interface Draft extends Attempt {
  choices: ReaderChoices;
  /** What is chosen is known: until then nothing is shown as chosen. */
  known: boolean;
  /** Why the choices were not read, are not stored, or are others by now. */
  trouble: ChoicesHeld["trouble"];
  again: () => void;
  dismiss: () => void;
  pick: (change: Picked) => void;
  /** Reads what is stored now, for a panel that opens. */
  look: () => void;
  /** What a publication made now has to state, or why it is not to be made.
   * The choices are stored by then and are what the panel shows, so the call
   * leaves them out and puts none over a newer one. The mode the app is in
   * goes along where nobody has chosen one. */
  stated: () => Promise<{ states: { theme?: PublishedTheme } } | { why: string }>;
  tell: (change: Partial<Attempt>) => void;
  /** Ends with the map's page. */
  ended: () => AbortSignal | undefined;
}

const Kept = createContext<Draft | null>(null);

const fresh = (map: MapWithLayers) => ({ of: map.id, published: map.published, store: new DraftChoiceStore(map.id), publishing: false, note: null as string | null });

/** `standby`: another one around it has them. */
function useKept(map: MapWithLayers, standby: boolean): Draft {
  const { theme } = useTheme();
  const [kept, setKept] = useState(() => fresh(map));
  if (kept.of !== map.id) setKept(fresh(map));
  // Published, a draft's choices have done their work; unpublished, the map
  // has those of its publication, which may have changed since.
  else if (kept.published !== map.published) setKept({ ...fresh(map), publishing: kept.publishing });
  const { store, publishing, note } = kept;
  const { saved, picked, trouble } = useSyncExternalStore(store.subscribe, store.now, store.now);
  useOpenSaves({ open: store.open, refused: store.refused });
  // They are the owner's: nobody else asks for them.
  const mine = useOtherOwner(map) === null;
  const asks = !standby && !map.published && mine;
  const look = useCallback(() => { if (asks) store.look(); }, [asks, store]);
  useEffect(look, [look]);
  // An answer that comes late says nothing about the map that is open by then.
  const tell = useCallback((change: Partial<Attempt>) => setKept((now) => (now.of === map.id ? { ...now, ...change } : now)), [map.id]);
  const stated = useCallback(async () => {
    const saved = await store.toPublish();
    if ("why" in saved) return saved;
    return { states: saved.theme === null && !saved.published ? { theme } : {} };
  }, [store, theme]);
  const life = useRef<AbortController | null>(null);
  useEffect(() => {
    const page = life.current = new AbortController();
    return () => page.abort();
  }, [map.id]);
  const ended = useCallback(() => life.current?.signal, []);
  return useMemo(() => ({
    choices: draftChoices(picked, saved, theme), known: !asks || saved !== null, trouble, again: store.again, dismiss: store.dismiss, pick: store.pick, look, stated,
    publishing, note, tell, ended,
  }), [picked, saved, theme, asks, trouble, store, look, stated, publishing, note, tell, ended]);
}

/**
 * What a draft is going to be published with, for the Publish panel, which
 * sets it, and for the preview, which shows the page with it; and how the
 * publishing stands, since a request outlives the panel it was sent from. It
 * stands around the builder: the panel goes with every closing, and its
 * button with the change to a phone's form, and neither takes any of it
 * along. The choices are stored with the map as they are made, so they are
 * there again after a reload and after Unpublish.
 */
export function DraftChoicesProvider({ map, children }: { map: MapWithLayers; children: ReactNode }) {
  return <Kept.Provider value={useKept(map, false)}>{children}</Kept.Provider>;
}

/** A panel drawn without a builder around it keeps them itself, for as long
 * as it is there. */
export function useDraft(map: MapWithLayers): Draft {
  const around = useContext(Kept);
  const own = useKept(map, around !== null);
  return around ?? own;
}

"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { MapWithLayers, PublishedTheme } from "@/lib/metadata/maps";
import { useOpenSaves } from "../../auth/open-saves";
import { useEditorRequest } from "../../document-editor-context";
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
  /** What is chosen for a draft is known: until then a preview of it waits. */
  known: boolean;
  /** The choices were read, of a draft or of a published map. */
  read: boolean;
  /** The map's revision as they were read. */
  readAt: string | undefined;
  /** Why the choices were not read, are not stored, or are others by now. */
  trouble: ChoicesHeld["trouble"];
  again: () => void;
  dismiss: () => void;
  pick: (change: Picked) => void;
  /** Reads what is stored now, for a panel that opens. */
  look: () => void;
  /** The panel closes. */
  closes: () => void;
  /** What a publication made now has to state, or why it is not to be made,
   * or that the map is public already.
   * The choices are stored by then, so the call leaves them out and names the
   * revision of the ones the panel shows. The mode the app is in goes along
   * where nobody has chosen one. */
  stated: () => Promise<{ states: { theme?: PublishedTheme; settingsRevision: string } } | { why: string; published?: boolean } | "published">;
  /** The server had others by then, and published nothing. */
  outdated: () => Promise<"published" | { why: string }>;
  tell: (change: Partial<Attempt>) => void;
  /** Ends with the map's page. */
  ended: () => AbortSignal | undefined;
}

const Kept = createContext<Draft | null>(null);

const fresh = (map: MapWithLayers) => ({ of: map.id, published: map.published, store: new DraftChoiceStore(map.id), publishing: false, note: null as string | null });

/** `standby`: another one around it has them. */
function useKept(map: MapWithLayers, standby: boolean): Draft {
  const { theme } = useTheme();
  const request = useEditorRequest();
  const [kept, setKept] = useState(() => fresh(map));
  if (kept.of !== map.id) setKept(fresh(map));
  // Published, a draft's choices have done their work; unpublished, the map
  // has those of its publication, which may have changed since.
  else if (kept.published !== map.published) setKept({ ...fresh(map), publishing: kept.publishing });
  const { store, publishing, note } = kept;
  const { saved, picked, trouble } = useSyncExternalStore(store.subscribe, store.now, store.now);
  useOpenSaves({ open: store.open, refused: store.refused });
  useEffect(() => { if (map.published) store.through(request); }, [store, request, map.published]);
  // They are the owner's: nobody else asks for them. A preview of a draft
  // needs them without the panel.
  const mine = useOtherOwner(map) === null && !standby;
  const asks = mine && !map.published;
  const look = useCallback(() => { if (mine) store.look(); }, [mine, store]);
  useEffect(() => { if (asks) look(); }, [asks, look]);
  // An answer that comes late says nothing about the map that is open by then.
  const tell = useCallback((change: Partial<Attempt>) => setKept((now) => (now.of === map.id ? { ...now, ...change } : now)), [map.id]);
  const stated = useCallback(async () => {
    const saved = await store.toPublish();
    if (saved === "published" || "why" in saved) return saved;
    return { states: { ...(saved.theme === null && { theme }), settingsRevision: saved.revision } };
  }, [store, theme]);
  const life = useRef<AbortController | null>(null);
  useEffect(() => {
    const page = life.current = new AbortController();
    return () => page.abort();
  }, [map.id]);
  const ended = useCallback(() => life.current?.signal, []);
  return useMemo(() => ({
    choices: draftChoices(picked, saved, theme), known: !asks || saved !== null, read: saved !== null, readAt: saved?.editRevision,
    trouble, again: store.again, dismiss: store.dismiss, pick: store.pick, look, closes: store.closes, stated, outdated: store.outdated,
    publishing, note, tell, ended,
  }), [picked, saved, theme, asks, trouble, store, look, stated, publishing, note, tell, ended]);
}

/**
 * What a draft is going to be published with, or what a published map's
 * readers have, for the Publish panel, which sets it, and for the preview,
 * which shows the page with it; and how the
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

"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { useTheme } from "../../theme";
import { draftChoices, NOTHING_PICKED, type Picked, type ReaderChoices } from "./reader-options";

interface DraftChoices {
  choices: ReaderChoices;
  pick: (change: Picked) => void;
}

const Kept = createContext<DraftChoices | null>(null);

/**
 * What a draft is going to be published with, for the Publish panel, which
 * sets it, and for the preview, which shows the page with it. It stands
 * around the builder: the panel goes with every closing, and its button with
 * the change to a phone's form, and neither takes a choice along. Nothing of
 * it is stored, so it is gone with the map's page, and once the map is
 * published it has done its work.
 */
export function DraftChoicesProvider({ map, children }: { map: Pick<MapWithLayers, "id" | "published">; children: ReactNode }) {
  const { theme } = useTheme();
  const [kept, setKept] = useState({ of: map.id, picked: NOTHING_PICKED });
  if (kept.of !== map.id || (map.published && kept.picked !== NOTHING_PICKED)) setKept({ of: map.id, picked: NOTHING_PICKED });
  const pick = useCallback((change: Picked) => setKept((now) => ({ ...now, picked: { ...now.picked, ...change } })), []);
  const value = useMemo(() => ({ choices: draftChoices(kept.picked, theme), pick }), [kept.picked, theme, pick]);
  return <Kept.Provider value={value}>{children}</Kept.Provider>;
}

/** Drawn without a builder around it, a panel has what a first publish
 * starts with, and nothing to keep a choice in. */
export function useDraftChoices(): DraftChoices {
  const kept = useContext(Kept);
  const { theme } = useTheme();
  return kept ?? { choices: draftChoices(NOTHING_PICKED, theme), pick: () => {} };
}

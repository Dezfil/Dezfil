"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { acceptedDocumentFacts } from "../../accepted-document-facts";
import { readApiError } from "../../api";
import { askOwner } from "../../document-states/ask-owner";
import { saverOf } from "../../document-states/saver";
import { useLaterVersion } from "../../document-states/use-later-version";
import type { LastChange } from "../../sharing/LastChanged";
import type { PersonLabel } from "../../sharing/people";
import { useSignedInSqlName } from "../../sharing/signed-in";
import { historyOff, type HistoryOff } from "../shared-history";
import type { useBuilderMutations } from "../use-builder-mutations";
import type { UnsavedOnMap } from "./marks";
import { asDrawn } from "./as-drawn";
import { useUnsaved } from "./use-unsaved-map";

/** Who changed the map last, and when. */
async function fetchMapChange(id: string): Promise<LastChange> {
  const response = await fetch(`/api/maps/${id}`, { cache: "no-store" });
  if (!response.ok) throw new Error(await readApiError(response));
  return acceptedDocumentFacts(await response.json());
}

export interface MapStates {
  /** What is not saved, for the marks and the cards. */
  unsaved: UnsavedOnMap;
  askLater: () => void;
  /** The map with who saved it last, as the header says it: the newer
   * version's, once somebody has saved one. */
  headed: <M extends MapWithLayers>(map: M) => M;
  /** The map as its stage draws it. */
  drawn: MapWithLayers | null;
  /** Why Undo and Redo are off, with who saved the newer version. */
  off: HistoryOff | null;
}

/** The state a map is in once somebody saved a newer version of it, or a save
 * of it was refused. */
export function useMapStates(mapId: string, mutations: ReturnType<typeof useBuilderMutations>, map: MapWithLayers | null): MapStates {
  const { sequence, stale, kept, savedMap, legendLive } = mutations;
  const read = useCallback(() => fetchMapChange(mapId), [mapId]);
  const { later, known, askLater } = useLaterVersion(sequence, stale, read);
  useSyncExternalStore(sequence.subscribe, sequence.lost, sequence.lost);
  const reader = useSignedInSqlName();
  const found = useUnsaved({ stale, kept, saved: savedMap, held: map, typed: legendLive });
  const ask = askOwner({ noun: "map", owner: (map as { owner?: PersonLabel } | null)?.owner, reader });
  const unsaved = useMemo(() => ({ ...found, ask, saver: later === undefined ? undefined : saverOf(later, acceptedDocumentFacts(savedMap), reader) }), [found, ask, later, savedMap, reader]);
  const headed = useCallback(<M extends MapWithLayers>(shown: M): M => (known ? { ...shown, ...known } : shown), [known]);
  const drawn = useMemo(() => asDrawn(map, stale ? null : kept), [map, stale, kept]);
  return { unsaved, askLater, headed, drawn, off: historyOff(sequence, unsaved.saver) };
}

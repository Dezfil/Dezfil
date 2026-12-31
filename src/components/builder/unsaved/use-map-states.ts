"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import { acceptedDocumentFacts } from "../../accepted-document-facts";
import { readApiError } from "../../api";
import { askOwner } from "../../document-states/ask-owner";
import type { Part } from "../../document-states/halt";
import { saverOf } from "../../document-states/saver";
import { DocumentGone, useLaterVersion, type DocumentAnswer } from "../../document-states/use-later-version";
import type { PersonLabel } from "../../sharing/people";
import { useSignedInSqlName } from "../../sharing/signed-in";
import { historyOff, type HistoryOff } from "../shared-history";
import type { useBuilderMutations } from "../use-builder-mutations";
import type { UnsavedOnMap } from "./marks";
import { asDrawn } from "./as-drawn";
import { removalOf } from "./removal-of";
import { useUnsaved } from "./use-unsaved-map";
import { useWaitingTimeline } from "./use-waiting-timeline";

/** Who changed the map last, and when, and whether a layer is still on it. */
async function fetchMapChange(id: string, part: Part | null): Promise<DocumentAnswer> {
  const response = await fetch(`/api/maps/${id}`, { cache: "no-store" });
  if (response.status === 404) throw new DocumentGone();
  if (!response.ok) throw new Error(await readApiError(response));
  const map = await response.json() as MapWithLayers;
  const facts = acceptedDocumentFacts(map);
  return !part || map.layers.some((layer) => layer.id === part.id) ? facts : { ...facts, without: await removalOf(id, part.id) };
}

export interface MapStates extends ReturnType<typeof useWaitingTimeline> {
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
export function useMapStates(mapId: string, mutations: ReturnType<typeof useBuilderMutations>, map: MapWithLayers | null, widgets: readonly MapWidget[] | null = null): MapStates {
  const { sequence, stale, kept, savedMap, legendLive, serverMapRef } = mutations;
  const read = useCallback((part: Part | null) => fetchMapChange(mapId, part), [mapId]);
  // The last map this page was answered with still holds the layer.
  const named = useCallback((part: Part) => serverMapRef.current?.layers.find((layer) => layer.id === part.id)?.name ?? null, [serverMapRef]);
  const reader = useSignedInSqlName();
  const { later, known, askLater } = useLaterVersion(sequence, stale, read, { reader, named });
  useSyncExternalStore(sequence.subscribe, sequence.why, sequence.why);
  const found = useUnsaved({ stale, lost: sequence.accessLost, kept, saved: savedMap, held: map, typed: legendLive, open: widgets });
  const ask = askOwner({ noun: "map", owner: (map as { owner?: PersonLabel } | null)?.owner, reader });
  const unsaved = useMemo(() => ({ ...found, ask, saver: later === undefined ? undefined : saverOf(later, acceptedDocumentFacts(savedMap), reader) }), [found, ask, later, savedMap, reader]);
  const headed = useCallback(<M extends MapWithLayers>(shown: M): M => (known ? { ...shown, ...known } : shown), [known]);
  const timeline = useWaitingTimeline(map, savedMap), { timed } = timeline;
  const drawn = useMemo(() => asDrawn(timed, stale ? null : kept), [timed, stale, kept]);
  return { unsaved, askLater, headed, drawn, ...timeline, off: historyOff(sequence, unsaved.saver) };
}

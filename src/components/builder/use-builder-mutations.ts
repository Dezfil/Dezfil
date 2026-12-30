"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { awaitingHistory, type SharedHistory as HistoryAvailability } from "./shared-history";
import { HistoryFacts } from "./history-facts";
import { historyBeforeDrawing, readHistory } from "./read-history";
import { ShapeLane, type ReadStep } from "./draw/shape-lane";
import type { Bounds } from "@/lib/geo-bounds";
import { readApiError } from "../api";
import type { CameraHandle } from "../map/camera-handle";
import type { LegendLiveText } from "./LegendTab";
import { beingMade, renderBounds, type LayerRenderData } from "./render-data";
import { useOpensFramed } from "../map-opening";
import { loadFrames } from "./load-framing";
import type { ReplaceRenders } from "./use-layer-renders";
import { useMutationLane } from "./use-mutation-lane";
import { useMapHistory } from "./use-map-history";

import { acceptedMapWrite } from "./builder-write-response";
import { withoutRefusedLegendText } from "./refused-legend-text";
import { DocumentSequence } from "../document-sequence";
import { useSignedInSqlName } from "../sharing/signed-in";
import { goesOnWith } from "./newer-version";
import { readAgain } from "../read-again";

type StateSetter<T> = Dispatch<SetStateAction<T>>;

/** Shared truth for saves, history and the assistant's whole-map resync. */
export function useBuilderMutations({
  mapId, map, setMap, rendersRef, replaceRenders, setSelectedId, refreshLayer,
}: {
  mapId: string;
  map: MapWithLayers | null;
  setMap: StateSetter<MapWithLayers | null>;
  rendersRef: React.RefObject<Record<string, LayerRenderData>>;
  replaceRenders: ReplaceRenders;
  setSelectedId: StateSetter<string | null>;
  refreshLayer: (layerId: string) => Promise<void>;
}) {
  const sequence = useMemo(() => new DocumentSequence(mapId), [mapId]);
  const [reloadKey, setReloadKey] = useState(0);
  const [history, setHistoryState] = useState<HistoryAvailability>({ canUndo: false, canRedo: false });
  const { known, shapes } = useMemo(() => ({ mapId, known: new HistoryFacts(), shapes: new ShapeLane() }), [mapId]);
  const setHistory = useCallback<Dispatch<SetStateAction<HistoryAvailability>>>((next) => {
    const value = typeof next === "function" ? next(known.facts) : next;
    known.learn(value); setHistoryState(value);
  }, [known]);
  const [historyRead, requestHistory] = useState(0);
  const askHistory = useCallback(() => requestHistory(value => value + 1), []);
  const awaitHistory = useCallback(() => { known.moved(); setHistory(awaitingHistory); }, [known, setHistory]);
  const edited = useCallback(() => { awaitHistory(); askHistory(); }, [awaitHistory, askHistory]);
  useEffect(() => {
    if (!historyRead || sequence.stale) return;
    let cancelled = false;
    const revision = sequence.revision, { at } = known;
    void readHistory(mapId).then(facts => {
      if (!facts || cancelled || facts.editRevision !== revision || sequence.revision !== revision) return;
      if (known.at === at) setHistory(facts);
    });
    return () => { cancelled = true; };
  }, [mapId, sequence, known, historyRead, setHistory]);
  const authoritativeLayersRef = useRef<Record<string, Layer>>({});
  // Response application is newest-wins per object. A map response
  // embeds the whole layer set as it stood when the server read it, so
  // applying one wholesale can revert a layer its own lane has since
  // confirmed — and then poison the authoritative ref the next commit
  // diffs against. Every confirmation takes a ticket from this counter;
  // a response only speaks for layers nobody confirmed after it was
  // sent.
  const truthSeqRef = useRef(0);
  const layerConfirmedAtRef = useRef<Record<string, number>>({});
  // Structural changes take tickets too: a duplicate's copy must not be
  // removed, and a deletion must not be undone, by a map response sent
  // before they were confirmed.
  const layerRemovedAtRef = useRef<Record<string, number>>({});
  // Optimistic map-field edits (widgets, layer order) take tickets so an
  // earlier response's echo cannot regress them while their own write is
  // still queued — a further edit built from the regressed state would
  // durably drop the queued one.
  const mapFieldEditedAtRef = useRef<
    Partial<Record<"widgets" | "layerOrder" | "legendOrder", number>>
  >({});
  /** The counter's value when the current map state was produced. */
  const mapAppliedAtRef = useRef(0);
  // The last server-confirmed map body: what queued patch bodies merge
  // against when their turn starts, and what the builder falls back to
  // when even the reconciliation read fails — optimistic state must not
  // stand indefinitely as if accepted.
  const serverMapRef = useRef<MapWithLayers | null>(null);
  // Bumped by every whole-map resync (load, applied history step). A save
  // whose request predates the bump may not apply its echo — the resync
  // already holds newer truth, and a stale echo would revert it (two
  // writers converge).
  const reloadEpochRef = useRef(0);
  const savedMap = useSyncExternalStore(sequence.subscribe, () => sequence.stale ? serverMapRef.current : null, () => null);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  // The layers of drawings begun on this page. The shape that brings one is
  // drawn where the person looks: the load that shows it leaves the map there.
  const drawnHereRef = useRef(new Set<string>());
  const reloadDrawn = useCallback((layerId: string) => {
    drawnHereRef.current.add(layerId);
    reload();
  }, [reload]);

  // In-progress Legend-tab text, mirrored to the canvas legend on every
  // keystroke; a layer's entry clears when its save echoes back, at which
  // point persisted and live text agree anyway. A field sent undefined
  // leaves the entry, and an entry left empty goes.
  const [legendLive, setLegendLive] = useState<Record<string, LegendLiveText>>(
    {},
  );
  const onLegendLive = useCallback((id: string, text: LegendLiveText) => {
    setLegendLive((prev) => {
      const merged: Record<string, unknown> = { ...prev[id], ...text };
      for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
      if (Object.keys(merged).length) return { ...prev, [id]: merged as LegendLiveText };
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);
  // A recovered read is authoritative for live text too: the lane
  // discards an entry that was waiting for a lost response rather than
  // leaving it over stale state.
  const clearLegendLive = useCallback((layerId: string, accepted?: Layer) => {
    setLegendLive((prev) => {
      if (!(layerId in prev)) return prev;
      if (accepted && Object.entries(prev[layerId]).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(accepted[key as keyof Layer]))) return prev;
      const next = { ...prev };
      delete next[layerId];
      return next;
    });
  }, []);

  // Once a save is refused the page holds its text with the layer: the live
  // text it carried leaves, title, label slot and variable name each. Text
  // typed or saved since stays.
  const retireLegendLive = useCallback((layerId: string, refused: Record<string, unknown>, held: Layer | undefined) => {
    setLegendLive((prev) => {
      const live = prev[layerId];
      if (!live) return prev;
      const kept = withoutRefusedLegendText(live, refused, held);
      if (JSON.stringify(kept) === JSON.stringify(live)) return prev;
      const next = { ...prev };
      if (Object.keys(kept).length) next[layerId] = kept;
      else delete next[layerId];
      return next;
    });
  }, []);

  // The mutation/recovery lane: the ordered write lanes with
  // verify-then-reconcile recovery, newest-wins response application,
  // lane-owned failure banners, and pending-saves accounting — extracted
  // beside MapBuilder (use-mutation-lane.ts), sharing the truth refs above.
  const {
    stale, drafts,
    kept, dismissKept,
    failures, failureTitles,
    fail,
    clearFailure,
    pendingSaves,
    track,
    applyMapResponse,
    patchMap,
    patchLayer,
  } = useMutationLane({
    mapId,
    sequence,
    map,
    setMap,
    rendersRef,
    authoritativeLayersRef,
    truthSeqRef,
    layerConfirmedAtRef,
    layerRemovedAtRef,
    mapFieldEditedAtRef,
    mapAppliedAtRef,
    serverMapRef,
    reloadEpochRef,
    refreshLayer,
    edited,
    clearLegendLive,
    retireLegendLive,
  });

  const settledLayer = useCallback((layerId: string): Layer | null =>
    drafts.waits(layerId) ? null : authoritativeLayersRef.current[layerId] ?? null,
  [drafts]);
  const keepsLayer = useCallback((layerId: string): boolean => drafts.keeps(`layer:${layerId}`), [drafts]);

  /** The layer a new gesture starts from: as the server last answered with
   * it, and once a change of it was refused, as this page holds it, so the
   * gesture does not put the unsaved change back. */
  const heldLayer = useCallback((layerId: string): Layer | undefined =>
    (sequence.stale || drafts.keeps(`layer:${layerId}`)) && serverMapRef.current ? drafts.apply(serverMapRef.current).layers.find((layer) => layer.id === layerId)
      : authoritativeLayersRef.current[layerId],
  [sequence, drafts]);

  const reader = useSignedInSqlName();
  /** Whether the page may go on with a map it has read again; else it stops,
   * and says who was faster. */
  const goesOn = useCallback((read: MapWithLayers, assistant = false): boolean => {
    if (goesOnWith(read, { drafts, known: serverMapRef.current, reader, assistant })) return true;
    sequence.halt();
    return false;
  }, [drafts, reader, sequence]);

  const send = useCallback((kind: "edit" | "step", input: RequestInfo | URL, init?: RequestInit) => sequence.enqueue(async () => {
    const response = await sequence.writeFetch(input, init);
    if (response.ok) {
      const body: unknown = await response.clone().json().catch(() => null);
      sequence.accept(body);
      serverMapRef.current = acceptedMapWrite(serverMapRef.current, String(input), init?.method ?? "GET", body);
      if (serverMapRef.current) authoritativeLayersRef.current = Object.fromEntries(serverMapRef.current.layers.map((layer) => [layer.id, layer]));
      if ((init?.method ?? "GET") !== "GET" && kind === "edit") edited();
    }
    return response;
  }, kind), [sequence, edited]);
  const request = useCallback<typeof fetch>((input, init) => send("edit", input, init), [send]);
  /** The same for the shape that makes a new drawing: an undo pressed
   * meanwhile means that shape, and waits for it. */
  const drawRequest = useCallback<typeof fetch>((input, init) => send("step", input, init), [send]);

  /** A shape drawn, moved or deleted here is stored, and this is its step:
   * the newest there is, unless the map was edited since the shape was sent. */
  const drew = useCallback((step: ReadStep | null, sentIn: number) => {
    if (step) known.made(step.id);
    if (!step || known.round !== sentIn) { edited(); return; }
    setHistory({ canUndo: true, canRedo: false, editRevision: sequence.revision ?? undefined,
      undoTarget: { eligible: true, reason: null, steps: [step] }, redoTarget: null });
  }, [known, edited, setHistory, sequence]);

  const turn = useCallback((work: () => Promise<void>) => sequence.enqueue(async () => {
    if (sequence.stale) throw new Error(sequence.haltMessage);
    await work();
    if (sequence.stale) return;
    // The turn has settled while later editor intent still waits. Install the
    // accepted document before releasing that intent; never stamp old payloads.
    const reading = fetch(`/api/maps/${mapId}`, { cache: "no-store" }), asked = readHistory(mapId);
    const response = await reading;
    if (!response.ok) throw new Error(await readApiError(response));
    const body = await response.json() as MapWithLayers;
    if (!goesOn(body, true)) return;
    applyMapResponse(body, false, truthSeqRef.current);
    awaitHistory();
    const { at } = known;
    const facts = await historyBeforeDrawing(mapId, sequence.revision, asked);
    if (!facts) askHistory();
    else if (known.at === at) setHistory(facts);
    // The accepted document replaces the map, layers it removed included.
    const answers = await replaceRenders(body.layers.map((layer) => layer.id));
    if (facts && answers) known.drawn(facts, answers);
  }), [sequence, mapId, known, goesOn, applyMapResponse, replaceRenders, awaitHistory, askHistory, setHistory]);

  // Undo/redo — extracted to use-map-history.ts at the touch; the queue
  // and the keyboard binding live there.
  const { applyHistory } = useMapHistory({
    mapId,
    sequence,
    shapes,
    known,
    me: reader,
    track,
    applyMapResponse,
    reload,
    fail,
    clearFailure,
    setHistory,
    setSelectedId,
    replaceRenders,
  });

  return {
    stale, drafts, kept, dismissKept, savedMap, goesOn, turn, request, drawRequest, drew, shapes, known, sequence, settledLayer, keepsLayer, heldLayer, history, setHistory, edited, askHistory, reloadKey, reload, reloadDrawn, drawnHereRef,
    authoritativeLayersRef, truthSeqRef, layerConfirmedAtRef, layerRemovedAtRef,
    mapFieldEditedAtRef, mapAppliedAtRef, serverMapRef, reloadEpochRef,
    legendLive, onLegendLive, failures, failureTitles, fail, clearFailure, pendingSaves,
    track, applyMapResponse, patchMap, patchLayer, applyHistory,
  };
}

/** Loading after assistant mutations uses the same response fences as edits. */
export function useBuilderReload({
  mapId, mutations, recoverySeed, importFocusRef, setMap, setMapProjectId, replaceRenders, setFitBounds, whenPlaced, cameraRef,
}: {
  mapId: string;
  mutations: ReturnType<typeof useBuilderMutations>;
  recoverySeed?: import("./BuilderRecovery").BuilderSeed;
  importFocusRef: React.RefObject<{ active: boolean }>;
  setMap: StateSetter<MapWithLayers | null>;
  setMapProjectId: StateSetter<string | null>;
  replaceRenders: ReplaceRenders;
  setFitBounds: StateSetter<Bounds | null>;
  whenPlaced: (tell: (bounds: Bounds) => void) => void;
  cameraRef: React.RefObject<CameraHandle | null>;
}) {
  const {
    sequence, drafts, goesOn, reloadKey, truthSeqRef, authoritativeLayersRef, layerConfirmedAtRef,
    layerRemovedAtRef, mapFieldEditedAtRef, reloadEpochRef, mapAppliedAtRef,
    serverMapRef, clearFailure, setHistory, askHistory, known, fail, drawnHereRef,
  } = mutations;
  const initialSeed = useRef(recoverySeed);
  const opening = useOpensFramed();
  // As the page was served when the builder opened: a refresh after the
  // opening framed and saved the camera neither reloads nor reframes.
  const [framedOpening] = useState(opening);
  // The layers the last completed load brought, for this map; null until
  // one completes. A load cut short leaves it, so the next one still sees
  // a newly added layer as new.
  const loadedLayersRef = useRef<{ mapId: string; ids: ReadonlySet<string> } | null>(null);
  // Load the map and every layer's render data.
  useEffect(() => {
    let cancelled = false;
    void sequence.enqueue(async () => {
      try {
        if (sequence.stale) return;
        // Authority demands fresh truth: if a write confirms while the
        // read is on the wire, the body may predate it — re-read rather
        // than install a snapshot that would regress the accepted edit.
        // Contention is transient; the cap only guards a pathological
        // edit storm.
        const recoverySeed = initialSeed.current;
        initialSeed.current = undefined;
        const { at } = known;
        let asked = recoverySeed && Promise.resolve(recoverySeed.history);
        let body!: MapWithLayers;
        for (let attempt = 0; attempt < 3; attempt++) {
          const seqAtStart = truthSeqRef.current;
          const reading = recoverySeed ? Response.json(recoverySeed.map) : readAgain(`/api/maps/${mapId}`);
          // Asked for with the map, so the drawings seldom wait for it.
          asked ??= readHistory(mapId);
          const response = await reading;
          if (!response.ok) throw new Error(await readApiError(response));
          body = (await response.json()) as MapWithLayers & {
            projectId?: string | null;
          };
          if (cancelled) return;
          if (truthSeqRef.current === seqAtStart) break;
        }
        if (!goesOn(body)) return;
        authoritativeLayersRef.current = Object.fromEntries(
          body.layers.map((layer) => [layer.id, layer]),
        );
        // A load is authoritative for the whole map: it supersedes every
        // lane confirmation, so a late response cannot drag it back
        // (this is also the assistant's resync path).
        layerConfirmedAtRef.current = {};
        layerRemovedAtRef.current = {};
        mapFieldEditedAtRef.current = {};
        truthSeqRef.current += 1;
        reloadEpochRef.current += 1;
        mapAppliedAtRef.current = truthSeqRef.current;
        // A press that waits for this reading knew the map as it was.
        if (sequence.revision !== (body as { editRevision?: string }).editRevision) known.moved();
        sequence.accept(body);
        serverMapRef.current = body;
        // What was refused, or still waits its turn, stands over it.
        setMap(drafts.apply(body));
        setMapProjectId(
          (body as { projectId?: string | null }).projectId ?? null,
        );
        // A recovered reload clears the load lane's standing failure —
        // its banner must not outlive the condition.
        clearFailure("load");
        // The undo/redo buttons, and what the drawings below will show of it.
        const facts = await historyBeforeDrawing(mapId, sequence.revision, asked!);
        if (cancelled) return;
        if (!facts) askHistory();
        else if (known.at === at) setHistory(facts);
        const answers = await replaceRenders(
          body.layers.map((l) => l.id),
          { seed: recoverySeed?.renders, cancelled: () => cancelled },
        );
        if (!answers) return;
        if (facts) known.drawn(facts, answers);
        const loaded = body.layers.map((l) => l.id);
        const previous = loadedLayersRef.current?.mapId === mapId ? loadedLayersRef.current.ids : null;
        loadedLayersRef.current = { mapId, ids: new Set(loaded) };
        // Frame the data once it has loaded, when this load frames at all
        // (load-framing.ts). Done here in the load handler, not a reactive
        // effect. During an import's focus window the camera belongs to the
        // newly added layers — no global reframe.
        const elsewhere = loaded.filter((id) => !drawnHereRef.current.has(id));
        if (loadFrames(previous, elsewhere, framedOpening) && !importFocusRef.current.active) {
          const b = renderBounds(Object.values(answers));
          if (b) setFitBounds([...b] as Bounds);
          // Tiles still being made do not say where they lie: framed once they
          // are there, unless a person has moved the map by then.
          else if (Object.values(answers).some(beingMade))
            whenPlaced((placed) => { if (!cameraRef.current?.moved()) setFitBounds([...placed]); });
        }
      } catch (e) {
        if (!cancelled)
          fail("load", e instanceof Error ? e.message : "Failed to load map");
      }
    }, "step");
    return () => {
      cancelled = true;
    };
  }, [sequence, known, drafts, goesOn, mapId, reloadKey, recoverySeed, clearFailure, fail, importFocusRef, truthSeqRef, authoritativeLayersRef, layerConfirmedAtRef, layerRemovedAtRef, mapFieldEditedAtRef, reloadEpochRef, mapAppliedAtRef, serverMapRef, drawnHereRef, setMap, setMapProjectId, setHistory, askHistory, replaceRenders, setFitBounds, framedOpening, whenPlaced, cameraRef]);

}

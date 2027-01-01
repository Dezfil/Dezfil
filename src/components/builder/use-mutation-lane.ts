"use client";

import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { CHANGE_GROUP_HEADER } from "@/lib/api/change-group";
import { randomId } from "@/lib/random-id";
import { acceptedDocumentFacts } from "../accepted-document-facts";
import type { LayerRenderData } from "./render-data";
import { BuilderDrafts, storedAlready, type DraftLane } from "./builder-drafts";
import { confirmsLayerPatch, confirmsMapPatch } from "./map-save-recovery";
import { refusalReason, type FailureWords } from "./unsaved/refused-save";
import { withoutRefusedLayerWrite, withoutRefusedMapWrite } from "./refused-write";
import type { DocumentSequence } from "../document-sequence";
import { settingIntent } from "./setting-intent";
import { readStored, saveUntilAnswered } from "../save-again";
import { layerEditNeedsRender, mapEditRenders } from "./render-field-refresh";

/** Who raised a failure — and therefore who owns clearing it. */
export const FAILURE_LANES = [
  "load",
  "layer",
  "history",
  "preview",
  // Fitting's own lane: asking the server for an extent can fail, and
  // that is not a mutation — borrowing the map lane would let a failed
  // camera move look like a failed save.
  "fit",
  // The published map's own lane. It has to be here rather than inside
  // the publish popover: the theme sync runs whenever a published map is
  // open, and the popover exists only while it is open — a failure raised
  // there would vanish with the dismissal.
  "publish",
] as const;
export type FailureLane = (typeof FAILURE_LANES)[number];
/** The static lanes plus one lane per layer (spec banners have
 * owners — success on one layer must not clear another layer's standing
 * failure). The bare "layer" lane remains the add-layer path's, which has
 * no id yet. */
export type FailureKey = FailureLane | `layer:${string}`;

/** What became of a write of the map: the map as the server has it with that,
 * or that it is not stored, or that somebody took the refused change back. */
export type SaveAnswer = { stored: MapWithLayers } | "refused" | "dismissed";

/** How one write of the map goes out. */
export interface MapSave {
  /** A distinct history gesture: without a group, two
   * same-shape writes inside the server's coalescing window merge
   * into one step — a legend move followed quickly by its reset
   * would undo to nothing. */
  changeGroup?: string;
  /** What the server is sent, where it takes by reference what the
   * map will hold (a library style by its id). The request stays
   * what the map holds: the optimistic map, its drafts and a lost
   * response's confirmation all read it, so the builder never draws
   * a reference as if it were the stored value. */
  sends?: Record<string, unknown>;
  /** For a write whose stored value the server derives in part (a
   * pasted style's credit, read again at save): the request as the
   * map read back after a lost answer would hold it. The rest of the
   * read must still match the request exactly. */
  adopt?: (request: Record<string, unknown>, read: MapWithLayers) => Record<string, unknown>;
  /** Hears what became of it, and after a refusal of each later try. */
  answered?: (answer: SaveAnswer) => void;
}
/** How one write of a layer goes out. */
interface LayerSave { skipRefresh?: boolean; separateHistoryStep?: boolean; skipUnchanged?: boolean }

/**
 * The mutation/recovery lane — kept beside MapBuilder instead of inside
 * it (the decomposition rule). Owns the ordered map-level
 * write lane and the per-layer ordering boundaries, the
 * verify-then-reconcile recovery on every uncertain outcome, newest-wins
 * per-object response application, the lane-owned dismissible failure
 * banners, and the pending-saves accounting behind the header's Saving…
 * whisper.
 *
 * The truth refs (tickets, before-image, epoch) stay declared in
 * useBuilderMutations and arrive here as parameters: the load effect and the
 * structural mutations (duplicate, delete, reorder, widget edits) take
 * tickets on the same counters, so those refs are genuinely shared state,
 * not lane internals.
 */
export function useMutationLane({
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
}: {
  mapId: string;
  sequence: DocumentSequence;
  /** Current map state — the lane keeps the authoritative per-layer ref
   * in step with it (newest-wins). */
  map: MapWithLayers | null;
  setMap: Dispatch<SetStateAction<MapWithLayers | null>>;
  /** Layer render data by id — the lanes consult it to decide whether an
   * edit reshapes a tiled archive's projection or needs a field an inline
   * render lacks. */
  rendersRef: RefObject<Record<string, LayerRenderData>>;
  authoritativeLayersRef: RefObject<Record<string, Layer>>;
  truthSeqRef: RefObject<number>;
  layerConfirmedAtRef: RefObject<Record<string, number>>;
  layerRemovedAtRef: RefObject<Record<string, number>>;
  mapFieldEditedAtRef: RefObject<
    Partial<Record<"widgets" | "layerOrder" | "legendOrder", number>>
  >;
  mapAppliedAtRef: RefObject<number>;
  serverMapRef: RefObject<MapWithLayers | null>;
  reloadEpochRef: RefObject<number>;
  refreshLayer: (layerId: string) => Promise<void>;
  /** Whole-map resync — the recovery of last resort for structural
   * uncertainty. */
  /** Any successful edit enables undo and clears redo. */
  edited: () => void;
  /** Discards a layer's in-progress Legend-tab text — a recovered read
   * is authoritative for it too. */
  clearLegendLive: (layerId: string, accepted?: Layer) => void;
  /** Retires the Legend-tab text a refused write carried: the layer holds
   * it from then on. */
  retireLegendLive: (layerId: string, refused: Record<string, unknown>, held: Layer | undefined) => void;
}) {
  // One document's drafts: another map's never draw over this one.
  const drafts = useMemo(() => new BuilderDrafts(sequence), [sequence]);
  // What was refused and still stands on this page, read again whenever the
  // stored map under it changes.
  const kept = useSyncExternalStore(drafts.subscribe, () => drafts.standing(serverMapRef.current), () => null);
  const stale = useSyncExternalStore(sequence.subscribe, sequence.snapshot, sequence.snapshot);
  // Failures are keyed by the lane that raised them. One shared string
  // meant nine writers and a single clearer, so "the layer save could
  // not be confirmed" outlived its condition until the user happened to
  // change the basemap. A lane clears its own message on its next
  // success; the reader can dismiss any of them.
  const [failures, setFailures] = useState<
    Partial<Record<FailureKey, string>>
  >({});
  // The heading a failure has on its card, and its number in the order they
  // came, so the newest is announced, one with the same words as before too.
  const [failureTitles, setFailureTitles] = useState<Partial<Record<FailureKey, { title: string; nth: number }>>>({});
  const failed = useRef(0);
  const fail = useCallback((lane: FailureKey, message: string | FailureWords) => {
    const { title, text } = typeof message === "string" ? { title: "", text: message } : message;
    setFailures((f) => ({ ...f, [lane]: text }));
    const nth = ++failed.current;
    setFailureTitles((f) => ({ ...f, [lane]: { title, nth } }));
  }, []);
  const clearFailure = useCallback((lane: FailureKey) => {
    setFailures((f) => {
      if (!(lane in f)) return f;
      const next = { ...f };
      delete next[lane];
      return next;
    });
  }, []);

  // Saved-state indicator: counts in-flight writes (top bar).
  const [pendingSaves, setPendingSaves] = useState(0);
  const track = useCallback(async <T>(work: Promise<T>): Promise<T> => {
    setPendingSaves((n) => n + 1);
    try {
      return await work;
    } finally {
      setPendingSaves((n) => n - 1);
    }
  }, []);

  // Every map-shaped response — save echoes, recovery reads, undo bodies —
  // lands through one application seam, so response discipline has a single
  // home.
  const applyMapResponse = useCallback(
    (
      body: MapWithLayers,
      changed: boolean,
      /** The counter's value when this response's request was sent.
       * `Infinity` marks a body that supersedes every lane — a reload or an
       * applied history step, authoritative for the whole map. */
      sentAt: number,
    ) => {
      if (sentAt === Infinity) {
        layerConfirmedAtRef.current = {};
        layerRemovedAtRef.current = {};
        mapFieldEditedAtRef.current = {};
        truthSeqRef.current += 1;
        reloadEpochRef.current += 1;
      }
      const layers = body.layers
        // A layer deleted after this response was sent must not return.
        .filter(
          (layer) => !((layerRemovedAtRef.current[layer.id] ?? -1) > sentAt),
        )
        .map((layer) => {
          const confirmedAt = layerConfirmedAtRef.current[layer.id];
          return confirmedAt !== undefined && confirmedAt > sentAt
            ? (authoritativeLayersRef.current[layer.id] ?? layer)
            : layer;
        });
      // A layer confirmed into existence after this response was sent
      // (a duplicate's copy) is absent from its embedded set — a stale
      // body must not remove it.
      for (const [id, confirmedAt] of Object.entries(
        layerConfirmedAtRef.current,
      )) {
        if (confirmedAt > sentAt && !layers.some((l) => l.id === id)) {
          const kept = authoritativeLayersRef.current[id];
          if (kept) layers.push(kept);
        }
      }
      mapAppliedAtRef.current = truthSeqRef.current;
      sequence.accept(body);
      authoritativeLayersRef.current = Object.fromEntries(layers.map((layer) => [layer.id, layer]));
      serverMapRef.current = { ...body, layers };
      setMap((current) => {
        let next = { ...body, layers };
        if (current) {
          // Map fields edited optimistically after this response was
          // sent keep the newer local value — their own echo is still in
          // the lane, and applying the older body would let a further
          // edit build from regressed state.
          if ((mapFieldEditedAtRef.current.widgets ?? -1) > sentAt) {
            next = { ...next, widgets: current.widgets };
          }
          if ((mapFieldEditedAtRef.current.layerOrder ?? -1) > sentAt) {
            const pos = new Map(current.layers.map((l, i) => [l.id, i]));
            next = {
              ...next,
              layers: [...next.layers].sort(
                (a, b) =>
                  (pos.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
                  (pos.get(b.id) ?? Number.MAX_SAFE_INTEGER),
              ),
            };
          }
          if ((mapFieldEditedAtRef.current.legendOrder ?? -1) > sentAt) {
            next = { ...next, legendOrder: current.legendOrder };
          }
        }
        return drafts.apply(next);
      });
      if (changed) edited();
    },
    [
      drafts,
      authoritativeLayersRef,
      sequence,
      edited,
      layerConfirmedAtRef,
      layerRemovedAtRef,
      mapAppliedAtRef,
      mapFieldEditedAtRef,
      reloadEpochRef,
      serverMapRef,
      setMap,
      truthSeqRef,
    ],
  );

  // A try takes its own turn, so the change that failed can take another one.
  const sendMapRef = useRef<(ticket: number, opts: MapSave) => Promise<boolean>>(async () => false);
  const sendMap = useCallback(
    (ticket: number, opts: MapSave): Promise<boolean> => {
      const made = Date.now();
      const refused = () => { opts.answered?.("refused"); return false; };
      return sequence.enqueue(async () => {
        if (sequence.stale) return refused();
        // A queued whole-object body (basemap group toggles) built at call
        // time would be stale by its turn — the earlier queued edit already
        // landed. The body is built from server truth as the turn starts, so
        // queued edits compose instead of reverting each other.
        const body = drafts.body(ticket, serverMapRef.current);
        // Something newer took its place, or it was taken back, meanwhile.
        if (!body) { refused(); return true; }
        // Taken inside the lane, immediately before the request goes out:
        // any layer confirmed after this point outranks what comes back.
        const sentAt = truthSeqRef.current;
        const epoch = reloadEpochRef.current;
        const before = serverMapRef.current;
        // An edit of what only this page holds, a new title for a widget
        // whose adding failed or the stored value picked again, writes
        // nothing: it changes what is kept.
        if (drafts.keeps("map") && before && storedAlready(before, body)) {
          drafts.accepted(ticket, before);
          setMap(shown => shown ? withoutRefusedMapWrite(shown, drafts.apply(before), Object.keys(body)) : shown);
          opts.answered?.({ stored: before });
          return true;
        }
        // A widget or timeline edit can make a layer read a field its render
        // was built without, or shift which filters the canvas applies:
        // those layers ask again once the edit is accepted.
        const refreshRenders = async (applied: MapWithLayers) => {
          await Promise.all(
            mapEditRenders(before, applied, rendersRef.current).map((id) => refreshLayer(id)),
          );
        };
        const sent = await track(saveUntilAnswered<MapWithLayers>({
          sequence, made,
          path: `/api/maps/${mapId}`,
          init: {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              ...(opts.changeGroup
                ? { "X-Change-Group": opts.changeGroup }
                : null),
            },
            body: JSON.stringify(opts.sends ?? body),
          },
          find: async () => {
            const read = await readStored<MapWithLayers>(`/api/maps/${mapId}`);
            return read && confirmsMapPatch(before, opts.adopt ? opts.adopt(body, read) : body, read) ? read : null;
          },
        }));
        if (sent.kind === "over") return refused();
        if (sent.kind === "refused") {
          // A stale refusal halts the editor, which says so itself. Any
          // other stores nothing either: the change stays on the page, says
          // that it is not saved, and can be sent again.
          if (sequence.stale) return refused();
          const reason = await refusalReason(sent.response);
          drafts.keep(ticket, serverMapRef.current, {
            reason,
            again: () => sendMapRef.current(ticket, { ...opts, changeGroup: randomId() }),
            dismissed: () => opts.answered?.("dismissed"),
          });
          return refused();
        }
        const updated = sent.body;
        if (reloadEpochRef.current !== epoch) {
          // A whole-map resync (assistant turn, applied history step)
          // landed while this request was in flight: the echo is older
          // than the resync's truth and would revert it. Re-read instead
          // of applying (two writers converge).
          opts.answered?.({ stored: updated });
          return false;
        }
        drafts.accepted(ticket, serverMapRef.current);
        applyMapResponse(updated, true, sentAt);
        opts.answered?.({ stored: updated });
        await refreshRenders(updated);
        return true;
      });
    },
    [
      drafts,
      setMap,
      mapId,
      sequence,
      track,
      applyMapResponse,
      reloadEpochRef,
      refreshLayer,
      rendersRef,
      serverMapRef,
      truthSeqRef,
    ],
  );
  useLayoutEffect(() => { sendMapRef.current = sendMap; }, [sendMap]);

  const patchMap = useCallback(
    (
      request:
        | Record<string, unknown>
        | ((current: MapWithLayers | null) => Record<string, unknown>),
      opts: MapSave = {},
    ): Promise<boolean> => {
      const compose = typeof request === "function" ? request : settingIntent(map, request);
      const ticket = drafts.map(compose);
      setMap(current => current ? { ...current, ...compose(current) } : current);
      return sendMap(ticket, opts);
    },
    [drafts, setMap, map, sendMap],
  );

  const syncAuthoritativeLayer = useCallback(
    (layer: Layer, changed: boolean) => {
      sequence.accept(layer);
      authoritativeLayersRef.current[layer.id] = layer;
      // This layer's own lane just spoke: no map response sent before now
      // may regress it.
      truthSeqRef.current += 1;
      layerConfirmedAtRef.current[layer.id] = truthSeqRef.current;
      if (serverMapRef.current) {
        serverMapRef.current = {
          ...serverMapRef.current,
          ...acceptedDocumentFacts(layer),
          layers: serverMapRef.current.layers.map((candidate) =>
            candidate.id === layer.id ? layer : candidate,
          ),
        };
      }
      // A recovered read is authoritative too: discard any live text that was
      // waiting for the lost response rather than leaving it over stale state.
      clearLegendLive(layer.id, layer);
      setMap((current) =>
        current
          ? {
              ...current,
              ...acceptedDocumentFacts(layer),
              layers: drafts.apply({ ...(serverMapRef.current ?? current), layers: (serverMapRef.current ?? current).layers.map((candidate) =>
                candidate.id === layer.id ? layer : candidate,
              ) }).layers,
            }
          : current,
      );
      if (changed) edited();
    },
    [
      drafts,
      authoritativeLayersRef,
      clearLegendLive,
      sequence,
      edited,
      layerConfirmedAtRef,
      serverMapRef,
      setMap,
      truthSeqRef,
    ],
  );

  const sendLayerRef = useRef<(ticket: number, layerId: string, opts: LayerSave) => Promise<Layer | null>>(async () => null);
  const sendLayer = useCallback(
    (ticket: number, layerId: string, opts: LayerSave): Promise<Layer | null> => {
      const made = Date.now();
      return sequence.enqueue(async () => {
        if (sequence.stale) return null;
        const current = authoritativeLayersRef.current[layerId];
        if (!current) return null;
        const body = drafts.body(ticket, { layers: [current] } as MapWithLayers);
        // Something newer took its place, or it was taken back, meanwhile.
        if (!body) return current;
        const epoch = reloadEpochRef.current;
        const before = serverMapRef.current;
        const sentAt = truthSeqRef.current;
        // Failures are owned per layer lane: a save that fails on one
        // layer must keep its banner through another layer's success.
        const lane = `layer:${layerId}` as const;
        // A gesture may reset an earlier queued change. Compare only once
        // that predecessor has settled and this gesture owns the turn. An
        // edit of what only this page holds writes nothing either.
        if ((opts.skipUnchanged || drafts.keeps(lane)) && storedAlready(current, body)) {
          drafts.accepted(ticket, serverMapRef.current);
          // Retire the gesture locally. A cached layer's document facts
          // cannot establish a revision or attribution without a response.
          setMap(shown => shown ? { ...shown, layers: drafts.apply(serverMapRef.current ?? shown).layers } : shown);
          clearFailure(lane);
          return current;
        }
        const headers: Record<string, string> = {
          "content-type": "application/json",
        };
        // Release-only controls already emit one write per gesture. Give that
        // write a unique group so the server's legacy rapid-write coalescer
        // cannot merge it with a preceding, separate interaction.
        if (opts.separateHistoryStep) {
          headers[CHANGE_GROUP_HEADER] = randomId();
        }
        const changesRender =
          body.sql !== undefined ||
          body.viz !== undefined ||
          body.filters !== undefined ||
          // On a tiled layer, interaction, published-field, and style
          // edits reshape the archive's projection — refetch so the
          // rebuild kicks and the canvas converges.
          (rendersRef.current[layerId]?.tiles !== undefined &&
            (body.tooltip !== undefined ||
              body.popup !== undefined ||
              body.publishedFields !== undefined ||
              body.style !== undefined));
        // An inline render carries only the fields the layer reads, so an
        // edit that makes it read another asks again even where the query
        // is unchanged and the caller skips the refetch (a heatmap weight,
        // a delegated filter, a label or tooltip field).
        const refreshes =
          (!opts.skipRefresh && changesRender) ||
          layerEditNeedsRender(current, { ...current, ...body } as Layer, serverMapRef.current, rendersRef.current[layerId]);
        const sent = await track(saveUntilAnswered<Layer, MapWithLayers>({
          sequence, made,
          path: `/api/layers/${layerId}`,
          init: { method: "PATCH", headers, body: JSON.stringify(body) },
          find: async () => {
            const read = await readStored<MapWithLayers>(`/api/maps/${mapId}`);
            return read && confirmsLayerPatch(before, layerId, body, read) ? read : null;
          },
        }));
        if (sent.kind === "over") return null;
        if (sent.kind === "refused") {
          // As on the map lane: the change stays on the page.
          if (sequence.stale) return null;
          const reason = await refusalReason(sent.response);
          drafts.keep(ticket, serverMapRef.current, { reason, again: () => sendLayerRef.current(ticket, layerId, { ...opts, separateHistoryStep: true }) });
          // The text it carried stands in the layer the page holds from now
          // on: the live copy goes, unless something was typed since.
          const held = serverMapRef.current ? drafts.apply(serverMapRef.current) : null;
          retireLegendLive(layerId, body, held?.layers.find((layer) => layer.id === layerId));
          return null;
        }
        // A confirmed layer save clears this lane's standing failure —
        // the coupling that made a stale banner wait for a basemap
        // change.
        clearFailure(lane);
        if (reloadEpochRef.current !== epoch) {
          // A response from an older editor lifetime cannot establish a basis.
          return null;
        }
        drafts.accepted(ticket, serverMapRef.current);
        let updated: Layer;
        if (sent.kind === "stored") {
          updated = sent.body;
          syncAuthoritativeLayer(updated, true);
        } else {
          // Found by a read, which answers with the whole map.
          updated = sent.body.layers.find((layer) => layer.id === layerId)!;
          applyMapResponse(sent.body, true, sentAt);
          clearLegendLive(layerId, updated);
        }
        // Anything that changes the effective query needs fresh render data —
        // except a settled timeline window, whose caller skips the refetch:
        // docked data does not depend on the window. So does a field the
        // last render was built without.
        if (refreshes) {
          await refreshLayer(layerId);
        }
        return updated;
      });
    },
    [
      mapId,
      applyMapResponse,
      truthSeqRef,
      sequence,
      setMap,
      drafts,
      authoritativeLayersRef,
      clearLegendLive,
      refreshLayer,
      syncAuthoritativeLayer,
      serverMapRef,
      track,
      clearFailure,
      reloadEpochRef,
      rendersRef,
      retireLegendLive,
    ],
  );
  useLayoutEffect(() => { sendLayerRef.current = sendLayer; }, [sendLayer]);

  const patchLayer = useCallback(
    (
      layerId: string,
      request: Record<string, unknown> | ((shown: Layer) => Record<string, unknown>),
      opts: LayerSave = {},
    ): Promise<Layer | null> => {
      // A gesture is made on the layer as the page shows it, unsaved changes
      // included, and sends what it sets there and nothing of the rest. A
      // whole field was made from the last render; a function hears of a
      // gesture made since.
      const live = typeof request === "function" && serverMapRef.current ? drafts.apply(serverMapRef.current) : map;
      const shown = live?.layers.find((layer) => layer.id === layerId);
      const compose = settingIntent(shown, typeof request === "function" ? (shown ? request(shown) : {}) : request);
      const ticket = drafts.layer(layerId, compose);
      setMap(current => current ? { ...current, layers: current.layers.map(layer => layer.id === layerId ? { ...layer, ...compose(layer) } : layer) } : current);
      return sendLayer(ticket, layerId, opts);
    },
    [map, drafts, setMap, sendLayer, serverMapRef],
  );

  /** Takes back what was refused and stands on the page: it shows what is
   * stored, with the changes still on their way over it. */
  const dismissKept = useCallback((lane: DraftLane) => {
    const stored = serverMapRef.current;
    const layerId = lane === "map" ? null : lane.slice("layer:".length);
    const fields = drafts.dismiss(lane, stored);
    if (!stored || !fields.length) return;
    const truth = drafts.apply(stored);
    setMap(shown => !shown ? shown : layerId ? withoutRefusedLayerWrite(shown, truth, layerId) : withoutRefusedMapWrite(shown, truth, fields));
  }, [drafts, serverMapRef, setMap]);


  return {
    stale, drafts,
    /** What the server refused and this page still shows. */
    kept, dismissKept,
    /** Standing failure banners by lane; the reader can dismiss any. */
    failures, failureTitles,
    fail,
    clearFailure,
    /** In-flight tracked writes — non-zero shows the Saving… whisper. */
    pendingSaves,
    track,
    applyMapResponse,
    patchMap,
    patchLayer,
  };
}

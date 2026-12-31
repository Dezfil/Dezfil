"use client";
import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { MapWithLayers, Layer } from "@/lib/metadata/maps";
import type { HistoryAvailability } from "@/lib/metadata/history";
import { layersInOrder } from "./builder-drafts";
import { refusedAct } from "./unsaved/refused-save";
import { drawState, setDrawSelection } from "./draw/draw-mode";
import type { DrawIntegration } from "./draw/use-draw-integration";
import type { useBuilderMutations } from "./use-builder-mutations";

/** The answer to an act was lost, so it may have happened. */
const unanswered = (title: string) => ({ title, text: "The answer did not arrive. The map is read again, so the list shows what is stored." });

export function useBuilderLayerActions({ mutations, draw, mapId, selectedId, setSelectedId, setMap, removeRender, refreshLayer }: {
  mutations: ReturnType<typeof useBuilderMutations>; draw: DrawIntegration; mapId: string;
  selectedId: string | null; setSelectedId: Dispatch<SetStateAction<string | null>>;
  setMap: Dispatch<SetStateAction<MapWithLayers | null>>;
  /** The layer left the map: its render goes, and an answer still in
   * flight for it can no longer bring it back. */
  removeRender: (id: string) => void;
  refreshLayer: (id: string) => Promise<void>;
}) {
  const { request, track, patchMap, fail, reload, clearFailure, authoritativeLayersRef, truthSeqRef,
    layerConfirmedAtRef, layerRemovedAtRef, serverMapRef, edited, mapFieldEditedAtRef, setHistory, sequence } = mutations;
  const nameOf = useCallback((id: string) => authoritativeLayersRef.current[id]?.name ?? "the layer", [authoritativeLayersRef]);
  const duplicateLayer = useCallback(
    async (layerId: string) => {
      // Structural changes reconcile by reload: after a network-level
      // failure the copy may or may not exist — show the truth beside the
      // banner rather than guessing.
      const unconfirmed = () => {
        fail(`layer:${layerId}`, unanswered(`Couldn’t confirm the copy of ${nameOf(layerId)}`));
        reload();
      };
      let response: Response;
      try {
        response = await track(
          request(`/api/layers/${layerId}/duplicate`, { method: "POST" }),
        );
      } catch {
        unconfirmed();
        return;
      }
      if (!response.ok) {
        // A map that can save nothing more says so itself.
        if (!sequence.stale) fail(`layer:${layerId}`, await refusedAct(response, `Couldn’t duplicate ${nameOf(layerId)}`));
        return;
      }
      let copy: Layer;
      try {
        copy = (await response.json()) as Layer;
      } catch {
        unconfirmed();
        return;
      }
      clearFailure(`layer:${layerId}`);
      // The copy takes a ticket: a map response sent before this
      // confirmation embeds a layer set without it, and must not remove
      // it on arrival.
      authoritativeLayersRef.current[copy.id] = copy;
      truthSeqRef.current += 1;
      layerConfirmedAtRef.current[copy.id] = truthSeqRef.current;
      serverMapRef.current = serverMapRef.current
        ? {
            ...serverMapRef.current,
            layers: serverMapRef.current.layers.some((l) => l.id === copy.id) ? serverMapRef.current.layers : [...serverMapRef.current.layers, copy],
          }
        : serverMapRef.current;
      setMap((m) => (m ? { ...m, layers: [...m.layers, copy] } : m));
      setSelectedId(copy.id);
      edited();
      await refreshLayer(copy.id);
    },
    [clearFailure, authoritativeLayersRef, truthSeqRef, layerConfirmedAtRef, serverMapRef, edited, refreshLayer, fail, reload, track, request, setMap, setSelectedId, nameOf, sequence],
  );

  const reorderLayers = useCallback(
    (bottomUpIds: string[]) => {
      // The optimistic order takes a ticket: an earlier response's echo
      // must not regress it while its write is queued.
      truthSeqRef.current += 1;
      mapFieldEditedAtRef.current.layerOrder = truthSeqRef.current;
      // Apply the order locally first: the drop animation needs the list in
      // its final order this frame, not after the server round-trip.
      setMap((m) => {
        if (!m) return m;
        const byId = new Map(m.layers.map((l) => [l.id, l]));
        const layers = bottomUpIds.flatMap((id) => byId.get(id) ?? []);
        return layers.length === m.layers.length ? { ...m, layers } : m;
      });
      // Over the layers there are when it is stored: one may have come or
      // gone since.
      void patchMap((stored) => ({ layerOrder: stored ? layersInOrder(stored.layers, bottomUpIds).map((layer) => layer.id) : bottomUpIds }));
    },
    [mapFieldEditedAtRef, patchMap, truthSeqRef, setMap],
  );

  const deleteLayer = useCallback(
    async (layerId: string) => {
      // the provenance-named owner cascades to its dataset through the
      // sketch route, by id: the name of a drawing that is gone already can
      // be another one's. Every other layer keeps the ordinary delete.
      const sketchTable = draw.sketchTableFor(layerId);
      let response: Response;
      try {
        response = await track(
          request(
            sketchTable
              ? `/api/sketches/${sketchTable.tableId}`
              : `/api/layers/${layerId}`,
            { method: "DELETE" },
          ),
        );
      } catch {
        // The delete may or may not have applied — reload shows the truth
        // beside the card.
        fail(`layer:${layerId}`, unanswered(`Couldn’t confirm that ${nameOf(layerId)} was deleted`));
        reload();
        return;
      }
      if (!response.ok) {
        if (!sequence.stale) fail(`layer:${layerId}`, await refusedAct(response, `Couldn’t delete ${nameOf(layerId)}`));
        return;
      }
      clearFailure(`layer:${layerId}`);
      if (selectedId === layerId) setSelectedId(null);
      // The removal takes a ticket: a map response sent before this
      // confirmation still embeds the layer, and must not resurrect it
      // on arrival. The server cascaded bound widgets away in the same
      // undoable step — mirror that here, with the widgets ticket, so a
      // whole-array widget write can never re-introduce them.
      truthSeqRef.current += 1;
      layerRemovedAtRef.current[layerId] = truthSeqRef.current;
      mapFieldEditedAtRef.current.widgets = truthSeqRef.current;
      delete layerConfirmedAtRef.current[layerId];
      delete authoritativeLayersRef.current[layerId];
      serverMapRef.current = serverMapRef.current
        ? {
            ...serverMapRef.current,
            layers: serverMapRef.current.layers.filter(
              (l) => l.id !== layerId,
            ),
            widgets: serverMapRef.current.widgets.filter(
              (w) => w.layerId !== layerId,
            ),
          }
        : serverMapRef.current;
      setMap((m) =>
        m
          ? {
              ...m,
              layers: m.layers.filter((l) => l.id !== layerId),
              widgets: m.widgets.filter((w) => w.layerId !== layerId),
            }
          : m,
      );
      removeRender(layerId);
      if (sketchTable) {
        if (drawState().selected?.layerId === layerId) setDrawSelection(null);
        void draw.reloadSketches();
        // The cascade writes no history step:
        // edited()'s optimistic canUndo would expose a fake Undo, so the
        // buttons resync from the server instead.
        try {
          const r = await fetch(`/api/maps/${mapId}/history`);
          if (r.ok) setHistory((await r.json()) as HistoryAvailability);
        } catch {
          // Best-effort; the next edit or reload resyncs.
        }
        return;
      }
      edited();
    },
    [draw, clearFailure, selectedId, truthSeqRef, layerRemovedAtRef, mapFieldEditedAtRef, layerConfirmedAtRef, authoritativeLayersRef, serverMapRef, edited, track, fail, reload, mapId, setHistory, request, removeRender, setMap, setSelectedId, nameOf, sequence],
  );

  return { duplicateLayer, reorderLayers, deleteLayer };
}

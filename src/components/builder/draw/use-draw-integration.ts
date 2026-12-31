"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FeaturePickHandler, PickedFeature } from "../../map/canvas-pointer";
import type { SketchGeometry } from "@/lib/sketch/geometry";
import type { DocumentSequence } from "../../document-sequence";
import { useSignedInSqlName } from "../../sharing/signed-in";
import { rowsChanged } from "../filters/rows-changed";
import type { ShownDrawings } from "../shown-drawings";
import {
  drawState,
  resetDraw,
  setDrawSelection,
  useDrawMode,
  type DrawModeState,
  type DrawSelection,
} from "./draw-mode";
import { builderCanvasPick, type DrawnTable } from "./canvas-pick";
import { drawingHeld, holdDrawing } from "./draft";
import type { ReadStep, ShapeLane } from "./shape-lane";
import type { DrawTurn } from "./unsaved-shapes";
import { useDrawSession, type DrawSessionApi, type StoredChange } from "./use-draw-session";
import { underPreview } from "../../map-preview/under-preview";
import {
  sketchSentence,
  useMapSketches,
} from "./use-map-sketches";

/**
 * The builder's whole draw integration, one hook so the monster file
 * carries wiring lines only: the sketch summaries and their derived
 * maps, the session, the selected feature's ground-truth geometry for
 * its selection mark and vertex handles, the Delete-key binding on a
 * selection, and the canvas pick seam's composite (armed picker first,
 * then sketch selection).
 */

/** The selected drawn feature and its stored geometry, read from the
 * sketch features API rather than the render — the overlay draws the
 * selection mark for every kind from it and the handles for the two
 * vertex-editable kinds. */
export interface SelectedSketchGeometry {
  selection: DrawSelection;
  geometry: SketchGeometry;
}

export interface DrawIntegration {
  mode: DrawModeState;
  session: DrawSessionApi;
  /** LayerId → the card's honest content line + the dataset it names. */
  cardLines: Map<string, { sentence: string; table: string }>;
  /** The sketch table an owner layer cascades to; undefined otherwise. */
  sketchTableFor: (layerId: string) => DrawnTable | undefined;
  /** Resync the summaries — the cascade path calls it after a delete. */
  reloadSketches: () => Promise<void>;
  /** Named for the builder's wiring line, which passes it through
   * unchanged; it has carried every kind's geometry since 0188. */
  selectedRing: SelectedSketchGeometry | null;
  moveVertex: (
    selection: DrawSelection,
    index: number,
    position: [number, number],
  ) => Promise<void>;
  onCanvasFeaturePick: FeaturePickHandler;
}

/** Word-boundary match, the table-deps rule: every layer whose SQL reads the
 * table, duplicates included. */
const readerOf = (table: string) => {
  const pattern = new RegExp(`\\b${table}\\b`, "i");
  return (layer: { sql: string }) => pattern.test(layer.sql);
};

export function useDrawIntegration(opts: {
  turn?: DrawTurn;
  /** Whether the map takes changes, and what its saves are doing. */
  sequence?: DocumentSequence;
  /** The changes of shapes in their order, with the map's Undo among them. */
  shapes: ShapeLane;
  /** The map's history is told of a stored shape, and in which of its rounds
   * the shape was sent. */
  drew: (step: ReadStep | null, sentIn: number) => void;
  known: { readonly round: number; readonly drawings: Pick<ShownDrawings, "changed"> };
  mapId: string;
  reloadKey: number;
  /** Loads the map again. */
  reload: () => void;
  /** Loads the map with the layer of a new drawing, which arrives selected
   * and leaves the view where it is. */
  reloadDrawn: (layerId: string) => void;
  selectLayer: (layerId: string) => void;
  refreshLayer: (layerId: string) => Promise<void> | void;
  /** The map's layers, for refreshing every reader of a mutated table. */
  layers: { id: string; name: string; sql: string }[];
  announce: (message: string) => void;
  /** The pick-mode half of the seam — an armed picker answers first. */
  offerPickedLayer: (layerId: string) => boolean;
}): DrawIntegration {
  const {
    sequence,
    mapId,
    reloadKey,
    reloadDrawn,
    selectLayer,
    refreshLayer,
    layers,
    announce,
    offerPickedLayer,
    shapes,
    drew,
    known,
  } = opts;
  const mode = useDrawMode();

  // The store is module-global; a map is not. Leaving a map
  // — client navigation or unmount — closes the dock and drops the
  // selection silently, so the next map can never inherit them and a
  // stray Delete can never mutate the previous map's sketch.
  useEffect(() => {
    return () => resetDraw();
  }, [mapId]);
  useEffect(() => {
    if (!sequence) return;
    holdDrawing(() => sequence.stale);
    return () => holdDrawing(null);
  }, [sequence]);
  const { sketches, reload: reloadSketches } = useMapSketches(mapId);
  useEffect(() => {
    void reloadSketches();
  }, [reloadSketches, reloadKey]);

  const byLayer = useMemo(() => {
    const map = new Map<string, DrawnTable>();
    for (const { layerId, table, tableId } of sketches) if (layerId) map.set(layerId, { table, tableId });
    return map;
  }, [sketches]);
  const byLayerRef = useRef(byLayer);
  useEffect(() => {
    byLayerRef.current = byLayer;
  }, [byLayer]);
  const cardLines = useMemo(() => {
    const lines = new Map<string, { sentence: string; table: string }>();
    for (const s of sketches)
      if (s.layerId)
        lines.set(s.layerId, { sentence: sketchSentence(s), table: s.table });
    return lines;
  }, [sketches]);

  const layersRef = useRef(layers);
  useEffect(() => {
    layersRef.current = layers;
  }, [layers]);
  const refreshTable = useCallback(
    async (table: string) => {
      await Promise.all(
        layersRef.current.filter(readerOf(table)).map((l) => refreshLayer(l.id)),
      );
    },
    [refreshLayer],
  );

  // What a stored shape means for Undo: its step, as the history would say
  // it, so the next press needs no reading in between.
  const me = useSignedInSqlName();
  const sending = useCallback(() => {
    const { round } = known;
    return ({ op, featureId, table, layer, historyStep, drawing }: StoredChange) => {
      if (drawing) known.drawings.changed(drawing);
      const id = layer?.id ?? [...byLayerRef.current].find(([, of]) => of.table === table)?.[0];
      const name = layersRef.current.find((l) => l.id === id)?.name ?? layer?.name;
      drew(historyStep?.mapId === mapId && id && name
        ? { id: historyStep.id, scope: "shape", targetId: id, name, op, featureId, ...(drawing ? { drawing: { tableId: drawing.tableId, version: drawing.version } } : {}),
            author: me ? { name: me, sqlName: me } : null, createdAt: "" }
        : null, round);
    };
  }, [known, drew, mapId, me]);

  const session = useDrawSession({
    turn: opts.turn,
    sequence,
    shapes,
    sending,
    mapId,
    onLayerMinted: (layerId) => {
      reloadDrawn(layerId);
      selectLayer(layerId);
    },
    refreshTable,
    reload: opts.reload,
    reloadSketches,
    announce,
    onSelectionGone: () => setDrawSelection(null),
  });

  // The selected feature's ground-truth geometry, for its selection
  // mark and the vertex handles — read from the sketch
  // features API, not the render, for every kind: fetching it only for
  // polygon and freehand was why a selected point, line, rectangle or
  // circle showed nothing on the map.
  const [ringEpoch, setRingEpoch] = useState(0);
  const [selectedRing, setSelectedRing] =
    useState<SelectedSketchGeometry | null>(null);
  // Reset during render when the selection changes (the documented
  // pattern); the effect below only ever sets state asynchronously.
  const [ringFor, setRingFor] = useState<DrawSelection | null>(null);
  if (ringFor !== mode.selected) {
    setRingFor(mode.selected);
    setSelectedRing(null);
  }
  useEffect(() => {
    const sel = mode.selected;
    if (!sel) return;
    let alive = true;
    void (async () => {
      try {
        const r = await fetch(`/api/sketches/${sel.tableId}/features`);
        if (!r.ok) return;
        const body = (await r.json()) as {
          features: { id: string; geometry: SketchGeometry }[];
        };
        const feature = body.features.find((f) => f.id === sel.featureId);
        if (!alive) return;
        if (feature)
          setSelectedRing({ selection: sel, geometry: feature.geometry });
        // Undone here, or taken away elsewhere: nothing is selected then.
        else if (drawState().selected === sel) setDrawSelection(null);
      } catch {
        // The mark and handles stay absent; selection and delete still work.
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode.selected, ringEpoch]);

  // An undo or redo changed shapes, or somebody else did. The map answers
  // with its layers, which say nothing of the rows under them.
  const { replayed } = session;
  useEffect(() => shapes.onReplay((step, direction) => {
    const table = step && byLayerRef.current.get(step.targetId)?.table;
    layersRef.current
      .filter(table ? readerOf(table) : () => true)
      .forEach((l) => rowsChanged(l.id));
    if (step?.featureId) {
      const there = (step.op === "delete") === (direction === "undo") || step.op === "update";
      replayed(step.featureId, there);
      if (!there && drawState().selected?.featureId === step.featureId) setDrawSelection(null);
    }
    setRingEpoch((n) => n + 1);
    void reloadSketches();
  }), [shapes, replayed, reloadSketches]);

  const moveVertex = useCallback(
    async (
      selection: DrawSelection,
      index: number,
      position: [number, number],
    ) => {
      await session.moveVertex(selection, index, position);
      setRingEpoch((n) => n + 1);
    },
    [session],
  );

  // Delete/Backspace removes the selected drawn shape —
  // outside text editing, and never while a shape tool draws.
  useEffect(() => {
    const sel = mode.selected;
    if (!sel) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "Backspace" && e.key !== "Delete") || underPreview() || drawingHeld()) return;
      const t = e.target;
      if (
        t instanceof HTMLElement &&
        (t.isContentEditable ||
          t instanceof HTMLTextAreaElement ||
          t instanceof HTMLInputElement)
      )
        return;
      e.preventDefault();
      void session.deleteFeature(sel);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode.selected, session]);

  // The pick seam (behaviors 5 and 12): an armed picker answers first;
  // then a sketch feature's click selects it, when no shape tool owns
  // the map.
  const onCanvasFeaturePick = useCallback(
    (layerId: string, feature: PickedFeature) =>
      builderCanvasPick(layerId, feature, offerPickedLayer, (id) =>
        byLayerRef.current.get(id), announce,
      ),
    [offerPickedLayer, announce],
  );

  return {
    mode,
    session,
    cardLines,
    sketchTableFor: (layerId: string) => byLayerRef.current.get(layerId),
    reloadSketches,
    selectedRing,
    moveVertex,
    onCanvasFeaturePick,
  };
}

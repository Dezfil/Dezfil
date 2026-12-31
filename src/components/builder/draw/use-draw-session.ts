"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HistoryOp } from "@/lib/metadata/history";
import type { DrawingChange } from "@/lib/sketch/version";
import { readApiError } from "../../api";
import type { DocumentSequence } from "../../document-sequence";
import type { SaveWatch } from "../../save-again";
import { sendUntilTaken } from "../../send-again";
import { keepShape } from "./draft";
import { registerDrawClose, type DrawSelection } from "./draw-mode";
import type { ShapeLane } from "./shape-lane";

/**
 * The draw session: dock open to dock close is one session — the first
 * commit mints dataset and layer on the server, every later commit joins
 * them, closing announces the saved layer once all its shapes are stored,
 * and an empty session touches nothing. Client calls are serialized
 * through one lane so a double-click can never mint two sketches; the
 * server serializes again underneath for non-browser callers. Undo and Redo
 * wait in that lane too, but are the map's own: the session is told what
 * they did to its shapes.
 */

export interface SketchFeatureBody {
  kind: string;
  geometry: unknown;
}

interface SessionState {
  table: string;
  layerId: string;
  layerName: string;
  committed: { id: string; kind: string }[];
}

/** The drawing one dock opening makes: its first stored shape names the
 * dataset, and every later one of the same opening joins it, also when the
 * dock has closed while they waited. */
interface Drawing {
  /** What the server holds of it; null before its first shape. */
  stored: SessionState | null;
}

/** One change of a shape that the server has taken. */
export interface StoredChange {
  op: HistoryOp;
  featureId: string;
  /** The drawing's layer, as the answer that made it called it. */
  layer?: { id: string; name: string };
  table: string;
  /** Its step on a map's history, as the server names it. */
  historyStep?: { mapId: string; id: string } | null;
  /** Which version of its drawing it changed, and which one it made. */
  drawing?: DrawingChange;
}

export interface DrawSessionApi {
  session: SessionState | null;
  /** Drawn shapes the server has not taken yet, for the map to keep showing. */
  waiting: SketchFeatureBody[];
  commit: (feature: SketchFeatureBody) => Promise<void>;
  deleteFeature: (selection: DrawSelection) => Promise<void>;
  moveVertex: (
    selection: DrawSelection,
    vertexIndex: number,
    position: [number, number],
  ) => Promise<void>;
  /** Undo or Redo took a shape away or brought it back. */
  replayed: (featureId: string, there: boolean) => void;
}

const JSON_BODY = { "content-type": "application/json" };

type Told = Pick<StoredChange, "historyStep" | "drawing">;

/** The step a change made. An answer without one leaves it to be read. */
const stepOf = async (response: Response): Promise<Told> => {
  const body = (await response.json().catch(() => null)) as Told | null;
  return { historyStep: body?.historyStep, drawing: body?.drawing };
};

type ChangeDone = (response: Response, stored: (change: StoredChange) => void) => Promise<void>;

/** Sends one change. A server too busy to take it is asked again; any other
 * refusal is said once and the change is over. */
async function sendChange(send: () => Promise<Response>, done: ChangeDone, { failed, refused, saves, sending, signal }: {
  failed: string;
  refused: (message: string) => void;
  saves?: SaveWatch;
  sending?: () => (change: StoredChange) => void;
  /** Ends with the page, and so does the waiting. */
  signal?: AbortSignal;
}): Promise<void> {
  if (signal?.aborted) return;
  const stored = sending?.() ?? (() => {});
  try {
    const response = await sendUntilTaken(send, { saves, signal });
    if (signal?.aborted) return;
    if (response.ok) await done(response, stored);
    else refused(await readApiError(response));
  } catch (cause) {
    if (signal?.aborted) return;
    refused(`${failed} ${cause instanceof Error ? cause.message : "Network failure."}`);
  }
}

export function useDrawSession(opts: {
  request?: typeof fetch;
  /** Says beside the map that a change waits for the server. */
  saves?: SaveWatch;
  /** The map's own order of changes. Shapes are sent past it, but not once
   * the map takes no more changes. */
  sequence?: Pick<DocumentSequence, "saves" | "stale" | "refusal">;
  /** The order of the changes, which Undo and Redo keep too. */
  shapes: ShapeLane;
  /** Tells the map's history of each stored change. Asked before a change is
   * sent, so that the answer is told with what was known then. */
  sending?: () => (change: StoredChange) => void;
  mapId: string;
  /** The map reload — a minted layer arrives like any other new layer,
   * and the minted id is selected. */
  onLayerMinted: (layerId: string) => void;
  /** Refresh every layer reading the table — a duplicate or another SQL
   * layer over the sketch must not keep stale rows. */
  refreshTable: (table: string) => Promise<void> | void;
  /** The sketch summaries resync after every mutation. */
  reloadSketches: () => Promise<void>;
  /** The builder's transient notice — announcements and refusals alike. */
  announce: (message: string) => void;
  /** Clears a selection whose feature was deleted. */
  onSelectionGone: () => void;
}): DrawSessionApi {
  const {
    request = fetch,
    sequence,
    saves = sequence?.saves,
    shapes,
    sending,
    mapId,
    onLayerMinted,
    refreshTable,
    reloadSketches,
    announce,
    onSelectionGone,
  } = opts;
  const [session, setSession] = useState<SessionState | null>(null);
  const [waiting, setWaiting] = useState<SketchFeatureBody[]>([]);
  // Closing the dock fences in-flight commits: a create or
  // append that settles after the close must not repopulate the session
  // it belonged to. Each opening has its own drawing, replaced at close.
  const drawingRef = useRef<Drawing>({ stored: null });
  // Every shape made here and its drawing, also one that is gone or whose
  // dock is closed: Undo and Redo take shapes away and bring them back.
  const madeRef = useRef(new Map<string, { drawing: Drawing; kind: string }>());
  // Waiting ends with the page.
  const lifeRef = useRef<AbortSignal | undefined>(undefined);
  useEffect(() => {
    const life = new AbortController();
    lifeRef.current = life.signal;
    return () => life.abort();
  }, []);

  /** Notes what the server holds of a drawing. Only the open one shows. */
  const keep = useCallback((drawing: Drawing, stored: SessionState) => {
    drawing.stored = stored;
    if (drawing === drawingRef.current) setSession(stored);
  }, []);

  /** One change after the other. What is `drawn` stays on the page where the
   * map takes no more changes, whose own words name it then. */
  const change = useCallback(
    (
      failed: string,
      send: () => Promise<Response>,
      done: ChangeDone,
      drawn?: SketchFeatureBody,
    ): Promise<void> =>
      shapes.change(() => {
        const refused = (message: string) => {
          shapes.refused();
          if (drawn && sequence?.stale) keepShape(drawn);
          else announce(message);
        };
        // Asked before each try: one that a busy server put off may come late.
        const inTime = async () => (sequence?.stale ? sequence.refusal() : send());
        return sendChange(inTime, done, { failed, refused, saves, sending, signal: lifeRef.current });
      }),
    [announce, saves, sequence, shapes, sending],
  );

  const commit = useCallback(
    (feature: SketchFeatureBody): Promise<void> => {
      const drawing = drawingRef.current;
      const init = {
        method: "POST",
        headers: JSON_BODY,
        body: JSON.stringify({ feature }),
      };
      setWaiting((shapes) => [...shapes, feature]);
      return change(
        "The shape could not be saved.",
        () =>
          drawing.stored
            ? fetch(`/api/sketches/${drawing.stored.table}/features`, init)
            : request(`/api/maps/${mapId}/sketches`, init),
        async (response, tell) => {
          const { stored } = drawing;
          const made = (await response.json()) as {
            featureId: string;
            table: string;
            layerId: string;
            layerName: string;
          } & Told;
          const { featureId, historyStep, drawing: became } = made;
          const committed = { id: featureId, kind: feature.kind };
          madeRef.current.set(featureId, { drawing, kind: feature.kind });
          const { table, layerId, layerName } = stored ?? made;
          tell({ op: "add", featureId, table, layer: { id: layerId, name: layerName }, historyStep, drawing: became });
          if (!stored) {
            keep(drawing, { table, layerId, layerName, committed: [committed] });
            onLayerMinted(layerId);
          } else {
            keep(drawing, { ...stored, committed: [...stored.committed, committed] });
            await refreshTable(stored.table);
          }
          await reloadSketches();
        },
        feature,
      ).finally(() =>
        setWaiting((shapes) => shapes.filter((shape) => shape !== feature)),
      );
    },
    [change, keep, request, mapId, onLayerMinted, refreshTable, reloadSketches],
  );

  /** The shape is gone from the store, so from its drawing too. */
  const forget = useCallback(
    async (drawing: Drawing, table: string, featureId: string) => {
      const { stored } = drawing;
      if (stored?.table === table)
        keep(drawing, {
          ...stored,
          committed: stored.committed.filter((c) => c.id !== featureId),
        });
      await refreshTable(table);
      await reloadSketches();
    },
    [keep, refreshTable, reloadSketches],
  );

  const deleteFeature = useCallback(
    ({ table, featureId }: DrawSelection): Promise<void> => {
      const drawing = drawingRef.current;
      return change(
        "The shape could not be deleted.",
        () => fetch(`/api/sketches/${table}/features/${featureId}`, { method: "DELETE" }),
        async (response, tell) => {
          tell({ op: "delete", featureId, table, ...(await stepOf(response)) });
          onSelectionGone();
          await forget(drawing, table, featureId);
        },
      );
    },
    [change, forget, onSelectionGone],
  );

  const moveVertex = useCallback(
    (
      { table, featureId }: DrawSelection,
      vertexIndex: number,
      position: [number, number],
    ): Promise<void> =>
      change(
        "The vertex could not be moved.",
        () =>
          fetch(`/api/sketches/${table}/features/${featureId}`, {
            method: "PATCH",
            headers: JSON_BODY,
            body: JSON.stringify({ vertexIndex, position }),
          }),
        async (response, tell) => {
          tell({ op: "update", featureId, table, ...(await stepOf(response)) });
          await refreshTable(table);
          await reloadSketches();
        },
      ),
    [change, refreshTable, reloadSketches],
  );

  const replayed = useCallback((id: string, there: boolean) => {
    const made = madeRef.current.get(id), stored = made?.drawing.stored;
    if (!made || !stored) return;
    const others = stored.committed.filter((c) => c.id !== id);
    keep(made.drawing, { ...stored, committed: there ? [...others, { id, kind: made.kind }] : others });
  }, [keep]);

  // Closing the dock ends the session: announce what was saved; an empty
  // session vanishes silently. A shape still on its way counts too, so the
  // words wait for it, and where one was refused, that is said instead.
  useEffect(() => {
    registerDrawClose(() => {
      const drawing = drawingRef.current;
      const refused = shapes.lost;
      const signal = lifeRef.current;
      drawingRef.current = { stored: null };
      setSession(null);
      void shapes.after(async () => {
        const { stored } = drawing;
        if (signal?.aborted || shapes.lost !== refused) return;
        if (!stored || stored.committed.length === 0) return;
        const n = stored.committed.length;
        announce(
          `${stored.layerName} saved · ${n} ${n === 1 ? "shape" : "shapes"} · ${stored.table}`,
        );
      });
    });
    return () => registerDrawClose(null);
  }, [announce, shapes]);

  return { session, waiting, commit, deleteFeature, moveVertex, replayed };
}

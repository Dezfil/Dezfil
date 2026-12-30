"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { readApiError } from "../../api";
import type { SaveWatch } from "../../save-again";
import { sendUntilTaken } from "../../send-again";
import {
  registerDrawClose,
  registerDrawUndo,
  type DrawSelection,
} from "./draw-mode";

/**
 * The draw session: dock open to dock close is one session — the first
 * commit mints dataset and layer on the server, every later commit joins
 * them, closing announces the saved layer once all its shapes are stored,
 * and an empty session touches nothing. Client calls are serialized
 * through one lane so a double-click can never mint two sketches; the
 * server serializes again underneath for non-browser callers.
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
}

const JSON_BODY = { "content-type": "application/json" };

export function useDrawSession(opts: {
  request?: typeof fetch;
  /** Says beside the map that a change waits for the server. */
  saves?: SaveWatch;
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
    saves,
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
  const laneRef = useRef<Promise<void>>(Promise.resolve());
  // Waiting ends with the page.
  const lifeRef = useRef<AbortSignal | undefined>(undefined);
  useEffect(() => {
    const life = new AbortController();
    lifeRef.current = life.signal;
    return () => life.abort();
  }, []);

  // How often a change was refused or lost, so that closing can tell.
  const refusedRef = useRef(0);

  /** Notes what the server holds of a drawing. Only the open one shows. */
  const keep = useCallback((drawing: Drawing, stored: SessionState) => {
    drawing.stored = stored;
    if (drawing === drawingRef.current) setSession(stored);
  }, []);

  /** One change after the other. A server too busy to take one is asked
   * again; any other refusal is said once and the change is over. */
  const change = useCallback(
    (
      failed: string,
      send: () => Promise<Response>,
      done: (response: Response) => Promise<void>,
    ): Promise<void> => {
      const refused = (message: string) => {
        refusedRef.current += 1;
        announce(message);
      };
      const work = async () => {
        const signal = lifeRef.current;
        if (signal?.aborted) return;
        try {
          const response = await sendUntilTaken(send, { saves, signal });
          if (signal?.aborted) return;
          if (response.ok) await done(response);
          else refused(await readApiError(response));
        } catch (cause) {
          if (signal?.aborted) return;
          refused(
            `${failed} ${
              cause instanceof Error ? cause.message : "Network failure."
            }`,
          );
        }
      };
      const run = laneRef.current.then(work, work);
      laneRef.current = run.catch(() => undefined);
      return run;
    },
    [announce, saves],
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
        async (response) => {
          const { stored } = drawing;
          const made = (await response.json()) as {
            featureId: string;
            table: string;
            layerId: string;
            layerName: string;
          };
          const committed = { id: made.featureId, kind: feature.kind };
          if (!stored) {
            const { table, layerId, layerName } = made;
            keep(drawing, { table, layerId, layerName, committed: [committed] });
            onLayerMinted(layerId);
          } else {
            keep(drawing, { ...stored, committed: [...stored.committed, committed] });
            await refreshTable(stored.table);
          }
          await reloadSketches();
        },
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
        async () => {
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
        async () => {
          await refreshTable(table);
          await reloadSketches();
        },
      ),
    [change, refreshTable, reloadSketches],
  );

  // The session's undo: remove the latest committed shape.
  useEffect(() => {
    registerDrawUndo(() => {
      const drawing = drawingRef.current;
      const last = drawing.stored?.committed.at(-1);
      if (!drawing.stored || !last) return;
      const { table } = drawing.stored;
      void change(
        "The undo could not be confirmed.",
        () => fetch(`/api/sketches/${table}/features/${last.id}`, { method: "DELETE" }),
        () => forget(drawing, table, last.id),
      );
    });
    return () => registerDrawUndo(null);
  }, [change, forget]);

  // Closing the dock ends the session: announce what was saved; an empty
  // session vanishes silently. A shape still on its way counts too, so the
  // words wait for it, and where one was refused, that is said instead.
  useEffect(() => {
    registerDrawClose(() => {
      const drawing = drawingRef.current;
      const refused = refusedRef.current;
      const signal = lifeRef.current;
      drawingRef.current = { stored: null };
      setSession(null);
      void laneRef.current.then(() => {
        const { stored } = drawing;
        if (signal?.aborted || refusedRef.current !== refused) return;
        if (!stored || stored.committed.length === 0) return;
        const n = stored.committed.length;
        announce(
          `${stored.layerName} saved · ${n} ${n === 1 ? "shape" : "shapes"} · ${stored.table}`,
        );
      });
    });
    return () => registerDrawClose(null);
  }, [announce]);

  return { session, waiting, commit, deleteFeature, moveVertex };
}

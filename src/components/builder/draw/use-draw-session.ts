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
 * them, closing announces the saved layer, and an empty session touches
 * nothing. Client calls are serialized through one lane so a
 * double-click can never mint two sketches; the server serializes again
 * underneath for non-browser callers.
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
  table?: string;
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
  const sessionRef = useRef<SessionState | null>(null);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  const [waiting, setWaiting] = useState<SketchFeatureBody[]>([]);
  // Closing the dock fences in-flight commits: a create or
  // append that settles after the close must not repopulate the session
  // it belonged to. Each opening has its own drawing, replaced at close.
  const drawingRef = useRef<Drawing>({});
  const laneRef = useRef<Promise<void>>(Promise.resolve());
  // Waiting ends with the page.
  const lifeRef = useRef<AbortSignal | undefined>(undefined);
  useEffect(() => {
    const life = new AbortController();
    lifeRef.current = life.signal;
    return () => life.abort();
  }, []);

  /** One change after the other. A server too busy to take one is asked
   * again; any other refusal is said once and the change is over. */
  const change = useCallback(
    (
      failed: string,
      send: () => Promise<Response>,
      done: (response: Response) => Promise<void>,
    ): Promise<void> => {
      const work = async () => {
        const signal = lifeRef.current;
        if (signal?.aborted) return;
        try {
          const response = await sendUntilTaken(send, { saves, signal });
          if (signal?.aborted) return;
          if (response.ok) await done(response);
          else announce(await readApiError(response));
        } catch (cause) {
          if (signal?.aborted) return;
          announce(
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
          drawing.table
            ? fetch(`/api/sketches/${drawing.table}/features`, init)
            : request(`/api/maps/${mapId}/sketches`, init),
        async (response) => {
          const { table } = drawing;
          const made = (await response.json()) as {
            featureId: string;
            table: string;
            layerId: string;
            layerName: string;
          };
          const committed = { id: made.featureId, kind: feature.kind };
          const open = drawing === drawingRef.current;
          if (!table) {
            drawing.table = made.table;
            if (open)
              setSession({
                table: made.table,
                layerId: made.layerId,
                layerName: made.layerName,
                committed: [committed],
              });
            onLayerMinted(made.layerId);
          } else {
            if (open)
              setSession((was) =>
                was && { ...was, committed: [...was.committed, committed] },
              );
            await refreshTable(table);
          }
          await reloadSketches();
        },
      ).finally(() =>
        setWaiting((shapes) => shapes.filter((shape) => shape !== feature)),
      );
    },
    [change, request, mapId, onLayerMinted, refreshTable, reloadSketches],
  );

  /** The shape is gone from the store, so from the session too. */
  const forget = useCallback(
    async (table: string, featureId: string) => {
      setSession((was) =>
        was && was.table === table
          ? { ...was, committed: was.committed.filter((c) => c.id !== featureId) }
          : was,
      );
      await refreshTable(table);
      await reloadSketches();
    },
    [refreshTable, reloadSketches],
  );

  const deleteFeature = useCallback(
    ({ table, featureId }: DrawSelection): Promise<void> =>
      change(
        "The shape could not be deleted.",
        () => fetch(`/api/sketches/${table}/features/${featureId}`, { method: "DELETE" }),
        async () => {
          onSelectionGone();
          await forget(table, featureId);
        },
      ),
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
      const current = sessionRef.current;
      const last = current?.committed.at(-1);
      if (!current || !last) return;
      void change(
        "The undo could not be confirmed.",
        () => fetch(`/api/sketches/${current.table}/features/${last.id}`, { method: "DELETE" }),
        () => forget(current.table, last.id),
      );
    });
    return () => registerDrawUndo(null);
  }, [change, forget]);

  // Closing the dock ends the session: announce what was
  // saved; an empty session vanishes silently.
  useEffect(() => {
    registerDrawClose(() => {
      const current = sessionRef.current;
      drawingRef.current = {};
      setSession(null);
      if (!current || current.committed.length === 0) return;
      const n = current.committed.length;
      announce(
        `${current.layerName} saved · ${n} ${n === 1 ? "shape" : "shapes"} · ${current.table}`,
      );
    });
    return () => registerDrawClose(null);
  }, [announce]);

  return { session, waiting, commit, deleteFeature, moveVertex };
}

"use client";

import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { HistoryOp } from "@/lib/metadata/history";
import { randomId } from "@/lib/random-id";
import type { DrawingChange } from "@/lib/sketch/version";
import { readApiError } from "../../api";
import { useOpenSaves } from "../../auth/open-saves";
import type { DocumentSequence } from "../../document-sequence";
import { saverOf, type Saver } from "../../document-states/saver";
import { useSignedInSqlName } from "../../sharing/signed-in";
import { refusalReason, whyRefused } from "../unsaved/refused-save";
import { removalOf } from "../unsaved/removal-of";
import { registerDrawClose, type DrawSelection } from "./draw-mode";
import { isDrawingGone, isShapeGone, sendShape, type ShapeAnswer } from "./send-shape";
import type { ShapeLane } from "./shape-lane";
import { UnsavedShapes, UnsavedShapesContext, type DrawnSession, type Drawing, type DrawTurn, type UnsavedShape } from "./unsaved-shapes";

/**
 * The draw session: dock open to dock close is one session — the first
 * commit mints dataset and layer on the server, every later commit joins
 * them, closing announces the saved layer once all its shapes are stored,
 * and an empty session touches nothing. Client calls are serialized
 * through one lane so a double-click can never mint two sketches; the
 * server serializes again underneath for non-browser callers. Undo and Redo
 * wait in that lane too, but are the map's own: the session is told what
 * they did to its shapes.
 *
 * A shape stays on the map until it is stored. While the server is busy or
 * out of reach it is sent again and again; once it was refused it waits for
 * the person, who has it sent again or lets it go.
 */

export interface SketchFeatureBody {
  kind: string;
  geometry: unknown;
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
  session: DrawnSession | null;
  /** Drawn shapes the server has not taken yet, for the map to keep showing. */
  waiting: readonly UnsavedShape[];
  /** Sends the refused ones again. */
  tryAgain: () => void;
  /** Lets the refused ones go. */
  letGo: () => void;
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

/** What the server answers a new shape with; one that joins a drawing hears
 * its id alone. */
interface Made extends Told {
  featureId: string;
  table: string;
  tableId: string;
  layerId: string;
  layerName: string;
}

type ChangeDone<T> = (answer: Exclude<ShapeAnswer<T>, { kind: "over" }>, stored: (change: StoredChange) => void) => Promise<void>;

/** Why what was drawn before is not on the map any more, and where the next
 * shapes are: another layer, which can have the same name. */
function movedWords({ name, by }: { name: string; by: Saver }, now: string): string {
  const gone = by.kind === "other" ? `${by.name} removed ${name}` : `${name} was removed`;
  return `${gone}. Your next shapes are in ${now === name ? "a new layer" : now}.`;
}

/** How a change is sent until it is answered. */
type How = Parameters<typeof sendShape>[1];
const AT_ONCE: DrawTurn = (work) => work(fetch);

/** Sends one change in its turn, while it is still wanted by then. */
async function sendChange<T>(send: (how: How) => Promise<ShapeAnswer<T>>, done: ChangeDone<T>, { wanted, sending, ...how }: How & {
  wanted?: () => boolean;
  sending?: () => (change: StoredChange) => void;
}): Promise<void> {
  if (wanted && !wanted()) return;
  const stored = sending?.() ?? (() => {});
  const answer = await send(how);
  if (answer.kind !== "over") await done(answer, stored);
}

export function useDrawSession(opts: {
  /** The turn of a shape that begins a drawing, which changes the map. */
  turn?: DrawTurn;
  /** The map's own order of changes: beside the map it says that a change
   * waits for the server. Shapes are sent past it, but not once the map takes
   * no more changes. */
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
  /** Reads the map again: it can have lost a layer. */
  reload: () => void;
  /** The sketch summaries resync after every mutation. */
  reloadSketches: () => Promise<void>;
  /** The builder's transient notice — announcements and refusals alike. */
  announce: (message: string) => void;
  /** Clears a selection whose feature was deleted. */
  onSelectionGone: () => void;
}): DrawSessionApi {
  const {
    turn = AT_ONCE,
    sequence,
    shapes,
    sending,
    mapId,
    onLayerMinted,
    refreshTable,
    reload,
    reloadSketches,
    announce,
    onSelectionGone,
  } = opts;
  const [session, setSession] = useState<DrawnSession | null>(null);
  const [own] = useState(() => new UnsavedShapes());
  const unsaved = useContext(UnsavedShapesContext) ?? own;
  const waiting = useSyncExternalStore(unsaved.subscribe, unsaved.all, unsaved.all);
  // Closing the dock fences in-flight commits: a create or
  // append that settles after the close must not repopulate the session
  // it belonged to. Each opening has its own drawing, replaced at close.
  const drawingRef = useRef<Drawing>({ stored: null });
  // Every shape made here and its drawing, also one that is gone or whose
  // dock is closed: Undo and Redo take shapes away and bring them back.
  const madeRef = useRef(new Map<string, { drawing: Drawing; kind: string }>());
  // Waiting ends with the page.
  const lifeRef = useRef<AbortSignal | undefined>(undefined);
  const reader = useSignedInSqlName();
  useEffect(() => {
    const life = new AbortController();
    lifeRef.current = life.signal;
    return () => life.abort();
  }, []);
  // A step that leaves the page waits for a shape as for any other change.
  useOpenSaves({ open: () => shapes.busy(), refused: () => unsaved.refused().length > 0 });

  /** Notes what the server holds of a drawing. Only the open one shows. */
  const keep = useCallback((drawing: Drawing, stored: DrawnSession) => {
    drawing.stored = stored;
    if (drawing === drawingRef.current) setSession(stored);
  }, []);

  /** The drawing was deleted while its dock is open: the next shape begins a
   * new one, and the page says so then. Undo brings shapes back to the old one
   * alone. */
  const beginAnew = useCallback((drawing: Drawing) => {
    const { layerId, layerName: name } = drawing.stored!;
    // Asked before that shape is stored, which is then the map's last change.
    drawing.removed = removalOf(mapId, layerId).catch(() => null).then((change) => ({ name, by: saverOf(change, null, reader) }));
    drawing.stored = null;
    for (const [id, made] of madeRef.current) if (made.drawing === drawing) madeRef.current.delete(id);
    if (drawing === drawingRef.current) setSession(null);
  }, [mapId, reader]);

  /** Asked before each try: one that a busy server put off may come late. */
  const request = useCallback(
    async (path: string, init: RequestInit) => (sequence?.stale ? sequence.refusal() : fetch(path, init)),
    [sequence],
  );

  /** One change after the other, each with who is told once it is stored. */
  const change = useCallback(
    <T>(send: (how: How) => Promise<ShapeAnswer<T>>, made: number, done: ChangeDone<T>, wanted?: () => boolean): Promise<void> =>
      shapes.change(() => sendChange(send, done, { saves: sequence?.saves, sending, signal: lifeRef.current, made, wanted })),
    [sequence, shapes, sending],
  );

  /** Shows what is stored now. A layer that cannot be drawn says so itself. */
  const show = useCallback(
    async (table: string | null) => {
      try {
        if (table) await refreshTable(table);
        await reloadSketches();
      } catch {
        // The change is stored all the same.
      }
    },
    [refreshTable, reloadSketches],
  );

  /** Sends a finished shape in its turn, until it is stored or refused. */
  const store = useCallback(
    (shape: UnsavedShape): Promise<void> => {
      const { id, kind, geometry, drawing } = shape;
      const init = (layerId?: string) => ({ method: "POST", headers: JSON_BODY, body: JSON.stringify({ feature: { kind, geometry }, featureId: id, layerId }) });
      return change<Made>(
        async (how) => {
          const { stored } = drawing;
          if (stored) {
            // It names the layer, which somebody else can delete alone: the
            // shape would be stored then where no map shows it.
            const answer = await sendShape<Made>(() => request(`/api/sketches/${stored.tableId}/features`, init(stored.layerId)), how);
            if (answer.kind !== "refused" || !(await isDrawingGone(answer.response))) return answer;
            beginAnew(drawing);
          }
          await drawing.removed;
          // The turn ends without it where the editor does.
          return turn((inTurn) => sendShape<Made>(() => inTurn(`/api/maps/${mapId}/sketches`, init()), how)).catch(() => ({ kind: "over" }));
        },
        shape.made,
        async (answer, tell) => {
          if (answer.kind === "refused") {
            const why = whyRefused(await refusalReason(answer.response));
            shapes.refused();
            unsaved.refuse(shape, why);
            return;
          }
          const { stored } = drawing;
          const { featureId, historyStep, drawing: became } = answer.body;
          const committed = { id: featureId, kind };
          madeRef.current.set(featureId, { drawing, kind });
          const { table, tableId, layerId, layerName } = stored ?? answer.body;
          tell({ op: "add", featureId, table, layer: { id: layerId, name: layerName }, historyStep, drawing: became });
          keep(drawing, { table, tableId, layerId, layerName, committed: [...(stored?.committed ?? []), committed] });
          if (!stored) onLayerMinted(layerId);
          const removed = await drawing.removed;
          delete drawing.removed;
          if (removed) announce(movedWords(removed, layerName));
          // The map shows it as stored before it stops showing it as drawn.
          await show(stored ? table : null);
          unsaved.drop(shape);
        },
        () => unsaved.has(shape),
      );
    },
    [announce, beginAnew, change, keep, request, turn, mapId, onLayerMinted, show, shapes, unsaved],
  );

  const commit = useCallback(
    ({ kind, geometry }: SketchFeatureBody): Promise<void> => {
      const shape = { id: randomId(), kind, geometry, made: Date.now(), drawing: drawingRef.current };
      unsaved.add(shape);
      return store(shape);
    },
    [store, unsaved],
  );
  const tryAgain = useCallback(() => {
    for (const shape of unsaved.again()) void store(shape);
  }, [store, unsaved]);
  const letGo = useCallback(() => unsaved.drop(...unsaved.refused()), [unsaved]);

  // What an editor before this one left on the map.
  const storeRef = useRef(store);
  useEffect(() => { storeRef.current = store; });
  useEffect(() => {
    for (const shape of unsaved.all()) void storeRef.current(shape);
  }, [unsaved]);

  /** A change of a stored shape was refused: the shape is as it was. */
  const notDone = useCallback(
    async (answer: ShapeAnswer<Told>) => {
      shapes.refused();
      if (answer.kind === "refused") announce(await readApiError(answer.response));
    },
    [announce, shapes],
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
      await show(table);
    },
    [keep, show],
  );

  /** Somebody else has deleted the shape, or its layer: it goes from this map
   * too, and the step that took it is read. */
  const alreadyGone = useCallback(
    async (words: string, drawing: Drawing, { table, tableId, featureId }: Pick<DrawSelection, "table" | "tableId" | "featureId">, layerToo: boolean, tell: (change: StoredChange) => void) => {
      shapes.refused();
      announce(words);
      tell({ op: "delete", featureId, table });
      onSelectionGone();
      if (!layerToo) return forget(drawing, table, featureId);
      if (drawing.stored?.tableId === tableId) beginAnew(drawing);
      reload();
    },
    [announce, beginAnew, forget, onSelectionGone, reload, shapes],
  );

  const deleteFeature = useCallback(
    ({ layerId, table, tableId, featureId }: DrawSelection): Promise<void> => {
      const drawing = drawingRef.current;
      return change<Told>(
        (how) => sendShape(() => request(`/api/sketches/${tableId}/features/${featureId}?${new URLSearchParams({ layerId })}`, { method: "DELETE" }), how),
        Date.now(),
        async (answer, tell) => {
          const layerGone = answer.kind === "refused" && await isDrawingGone(answer.response);
          if (layerGone || (answer.kind === "refused" && !answer.again && await isShapeGone(answer.response))) {
            await alreadyGone("This shape was already deleted.", drawing, { table, tableId, featureId }, layerGone, tell);
            return;
          }
          // An earlier try of this has deleted it: its answer was lost, and
          // with it the step it made, which is read then.
          const gone = answer.kind === "taken" ? answer.body : answer.again && answer.response.status === 404 ? {} : null;
          if (!gone) {
            await notDone(answer);
            return;
          }
          tell({ op: "delete", featureId, table, historyStep: gone.historyStep, drawing: gone.drawing });
          onSelectionGone();
          await forget(drawing, table, featureId);
        },
      );
    },
    [alreadyGone, change, forget, notDone, onSelectionGone, request],
  );

  const moveVertex = useCallback(
    (
      { layerId, table, tableId, featureId }: DrawSelection,
      vertexIndex: number,
      position: [number, number],
    ): Promise<void> => {
      const drawing = drawingRef.current;
      return change<Told>(
        (how) =>
          sendShape(() => request(`/api/sketches/${tableId}/features/${featureId}`, {
            method: "PATCH",
            headers: JSON_BODY,
            body: JSON.stringify({ vertexIndex, position, layerId }),
          }), how),
        Date.now(),
        async (answer, tell) => {
          if (answer.kind === "refused") {
            const layerGone = await isDrawingGone(answer.response);
            if (layerGone || await isShapeGone(answer.response)) await alreadyGone("This shape was deleted, so its corner did not move.", drawing, { table, tableId, featureId }, layerGone, tell);
            else await notDone(answer);
            return;
          }
          tell({ op: "update", featureId, table, historyStep: answer.body.historyStep, drawing: answer.body.drawing });
          await show(table);
        },
      );
    },
    [alreadyGone, change, notDone, request, show],
  );

  const replayed = useCallback((id: string, there: boolean) => {
    const made = madeRef.current.get(id), stored = made?.drawing.stored;
    if (!made || !stored) return;
    const others = stored.committed.filter((c) => c.id !== id);
    keep(made.drawing, { ...stored, committed: there ? [...others, { id, kind: made.kind }] : others });
  }, [keep]);

  // Closing the dock ends the session: announce what was saved; an empty
  // session vanishes silently. A shape still on its way counts too, so the
  // words wait for it, and where one was refused, the map says that instead.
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

  return { session, waiting, tryAgain, letGo, commit, deleteFeature, moveVertex, replayed };
}

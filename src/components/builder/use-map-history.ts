"use client";

import { useCallback, useEffect } from "react";
import type { Dispatch, SetStateAction } from "react";
import { awaitingHistory, historyControl, type SharedHistory as HistoryAvailability } from "./shared-history";
import { nothingMoved, type HistoryDirection } from "./history-words";
import type { HistoryFacts, Press } from "./history-facts";
import { editHeaders, HISTORY_STEP_HEADER } from "@/lib/edit-basis";
import type { DocumentSequence } from "../document-sequence";
import { readApiError } from "../api";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { FailureKey } from "./use-mutation-lane";
import type { ReplaceRenders } from "./use-layer-renders";
import { takeBackPoint, theDraft } from "./draw/draft";
import type { ShapeLane } from "./draw/shape-lane";
import { underPreview } from "../map-preview/under-preview";

/**
 * Undo/redo coordination, extracted from MapBuilder at the touch (the
 * decomposition rule: the feature that touches the monster file extracts
 * the piece it works on). One press one step, the whole-map response applied
 * as authoritative, its repaint a render replacement (so a superseded repaint
 * never overwrites a newer answer), and the Cmd/Ctrl+Z / Shift+Cmd+Z / Ctrl+Y
 * binding that yields to text editing. The button and the keys are one way,
 * whether or not somebody is drawing.
 *
 * A press takes, in this order: the last point of an unfinished shape; else,
 * once the shapes still on their way are stored, the newest step of the map's
 * history. What it takes is read when its turn comes, so two quick presses
 * take the two newest steps, and it is never a step the person could not see.
 */
export function useMapHistory(opts: {
  mapId: string;
  sequence: DocumentSequence;
  shapes: ShapeLane;
  known: HistoryFacts;
  track: <T>(promise: Promise<T>) => Promise<T>;
  applyMapResponse: (
    body: MapWithLayers,
    partial: boolean,
    epoch: number,
  ) => void;
  reload: () => void;
  fail: (key: FailureKey, message: string) => void;
  clearFailure: (key: FailureKey) => void;
  setHistory: Dispatch<SetStateAction<HistoryAvailability>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  replaceRenders: ReplaceRenders;
}): { applyHistory: (direction: HistoryDirection) => Promise<void> } {
  const {
    mapId,
    sequence,
    shapes,
    known,
    track,
    applyMapResponse,
    reload,
    fail,
    clearFailure,
    setHistory,
    setSelectedId,
    replaceRenders,
  } = opts;

  /** The next step is not one the person has seen: nothing is taken, the
   * page reads the map again, and says so. Presses still waiting were made
   * without knowing either. */
  const catchUp = useCallback((direction: HistoryDirection) => {
    known.moved();
    setHistory(awaitingHistory);
    shapes.replay(null, direction);
    reload();
    fail("history", nothingMoved(direction));
  }, [known, setHistory, shapes, reload, fail]);

  // Undo/redo: the response is the refreshed map plus fresh availability
  // — swap it in and refetch render data for every layer (an undo can
  // change SQL, viz, filters, the layer set or the rows of a drawn table),
  // but never touch the camera: the viewport is deliberately outside the
  // timeline.
  const takeStep = useCallback(
    async (direction: HistoryDirection, press: Press, taken: () => void): Promise<void> => {
      // The halted map says so itself, and a shape that was refused has too:
      // a press that waited for it has nothing to take.
      if (sequence.stale || shapes.lost !== press.lost) return;
      if (known.round !== press.round) {
        fail("history", nothingMoved(direction));
        return;
      }
      const { facts } = known;
      const target = direction === "undo" ? facts.undoTarget : facts.redoTarget;
      if (!target || !facts.editRevision || historyControl(facts, direction).disabled) return;
      const [step] = target.steps;
      if (direction === "undo" && step?.scope === "shape" && !known.shown(step, press)) {
        catchUp(direction);
        return;
      }
      const unconfirmed = (cause: unknown) => {
        fail(
          "history",
          `The ${direction} could not be confirmed. ${
            cause instanceof Error ? cause.message : "Network failure."
          }`,
        );
        reload();
      };
      // Literal paths (not an interpolated verb) so the parity suite can
      // match each call to its documented operation.
      const url =
        direction === "undo"
          ? `/api/maps/${mapId}/undo`
          : `/api/maps/${mapId}/redo`;
      let response: Response;
      try {
        const headers = editHeaders({ editRevision: facts.editRevision }, step && { [HISTORY_STEP_HEADER]: step.id });
        response = await track(fetch(url, { method: "POST", headers }).then(response => sequence.observe(response)));
      } catch (cause) {
        unconfirmed(cause);
        return;
      }
      if (sequence.stale) return;
      if (!response.ok) {
        if (response.status !== 409) {
          fail("history", await readApiError(response));
          return;
        }
        const code = ((await response.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
        if (code === "history_changed") {
          catchUp(direction);
          return;
        }
        // Any other 409 = nothing to apply — the optimistic flag overshot (a
        // no-op edit); resync the buttons instead of surfacing an error.
        try {
          const r = await fetch(`/api/maps/${mapId}/history`);
          if (r.ok) setHistory((await r.json()) as HistoryAvailability);
        } catch {
          // The availability read is best-effort; the buttons resync on
          // the next edit or reload.
        }
        return;
      }
      let body: MapWithLayers & { history: HistoryAvailability };
      try {
        body = (await response.json()) as MapWithLayers & {
          history: HistoryAvailability;
        };
      } catch (cause) {
        unconfirmed(cause);
        return;
      }
      clearFailure("history");
      const { history: fresh, ...mapBody } = body;
      // An applied step is authoritative for the whole map — it
      // supersedes every lane, exactly as a reload does.
      applyMapResponse(mapBody as MapWithLayers, false, Infinity);
      setHistory(fresh);
      if (step) known.made(step.id);
      if (step?.scope === "shape") shapes.replay(step, direction);
      setSelectedId((sel) =>
        sel && mapBody.layers.some((l) => l.id === sel) ? sel : null,
      );
      taken();
      await replaceRenders(mapBody.layers.map((l) => l.id));
      known.drawn(fresh);
    },
    [
      mapId,
      sequence,
      shapes,
      known,
      track,
      applyMapResponse,
      reload,
      clearFailure,
      fail,
      catchUp,
      setHistory,
      setSelectedId,
      replaceRenders,
    ],
  );

  const applyHistory = useCallback(
    async (direction: HistoryDirection): Promise<void> => {
      // Redo has nothing to do with a shape that is not one yet.
      if (theDraft()) {
        if (direction === "undo") takeBackPoint();
        return;
      }
      // While an ordinary edit is on its way the button does not say yet what
      // it would take.
      if (sequence.stale || sequence.editing || known.facts.waiting) return;
      const press = known.press(shapes.lost);
      // One press, one step: they run one at a time, after the shapes that
      // were drawn before them and ahead of those drawn since, so two are
      // never in flight together and their responses cannot land out of
      // order. The repaint is a render replacement: whatever was sent
      // after it, for any layer, outranks it, so a shape drawn since waits
      // for the step and not for the repaint.
      let done: Promise<void> | undefined;
      await shapes.after(() => new Promise<void>((taken) => {
        if (sequence.disposed) { taken(); return; }
        done = sequence.enqueue(() => takeStep(direction, press, taken), "step").finally(taken);
      }));
      await done;
    },
    [sequence, shapes, known, takeStep],
  );

  // Cmd/Ctrl+Z and Shift+Cmd+Z / Ctrl+Y — yielding to text editing,
  // where the browser's native undo stays native. Sliders and color
  // wells hold focus after a drag; they have no text undo, so the
  // shortcut works right after dragging one.
  useEffect(() => {
    const inTextEditing = (t: EventTarget | null): boolean => {
      if (!(t instanceof HTMLElement)) return false;
      if (t.isContentEditable) return true;
      if (t instanceof HTMLTextAreaElement) return true;
      return (
        t instanceof HTMLInputElement &&
        ["text", "search", "number", "email", "url", "password"].includes(
          t.type,
        )
      );
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || underPreview()) return;
      // Undo is a deliberate act: a held chord auto-repeats ~30 times a
      // second, and each repeat would be another step plus a full
      // repaint.
      if (e.repeat) return;
      const key = e.key.toLowerCase();
      const redo = (key === "z" && e.shiftKey) || key === "y";
      const undo = key === "z" && !e.shiftKey;
      if (!undo && !redo) return;
      if (inTextEditing(e.target)) return;
      e.preventDefault();
      void applyHistory(redo ? "redo" : "undo");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [applyHistory]);

  return { applyHistory };
}

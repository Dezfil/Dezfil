"use client";

import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import { awaitingHistory, historyControl, type SharedHistory as HistoryAvailability } from "./shared-history";
import { blockedWords, drawingAwaited, drawingMissing, nextAfterMove, nothingMoved, type HistoryDirection } from "./history-words";
import type { HistoryFacts, Press } from "./history-facts";
import type { NotShown } from "./shown-drawings";
import { readHistory } from "./read-history";
import { DRAWING_VERSION_HEADER, editHeaders, HISTORY_STEP_HEADER } from "@/lib/edit-basis";
import type { DocumentSequence } from "../document-sequence";
import { readApiFailure } from "../api";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { DrawingChange } from "@/lib/sketch/version";
import type { FailureKey } from "./use-mutation-lane";
import type { ReplaceRenders } from "./use-layer-renders";
import type { Renders } from "./render-order";
import { takeBackPoint, theDraft } from "./draw/draft";
import type { ShapeLane } from "./draw/shape-lane";
import { underPreview } from "../map-preview/under-preview";

const nextOf = (facts: HistoryAvailability, direction: HistoryDirection) => direction === "undo" ? facts.undoTarget : facts.redoTarget;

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
  /** The reader's SQL name: their own steps are "your". */
  me: string | null;
  /** What the map shows now. */
  rendersRef: { readonly current: Readonly<Renders> };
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
    me,
    rendersRef,
    track,
    applyMapResponse,
    reload,
    fail,
    clearFailure,
    setHistory,
    setSelectedId,
    replaceRenders,
  } = opts;

  /** Why the next step cannot be taken as the page stands, or stood at a
   * press: its drawing is on its way or could not be drawn. */
  const held = useCallback((direction: HistoryDirection, press = known.press(shapes.lost, rendersRef.current)) => {
    const target = nextOf(known.facts, direction), [step] = target?.eligible ? target.steps : [];
    const why = step ? known.awaits(step, direction, press) : null;
    return why && { why, layer: step.name };
  }, [known, shapes, rendersRef]);

  // Words about a drawing that is not there yet stand only until it is. Any
  // other words are said once and stay until the next press, or until what a
  // press would take is something else: they are about a step that was next.
  const awaited = useRef<{ direction: HistoryDirection; words: string } | null>(null);
  const said = useRef<{ next: string | null } | null>(null);
  const say = useCallback((words: string, of: HistoryDirection | null = null) => {
    awaited.current = of && { direction: of, words };
    said.current = { next: null };
    fail("history", words);
  }, [fail]);
  const unsay = useCallback(() => {
    awaited.current = said.current = null;
    clearFailure("history");
  }, [clearFailure]);
  const sayHeld = useCallback((direction: HistoryDirection, { why, layer }: { why: NotShown; layer: string }) =>
    say(why === "failed" ? drawingMissing(direction, layer, "next") : drawingAwaited(direction), direction), [say]);

  // A press that took nothing says so at once. What the next one would do is
  // known only when the map and its history have been read again, and is said
  // then: it can be somebody else's step, or none.
  const unsaid = useRef<HistoryDirection | null>(null);
  const lookAgain = useCallback(() => {
    if (!(unsaid.current || awaited.current) || known.facts.waiting) return;
    // Behind the reading of the map that is under way.
    void sequence.enqueue(async () => {
      if (known.facts.waiting || sequence.stale) return;
      const waits = awaited.current, direction = unsaid.current ?? waits?.direction;
      if (!direction) return;
      const now = held(direction);
      if (unsaid.current) {
        unsaid.current = null;
        if (now) sayHeld(direction, now);
        else say(nextAfterMove(direction, nextOf(known.facts, direction), me));
      } else if (!now) unsay();
      else if (now.why === "failed" && waits?.words !== drawingMissing(direction, now.layer, "next")) sayHeld(direction, now);
    }, "step").catch(() => {});
  }, [sequence, known, me, held, say, sayHeld, unsay]);
  // Looked at with everything that the page shows anew, and when tiles come,
  // which only the canvas knows of.
  useEffect(lookAgain);
  useEffect(() => known.drawings.watch(lookAgain), [known, lookAgain]);
  useEffect(() => {
    if (!said.current || unsaid.current) return;
    // A map that takes no more changes has its own words for that.
    if (sequence.stale) { unsay(); return; }
    if (awaited.current || known.facts.waiting) return;
    const next = JSON.stringify([known.facts.undoTarget, known.facts.redoTarget].map((target) => target && [target.eligible, target.steps[0]?.id]));
    if (said.current.next === null) said.current.next = next;
    else if (said.current.next !== next) unsay();
  });
  const tookNothing = useCallback((direction: HistoryDirection, words?: string) => {
    unsaid.current = words ? null : direction;
    say(words ?? nothingMoved(direction), words ? direction : null);
    lookAgain();
  }, [say, lookAgain]);

  /** The next step is not one the person has seen: nothing is taken, the
   * page reads the map again, and says so. Presses still waiting were made
   * without knowing either. */
  const catchUp = useCallback((direction: HistoryDirection, words?: string) => {
    known.moved();
    setHistory(awaitingHistory);
    shapes.replay(null, direction);
    reload();
    tookNothing(direction, words);
  }, [known, setHistory, shapes, reload, tookNothing]);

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
        tookNothing(direction);
        return;
      }
      let { facts } = known, target = nextOf(facts, direction);
      if (target && !target.eligible && !facts.waiting) {
        // Why this step cannot be taken may have changed since it was read,
        // as when a person may edit the map again: asked once more. If it
        // stands, a key says it here, where the button has it in its hint.
        const [was] = target.steps, now = await readHistory(mapId);
        if (sequence.stale) return;
        if (now) {
          facts = now;
          target = nextOf(facts, direction);
          if (target?.steps[0]?.id !== was?.id || now.editRevision !== sequence.revision) { catchUp(direction); return; }
          setHistory(now);
        }
        if (target && !target.eligible) {
          say(blockedWords(direction, target, me));
          return;
        }
      }
      if (!target || !facts.editRevision || historyControl(facts, direction).disabled) return;
      const [step] = target.steps;
      // A shape's step is taken as the person saw its drawing. The server is
      // told which version that was, and refuses when it is another by now.
      let seen: Record<string, string> = {};
      if (step?.scope === "shape" && !known.mine(step, direction)) {
        const shown = known.shown(step, press);
        if (!shown) { catchUp(direction); return; }
        if ("missing" in shown) {
          if (shown.missing === "failed") catchUp(direction, drawingMissing(direction, step.name, "now"));
          // It was not there at the press, and may be by now.
          else if (held(direction)) say(drawingAwaited(direction), direction);
          else tookNothing(direction);
          return;
        }
        seen = { [DRAWING_VERSION_HEADER]: shown.version };
      }
      const unconfirmed = (cause: unknown) => {
        // What the map reads next is the answer, and not what ends the words.
        awaited.current = said.current = null;
        fail("history",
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
        const headers = editHeaders({ editRevision: facts.editRevision }, step && { [HISTORY_STEP_HEADER]: step.id, ...seen });
        response = await track(fetch(url, { method: "POST", headers }).then(response => sequence.observe(response, "GET", "", undefined, direction)));
      } catch (cause) {
        unconfirmed(cause);
        return;
      }
      if (sequence.stale) return;
      if (!response.ok) {
        const { code, message } = await readApiFailure(response);
        if (code === "history_changed") {
          catchUp(direction);
          return;
        }
        if (response.status !== 409 || code !== "invalid_request") {
          say(message);
          return;
        }
        // Nothing to apply: the optimistic flag overshot (a no-op edit).
        // Resync the buttons instead of surfacing an error; when that cannot
        // be read they resync on the next edit or reload.
        const now = await readHistory(mapId);
        if (now) setHistory(now);
        return;
      }
      let body: MapWithLayers & { history: HistoryAvailability; drawing?: DrawingChange };
      try {
        body = (await response.json()) as typeof body;
      } catch (cause) {
        unconfirmed(cause);
        return;
      }
      unsaid.current = null;
      unsay();
      const { history: fresh, drawing, ...mapBody } = body;
      // An applied step is authoritative for the whole map — it
      // supersedes every lane, exactly as a reload does.
      applyMapResponse(mapBody as MapWithLayers, false, Infinity);
      setHistory(fresh);
      if (step) known[direction === "undo" ? "undone" : "made"](step.id);
      if (drawing) known.drawings.changed(drawing);
      if (step?.scope === "shape") shapes.replay(step, direction);
      setSelectedId((sel) =>
        sel && mapBody.layers.some((l) => l.id === sel) ? sel : null,
      );
      taken();
      await replaceRenders(mapBody.layers.map((l) => l.id));
    },
    [
      mapId,
      sequence,
      shapes,
      known,
      me,
      track,
      applyMapResponse,
      reload,
      fail,
      say,
      unsay,
      held,
      catchUp,
      tookNothing,
      setHistory,
      setSelectedId,
      replaceRenders,
    ],
  );

  /** The presses that wait for their turn or have it. */
  const steps = useRef(0);
  const applyHistory = useCallback(
    async (direction: HistoryDirection): Promise<void> => {
      // Redo has nothing to do with a shape that is not one yet.
      if (theDraft()) {
        if (direction === "undo" && !sequence.stale) takeBackPoint();
        return;
      }
      // While an ordinary edit is on its way the button does not say yet what
      // it would take.
      if (sequence.stale || sequence.editing || known.facts.waiting) return;
      const press = known.press(shapes.lost, rendersRef.current);
      // With no step or shape before it, a press on a drawing that is on its
      // way is answered now: in its turn it would wait for that drawing.
      if (!steps.current && !shapes.busy() && held(direction, press)?.why === "coming") {
        say(drawingAwaited(direction), direction);
        return;
      }
      // One press, one step: they run one at a time, after the shapes that
      // were drawn before them and ahead of those drawn since, so two are
      // never in flight together and their responses cannot land out of
      // order. The repaint is a render replacement: whatever was sent
      // after it, for any layer, outranks it, so a shape drawn since waits
      // for the step and not for the repaint.
      let done: Promise<void> | undefined;
      steps.current += 1;
      try {
        await shapes.after(() => new Promise<void>((taken) => {
          if (sequence.disposed) { taken(); return; }
          done = sequence.enqueue(() => takeStep(direction, press, taken), "step").finally(taken);
        }));
        await done;
      } finally { steps.current -= 1; }
    },
    [sequence, shapes, known, rendersRef, takeStep, held, say],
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

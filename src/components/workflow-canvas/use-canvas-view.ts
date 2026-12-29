"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useReactFlow, useStore } from "@xyflow/react";
import { clearRectOf } from "./CanvasFurniture";
import type { CanvasView } from "./canvas-opening";
import { Glide, PanelMoves, sameView, sidewaysBy, type Span, type View } from "./node-in-view";
import { TILE_W } from "./tile-geometry";
import type { FlowNode } from "./to-flow";

/**
 * How the canvas moves without anybody dragging it: a node brought beside its
 * panel and the way back, a node or a spot brought into view, and the change
 * between the full view and the framed one, which moves nothing on the screen.
 * None of it is written anywhere.
 */

const GLIDE_MS = 240;

export const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The flow area's origin on the screen: its padding box, since the framed
 * card's border is outside the library's pane. */
function originOf(host: HTMLElement | null) {
  const el = host?.querySelector<HTMLElement>("[data-flow-area]");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left + el.clientLeft, top: r.top + el.clientTop };
}

/** The tile and its words on the screen, were the canvas at this view. The
 * words are centred under the tile and may be wider than it. */
function spansAt(host: HTMLElement, node: FlowNode, view: View): { tile: Span; words: Span } {
  const left = (originOf(host)?.left ?? 0) + view.x + node.position.x * view.zoom;
  const wide = TILE_W * view.zoom;
  const lines = host.querySelectorAll(`.react-flow__node[data-id="${CSS.escape(node.id)}"] [data-tile-words] > *`);
  const words = Math.max(wide, ...Array.from(lines, (line) => line.getBoundingClientRect().width));
  const middle = left + wide / 2;
  return { tile: { left, right: left + wide }, words: { left: middle - words / 2, right: middle + words / 2 } };
}

export function useCanvasView({ hostRef, nodesRef, setView, selected, assistantOpen }: {
  hostRef: RefObject<HTMLDivElement | null>;
  nodesRef: RefObject<FlowNode[]>;
  setView: (next: CanvasView) => void;
  /** The node or source whose panel is open. */
  selected: string | null;
  /** The assistant's pane covers the canvas as the panel does. */
  assistantOpen: boolean;
}) {
  const flow = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const [glide] = useState(() => new Glide());
  const [moves] = useState(() => new PanelMoves());

  const moveTo = useCallback(
    (to: View) => {
      const ms = reducedMotion() ? 0 : GLIDE_MS;
      glide.start(flow.getViewport(), to, ms, performance.now());
      // Straight there: the library's own curve zooms out and in on the way.
      void flow.setViewport(to, { duration: ms, interpolate: "linear" });
    },
    [flow, glide],
  );
  /** A point of the canvas to the middle of the flow area, at this zoom. */
  const centreOn = useCallback(
    (x: number, y: number) => {
      const zoom = flow.getZoom();
      moveTo({ x: width / 2 - x * zoom, y: height / 2 - y * zoom, zoom });
    },
    [flow, height, moveTo, width],
  );

  // The view toggle changes only the frame: the flow area's origin moves
  // between the views, and once the library has measured the container at its
  // new size the viewport moves the other way by the same amount, so every
  // tile stays under the same pixels at the same zoom. A layout effect, so the
  // correction lands in the same frame as the library's measure and no frame
  // paints the old transform at the new origin.
  const from = useRef<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const was = from.current;
    if (!was || width === 0 || height === 0) return;
    from.current = null;
    const is = originOf(hostRef.current);
    if (!is) return;
    const vp = flow.getViewport();
    const [dx, dy] = [was.left - is.left, was.top - is.top];
    moves.carried(dx, dy);
    void flow.setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom });
  }, [flow, height, hostRef, moves, width]);
  const onView = useCallback(
    (next: CanvasView) => {
      from.current = originOf(hostRef.current);
      setView(next);
    },
    [hostRef, setView],
  );

  // The library selects on a press that may become a drag: nothing moves
  // under a held pointer, and what is due happens at its release.
  const held = useRef(false);
  /** Where a press stopped the canvas on its way. */
  const cut = useRef<View | null>(null);
  const now = useRef({ selected, assistantOpen });
  const seen = useRef<{ selected: string; assistantOpen: boolean; right: number } | null>(null);
  const settle = useCallback(() => {
    const host = hostRef.current;
    if (!host || held.current) return;
    const at = glide.heading(flow.getViewport(), performance.now());
    const next = now.current;
    const before = seen.current;
    if (next.selected === null) {
      seen.current = null;
      const back = moves.close(at);
      if (back) moveTo(back);
      return;
    }
    if (before?.selected === next.selected && before.assistantOpen === next.assistantOpen) return;
    const node = nodesRef.current.find((n) => n.id === next.selected);
    if (!node) return;
    const free = clearRectOf(host);
    seen.current = { selected: next.selected, assistantOpen: next.assistantOpen, right: free.right };
    const freed = before?.selected === next.selected && free.right > before.right;
    const by = (view: View) => {
      const { tile, words } = spansAt(host, node, view);
      return sidewaysBy(tile, words, free);
    };
    const to = moves.follow(at, by, freed);
    if (to) moveTo(to);
  }, [flow, glide, hostRef, moveTo, moves, nodesRef]);
  // A frame later, when the panel is laid out and the node wears its
  // selection: a selected node shows its whole name.
  useEffect(() => {
    now.current = { selected, assistantOpen };
    if (selected === null && seen.current === null) return;
    const frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [assistantOpen, selected, settle]);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const onCanvas = (e: Event) => !!(e.target as Element | null)?.closest?.(".react-flow");
    const press = (e: Event) => {
      held.current = true;
      if (!onCanvas(e)) return;
      const at = flow.getViewport();
      const to = glide.stop(at, performance.now());
      if (!to) return;
      // A tile taken hold of stays under the pointer: the canvas stands still.
      void flow.setViewport(at);
      moves.heldUp(at, to);
      cut.current = at;
    };
    const release = () => {
      if (!held.current) return;
      held.current = false;
      // A press that moved nothing, the second of a double click say, only
      // held the canvas up: the chosen node is brought into view after all.
      if (cut.current && sameView(cut.current, flow.getViewport())) seen.current = null;
      cut.current = null;
      requestAnimationFrame(settle);
    };
    // Scrolling or zooming is the person's own way: the page's ends there.
    const wheel = (e: Event) => {
      if (onCanvas(e)) glide.stop(flow.getViewport(), performance.now());
    };
    host.addEventListener("pointerdown", press, true);
    host.addEventListener("wheel", wheel, { capture: true, passive: true });
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    return () => {
      host.removeEventListener("pointerdown", press, true);
      host.removeEventListener("wheel", wheel, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
    };
  }, [flow, glide, hostRef, moves, settle]);

  return { onView, moveTo, centreOn };
}

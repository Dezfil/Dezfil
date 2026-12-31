"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { Ground } from "./draft-geometry";
import type { SketchFeatureBody } from "./use-draw-session";

/**
 * The shape being drawn, before it is one. It stands outside the overlay
 * that draws it because Undo asks for it too, from the keys and from the
 * header, and two quick presses must each find it as the other left it.
 *
 * With it stands whether the map takes any change now. Where it does not,
 * nothing is drawn on, and what was drawn stays: the unfinished shape, and
 * the finished ones whose turn to be stored came too late.
 */

/** A line or polygon, placed point by point. */
export interface VertexDraft {
  tool: "line" | "polygon";
  positions: Ground[];
}
/** A rectangle, circle or freehand shape, dragged out in one go. */
export interface DragDraft {
  tool: "rectangle" | "circle" | "freehand";
  start: Ground;
  current: Ground;
  path: Ground[];
}
export type Draft = VertexDraft | DragDraft;

let draft: Draft | null = null;
const NO_SHAPES: readonly SketchFeatureBody[] = [];
let kept = NO_SHAPES;
const takesAll = () => false;
let holds: () => boolean = takesAll;
const watching = new Set<() => void>();
const tell = () => { for (const told of watching) told(); };

export const theDraft = (): Draft | null => draft;
export const vertexDraftOf = (of: Draft | null): VertexDraft | null => (of && "positions" in of ? of : null);
export const dragDraftOf = (of: Draft | null): DragDraft | null => (of && "path" in of ? of : null);

export function setDraft(next: Draft | null): void {
  if (next === draft) return;
  draft = next;
  tell();
}

/** The open map says whether it takes no more changes; null as it closes. */
export function holdDrawing(when: (() => boolean) | null): void { holds = when ?? takesAll; }
export const drawingHeld = (): boolean => holds();

/** A finished shape that the map did not take any more. */
export function keepShape(shape: SketchFeatureBody): void {
  kept = [...kept, shape];
  tell();
}
/** Nothing of a drawing is left, as on a map just opened. */
export function forgetDrawing(): void {
  if (!draft && !kept.length) return;
  draft = null;
  kept = NO_SHAPES;
  tell();
}

/** Undo while a shape is unfinished: its last point goes, and a shape that
 * is being dragged out goes whole. False where nothing is unfinished. */
export function takeBackPoint(): boolean {
  if (!draft) return false;
  const placed = vertexDraftOf(draft), positions = placed?.positions.slice(0, -1) ?? [];
  setDraft(placed && positions.length > 0 ? { ...placed, positions } : null);
  return true;
}

function subscribe(told: () => void): () => void {
  watching.add(told);
  return () => { watching.delete(told); };
}
export const useDraft = (): Draft | null => useSyncExternalStore(subscribe, theDraft, () => null);
/** Whether one is there, for who does not follow its every point. */
export const useDrafting = (): boolean => useSyncExternalStore(subscribe, () => draft !== null, () => false);
export const useKeptShapes = (): readonly SketchFeatureBody[] => useSyncExternalStore(subscribe, () => kept, () => NO_SHAPES);

/** What of a drawing this page alone has. */
export interface UnsavedDrawing { shapes: number; unfinished: Draft["tool"] | null }
export function useUnsavedDrawing(): UnsavedDrawing {
  const shapes = useSyncExternalStore(subscribe, () => kept.length, () => 0);
  const unfinished = useSyncExternalStore(subscribe, () => draft?.tool ?? null, () => null);
  return useMemo(() => ({ shapes, unfinished }), [shapes, unfinished]);
}

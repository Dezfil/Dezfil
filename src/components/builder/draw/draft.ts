"use client";

import { useSyncExternalStore } from "react";
import type { Ground } from "./draft-geometry";

/**
 * The shape being drawn, before it is one. It stands outside the overlay
 * that draws it because Undo asks for it too, from the keys and from the
 * header, and two quick presses must each find it as the other left it.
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
const watching = new Set<() => void>();

export const theDraft = (): Draft | null => draft;
export const vertexDraftOf = (of: Draft | null): VertexDraft | null => (of && "positions" in of ? of : null);
export const dragDraftOf = (of: Draft | null): DragDraft | null => (of && "path" in of ? of : null);

export function setDraft(next: Draft | null): void {
  if (next === draft) return;
  draft = next;
  for (const told of watching) told();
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

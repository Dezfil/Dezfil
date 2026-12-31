"use client";
import { createContext, useContext } from "react";
import type { DocumentSequence } from "./document-sequence";
import type { Layer } from "@/lib/metadata/maps";
import type { ShapeLane } from "./builder/draw/shape-lane";

export interface DocumentEditorPort {
  sequence: DocumentSequence;
  request: typeof fetch;
  turn: (work: () => Promise<void>) => Promise<void>;
  /** A layer's accepted state, unavailable while it has outstanding edits. */
  settledLayer?: (layerId: string) => Layer | null;
  /** A layer of the open map as the page holds it. */
  heldLayer?: (layerId: string) => Layer | undefined;
  /** Whether a change of a layer was refused and stands on the page. */
  keepsLayer?: (layerId: string) => boolean;
  /** The changes of drawn shapes on their way, on a map. */
  shapes?: ShapeLane;
}
export const DocumentEditorContext = createContext<DocumentEditorPort | null>(null);
/** Descendant write surfaces participate in their editor's document sequence. */
export function useEditorRequest(): typeof fetch {
  return useContext(DocumentEditorContext)?.request ?? fetch;
}

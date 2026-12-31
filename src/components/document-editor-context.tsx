"use client";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { DocumentSequence } from "./document-sequence";
import type { Layer } from "@/lib/metadata/maps";
import type { ShapeLane } from "./builder/draw/shape-lane";

export interface DocumentEditorPort {
  sequence: DocumentSequence;
  request: typeof fetch;
  /** The same for a write that is put together only when its turn has come. */
  write?: (input: string, make: () => Promise<RequestInit>) => Promise<Response>;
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
/** For a write made of what the server holds: another change can go before it. */
export function useEditorWrite(): NonNullable<DocumentEditorPort["write"]> {
  const port = useContext(DocumentEditorContext);
  return port?.write ?? (async (input, make) => (port?.request ?? fetch)(input, await make()));
}
const never = () => () => {};
/** The version of the document the editor stands on by now, whoever's change
 * brought it there; null outside an editor. */
export function useAcceptedRevision(): string | null {
  const sequence = useContext(DocumentEditorContext)?.sequence;
  return useSyncExternalStore(sequence?.subscribe ?? never, () => sequence?.accepted() ?? null, () => null);
}
/** What a surface says of a refusal: nothing of its own where the document
 * waits for a reload by then, which stands on the page with its reason. */
export function useRefusalWords(): (message: string) => string | null {
  const sequence = useContext(DocumentEditorContext)?.sequence;
  return (message) => (sequence?.stale ? null : message);
}

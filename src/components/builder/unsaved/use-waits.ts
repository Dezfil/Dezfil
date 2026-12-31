"use client";

import { useContext, useSyncExternalStore } from "react";
import { DocumentEditorContext } from "../../document-editor-context";
import { waitingWords } from "../../document-states/halt-words";
import { useUnsavedMap } from "./marks";

const never = () => () => {};
const none = () => null;

/** Why nothing on this map can be changed now, as every control that would
 * change it says it; null while it can. */
export function useWaits(): string | null {
  const sequence = useContext(DocumentEditorContext)?.sequence;
  const halt = useSyncExternalStore(sequence?.subscribe ?? never, sequence?.why ?? none, none);
  const { saver } = useUnsavedMap();
  return halt && waitingWords(halt, saver, "map");
}

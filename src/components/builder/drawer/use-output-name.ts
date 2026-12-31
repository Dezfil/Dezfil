"use client";

import { useState } from "react";
import type { OperationDef } from "@/lib/operations/catalog";
import { defaultOutputName } from "./operation-form";

/** A result's name as it stands, and whether a person wrote it. */
export interface NameDraft { readonly text: string; readonly typed: boolean }

/**
 * The name of a tool's result. **The derived default follows the input until
 * the user takes it over**: a name settled before an input was chosen would
 * read `result_buffer` for ever. Once they type, it is theirs; taking the
 * typing back hands it to the default again.
 */
export function useOutputName(operation: OperationDef, inputName: string | null, taken: (name: string) => boolean, kept?: NameDraft) {
  const derived = (): NameDraft => ({ text: defaultOutputName(operation, inputName, taken), typed: false });
  const [name, setName] = useState<NameDraft>(() => kept ?? derived());
  const [namedFor, setNamedFor] = useState(inputName);
  if (namedFor !== inputName) {
    setNamedFor(inputName);
    if (!name.typed) setName(derived());
  }
  return {
    name,
    type: (text: string) => setName({ text, typed: true }),
    takeBack: (old: string) => setName({ text: old, typed: old !== derived().text }),
  };
}

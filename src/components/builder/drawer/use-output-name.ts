"use client";

import { useState } from "react";
import type { OperationDef } from "@/lib/operations/catalog";
import { defaultOutputName } from "./operation-form";

/**
 * The name of a tool's result. **The derived default follows the input until
 * the user takes it over**: a name settled before an input was chosen would
 * read `result_buffer` for ever. Once they type, it is theirs; taking the
 * typing back hands it to the default again.
 */
export function useOutputName(operation: OperationDef, inputName: string | null, taken: (name: string) => boolean) {
  const derived = () => defaultOutputName(operation, inputName, taken);
  const [name, setName] = useState(derived);
  const [edited, setEdited] = useState(false);
  const [namedFor, setNamedFor] = useState(inputName);
  if (namedFor !== inputName) {
    setNamedFor(inputName);
    if (!edited) setName(derived());
  }
  return {
    name,
    type: (typed: string) => { setEdited(true); setName(typed); },
    takeBack: (old: string) => { setEdited(old !== derived()); setName(old); },
  };
}

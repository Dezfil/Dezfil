"use client";

import { useCallback, useState } from "react";
import { readEntry, writeEntry } from "../phone/entry-memory";

const KEPT = "dezfilOpenStep";

/** The step whose rows the list shows. The page's entry in the history keeps
 * it, so Back from a map comes to the same rows. */
export function useOpenStep(): [string | null, (id: string | null) => void] {
  const [open, setOpen] = useState<string | null>(() => {
    const kept = readEntry(KEPT);
    return typeof kept === "string" ? kept : null;
  });
  const choose = useCallback((id: string | null) => {
    setOpen(id);
    writeEntry(KEPT, id);
  }, []);
  return [open, choose];
}

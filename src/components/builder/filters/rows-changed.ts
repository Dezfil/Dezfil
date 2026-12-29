"use client";

import { useSyncExternalStore } from "react";
import { onPrivateReset } from "../../auth/private-state";

/**
 * How often the rows under a layer changed while its query stayed as it was,
 * as they do when a shape is drawn into the table it reads. Nothing in the
 * layer tells of that, so whoever changes the rows says it here, and what was
 * read of them counts as old from then on.
 */
const times = new Map<string, number>();
const watching = new Set<() => void>();
onPrivateReset(() => times.clear());

export function rowsChanged(layerId: string): void {
  times.set(layerId, (times.get(layerId) ?? 0) + 1);
  for (const told of watching) told();
}

const subscribe = (told: () => void) => {
  watching.add(told);
  return () => { watching.delete(told); };
};

export const useRowsChanged = (layerId: string): number =>
  useSyncExternalStore(subscribe, () => times.get(layerId) ?? 0, () => 0);

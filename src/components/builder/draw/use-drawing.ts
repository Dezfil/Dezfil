"use client";

import { useSyncExternalStore } from "react";
import type { Drawing } from "../shared-history";
import { useDrafting } from "./draft";
import type { ShapeLane } from "./shape-lane";

const never = () => () => {};

/** What Undo would take of a drawing that the history does not hold yet. */
export function useDrawing(shapes: ShapeLane | undefined): Drawing {
  const drafting = useDrafting();
  const busy = useSyncExternalStore(shapes?.subscribe ?? never, () => !!shapes?.busy(), () => false);
  return drafting ? "point" : busy ? "shape" : null;
}

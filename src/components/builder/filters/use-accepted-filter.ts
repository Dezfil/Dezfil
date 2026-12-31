import type { LayerFilter } from "@/lib/viz";
import { useAcceptedSetting } from "../unsaved/marks";

/** The same filter as the server last accepted it, for Escape in its fields:
 * a layer has one for each of its columns. One that is not stored yet stands
 * for itself. */
export function useAcceptedFilter<F extends LayerFilter>(shown: F): F {
  const stored = useAcceptedSetting<LayerFilter[]>("filters")?.find((each) => each.field === shown.field && each.kind === shown.kind);
  return (stored as F | undefined) ?? shown;
}

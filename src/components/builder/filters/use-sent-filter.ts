import type { LayerFilter } from "@/lib/viz";
import { useSentSetting } from "../unsaved/marks";

/** The same filter as it was sent last, for Escape in its fields: a layer has
 * one for each of its columns. One that was never sent stands for itself. */
export function useSentFilter<F extends LayerFilter>(shown: F): F {
  const sent = useSentSetting<LayerFilter[]>("filters")?.find((each) => each.field === shown.field && each.kind === shown.kind);
  return (sent as F | undefined) ?? shown;
}

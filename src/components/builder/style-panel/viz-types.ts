import { vizTile, type GeometryKind, type VizType, type VizTileContext } from "../render-data";

/** The types in the order the panel shows them. */
export const VIZ_TYPES: readonly VizType[] = ["points", "arc", "line", "cluster", "icon", "hexbin", "grid", "heatmap"];

const NEEDS_TWO_PLACES: readonly VizType[] = ["arc", "line"];

/** The types a layer's data cannot be drawn as, asked type by type, or null
 * while the data is not known yet. That a layer is too large for a type is no
 * matter of its kind: a filter brings the type back. */
export function ruledOut(kind: GeometryKind, fieldsKnown: boolean, { odPossible, pointBase }: Omit<VizTileContext, "tooLarge">): readonly VizType[] | null {
  if (!fieldsKnown || (kind === null && !pointBase)) return null;
  return VIZ_TYPES.filter((type) => !vizTile(kind, type, { odPossible, pointBase }).available);
}

/** Why types are missing, in one sentence; null when none is. */
export function whyMissing(missing: readonly VizType[]): string | null {
  if (missing.length === 0) return null;
  return missing.some((type) => !NEEDS_TWO_PLACES.includes(type))
    ? "The other types need points."
    : "Arc and Line need an origin and a destination.";
}

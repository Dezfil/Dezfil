import type { GeometryFormat } from "@/lib/geometry-evidence";

export interface GeometryChoice {
  format: GeometryFormat;
  /** Pair columns are ordered x, y; other formats name one column. */
  columns: string[];
  epsg?: number;
}
export type GeometryMode = "unmodified" | "set" | "cleared";
export type GeometryExtent = [number, number, number, number] | null;

export interface GeometryIssue {
  code: "projection_required" | "unsupported_projection" | "h3_unavailable" | "unknown_crs" | "conflicting_crs" | "source_unavailable";
  message: string;
}
/** For a coordinate pair whose numbers are mostly not degrees, sent without a
 * projection: the one listed projection that puts its rows next to other data
 * of the caller, or null when none does or several do. */
export interface ProjectionSuggestion {
  epsg: number | null;
  reason: string;
}
export interface GeometryPreview {
  tableId: string;
  revision: string;
  choice: GeometryChoice;
  canApply: boolean;
  issues: GeometryIssue[];
  /** Counts, class, extent and degree verdict cover only the first 50 rows. */
  rowCount: number;
  unreadableCount: number;
  geometryType: string | null;
  extent: GeometryExtent;
  degreeCompatible: boolean | null;
  /** Null when a projection was sent, or none is missing. */
  projectionSuggestion: ProjectionSuggestion | null;
  /** For a coordinate pair with unreadable rows among these: why, in a
   * sentence with one of the values. Null where no value is to blame. */
  unreadableReason: string | null;
  sample: {
    rows: { index: number; values: Record<string, unknown>; status: "readable" | "missing" | "unreadable" | "projection-required" }[];
    features: { type: "FeatureCollection"; features: { type: "Feature"; id: number; geometry: unknown; properties: Record<string, never> }[] };
  };
}

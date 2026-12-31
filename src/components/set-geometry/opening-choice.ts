import type { GeometryFormat } from "@/lib/geometry-evidence";
import { acceptedColumns } from "./columns";
import { IMPLICIT, UNSET, carriedProjection } from "./projection";
import { suggestedChoice } from "./suggestion";
import type { GeometryInspection, PanelChoice, SeedChoice } from "./types";

/** The drawn format order. */
export const FORMAT_ORDER: readonly GeometryFormat[] = ["pair", "wkt", "geojson", "wkb", "h3"];

export interface Opening {
  choice: PanelChoice;
  /** A first apply carries the drawn footer sentence; a change omits it. */
  mode: "first" | "change";
  /** The projection field is marked and holds no code: the native path. */
  marked: boolean;
}

/**
 * What the panel opens on: the API's current choice with the
 * code it carries; else, for a dataset with geometry whose CRS is assumed,
 * the first projection change the API admits (the stored geometry column,
 * the record's format or WKB hex, no code, no preview); else, for any other
 * dataset with geometry, that column too, for the API to refuse; else the first
 * candidate in the API's order that fits; else the first format that could
 * take the columns there are, left empty for the person to choose. A seed
 * from the proposal strip opens filled in.
 * Nothing is fabricated for a recordless native dataset.
 */
export function openingChoice({ inspection, table, seed }: {
  inspection: GeometryInspection;
  table: { geometryColumn: string | null; crsAssumed: boolean };
  seed?: SeedChoice | null;
}): Opening {
  const mode = table.geometryColumn !== null ? "change" : "first";
  if (seed) return { choice: { format: "pair", columns: [...seed.columns], projection: IMPLICIT }, mode, marked: false };
  const current = inspection.currentChoice;
  if (current) {
    return { choice: { format: current.format, columns: [...current.columns], projection: carriedProjection(current.epsg) }, mode: "change", marked: false };
  }
  if (table.geometryColumn !== null && table.crsAssumed) {
    return {
      choice: { format: inspection.geometryRecord?.format ?? "wkb", columns: [table.geometryColumn], projection: UNSET },
      mode: "change",
      marked: true,
    };
  }
  // A dataset with geometry whose source is not stored any more, its CRS
  // declared or corrected once: the API refuses every change. The stored
  // column itself, so that its refusal reaches the person at once and not
  // after choosing columns for nothing.
  if (table.geometryColumn !== null) {
    return { choice: { format: inspection.geometryRecord?.format ?? "wkb", columns: [table.geometryColumn], projection: IMPLICIT }, mode, marked: false };
  }
  const suggested = suggestedChoice(inspection.candidates);
  if (suggested) return { choice: { ...suggested, projection: IMPLICIT }, mode, marked: false };
  for (const format of FORMAT_ORDER) {
    const accepted = acceptedColumns(format, inspection.columns, table.geometryColumn);
    if (accepted.length >= (format === "pair" ? 2 : 1)) return { choice: { format, columns: [], projection: IMPLICIT }, mode, marked: false };
  }
  return { choice: { format: "pair", columns: [], projection: IMPLICIT }, mode, marked: false };
}

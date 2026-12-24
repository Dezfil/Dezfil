import { lit } from "./sql";

/**
 * A file for the engine's geospatial reader, opened only as the kind its name
 * says. The reader knows some fifty kinds and tells them by content.
 */
export type ReaderFormat = "geojson" | "shapefile" | "geopackage" | "kml";

/** The reader's names for each kind. GeoJSON comes whole or one feature per
 * line, and ArcGIS's JSON and TopoJSON go by the same file names. */
const DRIVERS: Record<ReaderFormat, readonly string[]> = {
  geojson: ["GeoJSON", "GeoJSONSeq", "ESRIJSON", "TopoJSON"],
  shapefile: ["ESRI Shapefile"],
  geopackage: ["GPKG"],
  kml: ["KML"],
};

/** The file as a relation: all of it, or one layer. */
export function fileRelation(format: ReaderFormat, file: string, layer: string | null = null): string {
  return `ST_Read(${[lit(file), ...(layer === null ? [] : [`layer := ${lit(layer)}`]),
    `allowed_drivers := [${DRIVERS[format].map(lit).join(", ")}]`].join(", ")})`;
}

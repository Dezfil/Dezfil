import type { DataTable } from "./api";

/** Where a table comes from: one word and one tone for each source, wherever
 * it is named, in the order the Data page's filter offers them. The API keeps
 * its own words, the keys here. */
export const TABLE_SOURCES: Record<DataTable["source"], { word: string; dot: string }> = {
  upload: { word: "Upload", dot: "var(--source-dot-upload)" },
  overture: { word: "Overture", dot: "var(--source-dot-overture)" },
  osm: { word: "OpenStreetMap", dot: "var(--source-dot-osm)" },
  postgis: { word: "PostGIS", dot: "var(--source-dot-postgis)" },
  url: { word: "URL", dot: "var(--source-dot-url)" },
  operation: { word: "Result", dot: "var(--source-operation)" },
  sketch: { word: "Drawn", dot: "var(--source-dot-sketch)" },
  template: { word: "Template", dot: "var(--source-dot-template)" },
};

export const SOURCE_ORDER = Object.keys(TABLE_SOURCES) as DataTable["source"][];

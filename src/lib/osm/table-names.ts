import { deriveTableName } from "@/lib/ingest/naming";
import type { GeometryClass } from "./geometry";
import { suggestStem, type Selector } from "./query";

/** One import makes a table of each kind of geometry it finds, in this order. */
export const OSM_CLASSES: readonly GeometryClass[] = ["points", "lines", "polygons"];

/** What the names of an import's tables start with: the name it was given,
 * else a word of its tags; a query of one's own has none. */
export function osmStem(name: unknown, selectors: Selector[] | null): string {
  if (typeof name === "string" && name.trim()) return name.trim();
  return selectors ? suggestStem(selectors) : "osm_import";
}

/** The name a class's table asks for; registering it makes it a name in SQL
 * that is free. */
export const osmTableName = (stem: string, cls: GeometryClass) => `${stem}_${cls}`;

/** The names an import would give now, among the ones already taken. */
export function osmTableNames(stem: string, taken: Iterable<string>): string[] {
  const used = new Set(taken);
  return OSM_CLASSES.map((cls) => {
    const name = deriveTableName(osmTableName(stem, cls), used);
    used.add(name);
    return name;
  });
}

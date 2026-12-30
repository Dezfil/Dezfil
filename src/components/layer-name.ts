import { spaced } from "@/lib/style/field-name";

/**
 * The name a new layer takes from its table, for every way a person adds one:
 * "collision_hotspots" becomes "Collision hotspots". It only fills the name
 * in, so what is typed instead stays, and a name a program sends never passes
 * here. The table keeps its own name, which is what its SQL says.
 */
export function layerNameFor(table: string): string {
  const words = spaced(table);
  return words === "" ? table : words.charAt(0).toUpperCase() + words.slice(1);
}

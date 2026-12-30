import type { BasemapKey } from "@/lib/basemap";
import { basemapTone } from "@/lib/basemap-effective";

/**
 * The tone of a published page: light or dark cards over its map.
 *
 * It opens as its author published it, on whatever basemap. From the reader's
 * first pick in the basemaps on it has the tone of what is picked, so the map
 * and its cards never part: Dark is dark, Light and Streets are light.
 * Satellite and Auto have no tone of their own and take the author's.
 *
 * The pick lasts for this load and nothing is stored: one link handed to many
 * people opens the same way for all of them, and an author's change reaches a
 * reader who once picked something else.
 */
export type ViewTheme = "light" | "dark";

/** `picked` is undefined until the reader picks; null is a pick of Auto. */
export function viewTheme(authored: ViewTheme, picked: BasemapKey | null | undefined): ViewTheme {
  return picked === undefined ? authored : basemapTone({ key: picked, custom: false, theme: authored });
}

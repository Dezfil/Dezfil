/**
 * The code that draws a map, which every map waits for: the canvas with its
 * renderer and its layers, and the renderer's worker, which reads the
 * basemap's tiles. A page that stands asks for it ahead of the map, from this
 * server and nothing else: no basemap, no glyph and no tile is asked for
 * before a map is there.
 *
 * A load that failed is not held against the map: MapPresentation.tsx asks
 * for the same code as it draws one.
 */
export async function loadMapCode(): Promise<void> {
  try {
    await import("./MapCanvas");
    // It stays for the maps that open after the first.
    if (typeof Worker === "function") (await import("@/lib/maplibre")).prewarm();
  } catch {
    // The map that opens says what is wrong.
  }
}

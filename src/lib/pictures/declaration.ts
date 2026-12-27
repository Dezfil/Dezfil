/** The stamp is written only after a real style loads. Missing means the
 * fallback, even when the map itself reports idle. */
export function readPaintedStyle(root: { querySelector(selector: string): { getAttribute(name: string): string | null } | null }): string | null {
  return root.querySelector("[data-painted-basemap]")?.getAttribute("data-painted-basemap") ?? null;
}

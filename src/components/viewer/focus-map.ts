import { focusForNow } from "../ui/focus-for-now";

/** Where the focus goes on to when what held it on a published page has gone:
 * the map, or its name where the map itself cannot be drawn. */
export function focusMap(page: HTMLElement | null): void {
  const map = page?.querySelector<HTMLElement>("canvas.maplibregl-canvas");
  if (map) { map.focus({ preventScroll: true }); return; }
  const name = page?.querySelector<HTMLElement>("h1");
  if (name) focusForNow(name);
}

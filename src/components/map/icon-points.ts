/** One point drawn as an icon, or counted into a cluster: position plus
 * properties for styling, tooltips, and live filtering. */
export interface IconPoint {
  position: [number, number];
  properties: Record<string, unknown>;
}

export function iconPoints(geojson: unknown): IconPoint[] {
  const fc = geojson as {
    features?: {
      geometry?: { type?: string; coordinates?: unknown } | null;
      properties?: Record<string, unknown> | null;
    }[];
  };
  const out: IconPoint[] = [];
  for (const f of fc?.features ?? []) {
    if (f.geometry?.type !== "Point") continue;
    out.push({
      position: f.geometry.coordinates as [number, number],
      properties: f.properties ?? {},
    });
  }
  return out;
}

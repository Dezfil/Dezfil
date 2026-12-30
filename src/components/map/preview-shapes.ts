import type * as maplibregl from "maplibre-gl";
import { previewInk } from "./preview-ink";

/** How a preview draws a table's shapes, on its page and in its small
 * picture: polygons filled and outlined, lines stroked, points as circles,
 * all in the one preview ink. A small picture may ask for larger points. The
 * map's style must have loaded. */
export function addPreviewShapes(map: maplibregl.Map, data: GeoJSON.GeoJSON, host: Element | null, theme: "dark" | "light", pointRadius = 3.5): void {
  // The one ink a preview draws in: the interface's accent where it stands.
  const color = previewInk(host, theme);
  map.addSource("table", { type: "geojson", data });
  map.addLayer({
    id: "table-fill",
    type: "fill",
    source: "table",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": color, "fill-opacity": 0.18 },
  });
  map.addLayer({
    id: "table-line",
    type: "line",
    source: "table",
    filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
    paint: { "line-color": color, "line-width": 1.6 },
  });
  map.addLayer({
    id: "table-circle",
    type: "circle",
    source: "table",
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-color": color,
      "circle-radius": pointRadius,
      "circle-opacity": 0.85,
      "circle-stroke-color": theme === "dark" ? "#0b0e14" : "#ffffff",
      "circle-stroke-width": 1,
    },
  });
}

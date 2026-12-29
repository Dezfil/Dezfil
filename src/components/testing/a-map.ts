import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { defaultStyle } from "@/lib/style/defaults";

/** A map as the server answers with it, for the tests of its unsaved state. */
export const aLayer = (over: Partial<Layer> = {}): Layer => ({
  id: "collisions", mapId: "map", name: "Collisions", sql: "SELECT * FROM collisions", style: { ...defaultStyle("point"), pointRadius: 4, opacity: 1 },
  visible: true, tooltip: null, popup: null, publishedFields: null, inLegend: true, viz: { type: "points" }, filters: [],
  legendTitle: null, legendLabels: null, legendAttrs: null, ordinal: 0, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...over,
});
export const aMap = (over: Partial<MapWithLayers> = {}): MapWithLayers => ({
  id: "map", name: "Berlin", viewport: { lng: 13.4, lat: 52.5, zoom: 10 }, basemap: null, customBasemap: null, basemapLayers: null, note: null,
  legendCorner: null, legendOrder: null, timeline: null, widgets: [], widgetsPublished: true, publishToken: null, publishedAt: null, published: false,
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", layers: [aLayer()], ...over,
});

import { useRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { CameraHandle } from "../map/camera-handle";
import { defaultStyle } from "@/lib/style/defaults";
import { POINTS_VIZ } from "@/lib/viz";
import { builderBasemap } from "./builder-basemap";
import { MapPresentation, type LegendEditing } from "./MapPresentation";
import type { PhoneSheet } from "./phone/use-phone-sheet";
import type { LayerRenderData } from "./render-data";
import { mapWidgetEndpoints, useMapPresentation } from "./use-map-presentation";
import { BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * The presentation mounts on what a reader has (the map record, its
 * layers and widgets, the data endpoints) with no authoring part, and the
 * author's legend editing appears only when the host supplies it. The
 * builder renders through the same component with every authoring part.
 */

const layer: Layer = {
  id: "layer-1",
  mapId: "map-1",
  name: "Harbour depths",
  sql: "SELECT 1",
  style: defaultStyle(null),
  visible: true,
  tooltip: null,
  popup: null,
  publishedFields: null,
  inLegend: true,
  viz: POINTS_VIZ,
  filters: [],
  legendTitle: null,
  legendLabels: null,
  legendAttrs: null,
  ordinal: 0,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const HARBOUR: MapWithLayers = {
  id: "map-1",
  name: "Harbour",
  viewport: { lng: 0, lat: 0, zoom: 2 },
  basemap: null,
  customBasemap: null,
  basemapLayers: null,
  note: null,
  legendCorner: null,
  legendOrder: null,
  timeline: null,
  widgets: [
    {
      id: "widget-1",
      type: "note",
      layerId: null,
      title: "Tide notes",
      field: null,
      agg: "count",
      aggField: null,
      unit: null,
      note: "Soundings at low water.",
      format: null,
      visible: true,
    },
  ],
  widgetsPublished: false,
  publishToken: null,
  publishedAt: null,
  published: false,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  layers: [layer],
};

type Told = Partial<Pick<Parameters<typeof MapPresentation>[0], "map" | "audience" | "ask">> & { dash?: Partial<ReturnType<typeof useMapPresentation>["dash"]> };
function Stage({ legend, phone, dash, map = HARBOUR, ...told }: { legend?: LegendEditing; phone?: PhoneSheet } & Told) {
  const renders: Record<string, LayerRenderData> = {};
  const rendersRef = useRef(renders);
  const mapRef = useRef<MapWithLayers | null>(map);
  const cameraRef = useRef<CameraHandle | null>(null);
  const stage = useMapPresentation({
    map,
    renders,
    rendersRef,
    mapRef,
    endpoints: mapWidgetEndpoints(map.id, null),
    cameraRef,
    setFitBounds: () => {},
    fail: () => {},
    clearFailure: () => {},
  });
  return (
    <MapPresentation
      stage={{ ...stage, dash: { ...stage.dash, ...dash } }}
      map={map}
      basemap={builderBasemap(map, {
        theme: "dark",
        basemapUrl: "https://tiles.test/style.json",
        basemapOverrideUrl: null,
        basemapOverrideAttribution: [],
        basemaps: BASEMAPS,
      })}
      theme="dark"
      stageEdges={{ left: 16, right: 16 }}
      fitBounds={null}
      timeline={null}
      audience="reader"
      legend={legend}
      phone={phone}
      {...told}
    />
  );
}

describe("MapPresentation", () => {
  it("mounts on a reader's data alone: the map, the legend, the widgets and the credit", () => {
    const html = renderToStaticMarkup(<Stage />);
    expect(html).toContain("data-map-layer");
    expect(html).toContain("data-drag-canvas");
    expect(html).toContain("Harbour depths");
    expect(html).toContain("Tide notes");
    expect(html).toContain("data-map-credit");
    // Nothing to drag: the legend only reads.
    expect(html).not.toContain("data-dragging");
  });

  /** What a chart and an unapplied selection say of a failure, and whether each offers another try. */
  const says = (message: string, code: string, told: Told) => {
    const count = { ...HARBOUR.widgets[0], id: "count", type: "formula" as const, layerId: "layer-1", title: "Depths" };
    const html = renderToStaticMarkup(<Stage {...told} map={{ ...HARBOUR, widgets: [count] }} dash={{ values: { widgets: [{ id: "count", error: message, errorCode: code }], layers: [] } as never,
      settleStates: { "layer-1": { status: "failed", error: { code, message } } } }} />);
    return html.replace(/<[^>]+>/g, "|").split("|").filter((part) => /Depths|Selection|data|SQL|Try again/.test(part));
  };
  const HIDDEN = 'The dataset "lena.depths" is not available to you.', ASK = "Ask Lena, who owns this map.";

  it.each(["reader", "author"] as const)("says of data that is not the %s's to see whom to ask, and offers no other try", (audience) => {
    const own = "Its data is not available to you.";
    expect(says(HIDDEN, "sql_error", { audience, ask: ASK })).toEqual(["Depths", `${own} ${ASK}`, `Selection not applied to “Harbour depths”: ${own} ${ASK}`]);
    // Where there is nobody to ask.
    expect(says(HIDDEN, "sql_error", { audience, ask: null })).toEqual(["Depths", own, `Selection not applied to “Harbour depths”: ${own}`]);
  });

  it("goes on saying what else failed as before", () => {
    const failed = "The SQL failed to parse or execute.";
    expect(says("Binder Error", "sql_error", { audience: "reader", ask: ASK })).toEqual(["Depths", failed, "Try again", `Selection not applied to “Harbour depths”: ${failed}`, "Try again"]);
  });

  it("has the map and its credit alone on a phone, where the panel holds the rest", () => {
    const stops = [69, 388, 770];
    const covered = { top: 60, right: 0, bottom: 85, left: 0 };
    const html = renderToStaticMarkup(
      <Stage phone={{ shape: "foot", page: { width: 390, height: 844 }, stops, at: 0, helper: false, covered, go: () => {}, stand: () => {}, onPulled: () => {} }} />,
    );
    expect(html).toContain("data-map-layer");
    expect(html).toContain("data-map-credit");
    expect(html).not.toContain("Harbour depths");
    expect(html).not.toContain("Tide notes");
  });

  it("makes the legend draggable only when the author supplies its editing", () => {
    const html = renderToStaticMarkup(
      <Stage
        legend={{
          dragPreview: null,
          onPreview: () => {},
          onDrop: () => {},
          onTextClick: () => {},
          onLabelEdit: () => {},
        }}
      />,
    );
    expect(html).toContain("Harbour depths");
    expect(html).toContain("data-dragging");
  });
});

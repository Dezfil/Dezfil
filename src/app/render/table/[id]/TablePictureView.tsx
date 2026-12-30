"use client";

import * as maplibregl from "@/lib/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { wireMapReadiness } from "@/components/map/capture";
import { attachPreviewStyle, previewStyle } from "@/components/map/preview-basemap";
import { addPreviewShapes } from "@/components/map/preview-shapes";
import { attemptTablePreviewWebGLMap } from "@/components/map/table-preview-webgl";
import { BASEMAP_FALLBACKS, type PreviewBasemaps } from "@/lib/basemap";
import type { ExportImageDefinition } from "@/lib/export/image-definition";
import type { TablePictureState, TableShapes } from "@/lib/table-pictures/drawing";
import { TABLE_PICTURE_FRAME, tablePicturePointRadius } from "@/lib/table-pictures/shape";

type Standing = { failed: string } | { drawn: string } | null;

/** The shapes on their basemap, and what the renderer waits for: that all is
 * drawn, or that it cannot be. A picture without its basemap is none. */
export function TablePictureView({ tableId, basemaps }: { tableId: string; basemaps: PreviewBasemaps }) {
  const host = useRef<HTMLDivElement>(null);
  const [standing, setStanding] = useState<Standing>(null);
  useEffect(() => {
    let stop = () => {};
    const timer = setTimeout(() => {
      const handed = window as { __DEZFIL_EXPORT_DEFINITION__?: unknown; __DEZFIL_PICTURE_SHAPES__?: unknown };
      const definition = handed.__DEZFIL_EXPORT_DEFINITION__ as ExportImageDefinition | undefined;
      const shapes = handed.__DEZFIL_PICTURE_SHAPES__ as TableShapes | undefined;
      const theme = definition?.appearance === "dark" ? "dark" : "light", url = basemaps[theme];
      const fail = (failed: string) => setStanding({ failed });
      if (!definition || !shapes) { fail("Nothing was handed to this page to draw."); return; }
      if (url === null) { fail("There is no basemap to draw on."); return; }
      if (theme === "dark") document.documentElement.dataset.theme = "dark";
      const ground = { url, color: BASEMAP_FALLBACKS[theme] };
      const { lng, lat, zoom } = definition.viewport;
      const attempted = attemptTablePreviewWebGLMap(host.current!, () => new maplibregl.Map({
        container: host.current!, style: previewStyle(ground), center: [lng, lat], zoom, ...maplibregl.MAP_RENDERER_OPTIONS,
        interactive: false, attributionControl: false, fadeDuration: 0,
      }));
      if (!attempted.ok) { fail(attempted.message); return; }
      const map = attempted.value;
      let landed = false;
      attachPreviewStyle(map, ground, () => fail("The basemap could not be loaded."));
      map.on("style.load", () => {
        addPreviewShapes(map, shapes as unknown as GeoJSON.GeoJSON, host.current, theme, tablePicturePointRadius(shapes.features.length));
        landed = true;
      });
      const state: TablePictureState = { table: tableId, style: url, shapes: shapes.features.length };
      const unwire = wireMapReadiness(map, () => landed, (ready) => { if (ready) setStanding((is) => is ?? { drawn: JSON.stringify(state) }); });
      stop = () => { unwire(); map.remove(); };
    }, 0);
    return () => { clearTimeout(timer); stop(); };
  }, [tableId, basemaps]);
  const drawn = standing && "drawn" in standing ? standing.drawn : undefined;
  return (
    <div
      data-export-root=""
      data-export-ready={drawn ? "true" : undefined}
      data-export-state={drawn}
      data-export-failed={standing && "failed" in standing ? standing.failed : undefined}
      style={{ position: "fixed", left: 0, top: 0, width: TABLE_PICTURE_FRAME.width, height: TABLE_PICTURE_FRAME.height }}
    >
      <div ref={host} style={{ position: "absolute", inset: 0 }} />
    </div>
  );
}

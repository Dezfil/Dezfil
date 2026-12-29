import type { ExportImageDefinition } from "@/lib/export/image-definition";
import type { PictureRenderRequest } from "@/lib/export/picture-encode";
import { webpDimensions } from "@/lib/export/picture-encode";
import type { RenderImageResult } from "@/lib/export/render-image";
import { effectiveExtent } from "@/lib/map-extent";
import { PICTURE_QUALITY } from "@/lib/pictures/card";
import { pictureCamera } from "@/lib/pictures/framing";
import { TABLE_PICTURE_FRAME, TABLE_PICTURE_WIDTHS, tablePictureHeight, type TablePictureTheme } from "./shape";

/** Changes when what a picture draws does, so that none made before is shown. */
export const TABLE_PICTURE_RECIPE = 1;

/** Room between the shapes and the picture's edge. */
const ROOM = 40;
/** The closest a picture goes, as a table page's own map does: around a
 * single point there is still a place to recognize. */
const CLOSEST = 13;

/** The shapes a picture draws, as its page is handed them. */
export interface TableShapes {
  type: "FeatureCollection";
  features: { type: "Feature"; geometry: unknown; properties: Record<string, never> }[];
}

/** The view that frames these shapes, or null for shapes that lie nowhere on
 * the world. */
export function tablePictureDefinition(shapes: TableShapes, appearance: TablePictureTheme): ExportImageDefinition | null {
  const { bounds } = effectiveExtent([{ id: "table", visible: true, geojson: shapes, tiles: null, dims: [] }]);
  if (!bounds) return null;
  const [[west, south], [east, north]] = bounds;
  if (west < -180.001 || east > 180.001 || south < -90.001 || north > 90.001) return null;
  const camera = pictureCamera(bounds, TABLE_PICTURE_FRAME, { padding: { top: ROOM, right: ROOM, bottom: ROOM, left: ROOM } }, {});
  return {
    viewport: { ...camera, zoom: Math.min(camera.zoom, CLOSEST) },
    size: { ...TABLE_PICTURE_FRAME },
    mapScale: 1,
    appearance,
    legend: { visible: false, corner: "bottom-left", size: "s" },
    widgets: [],
    title: null,
  };
}

/** What the renderer is asked beside it: the shapes, handed to the page so
 * that its pass need open no data, and the kept sizes. */
export function tablePictureRequest(shapes: TableShapes): PictureRenderRequest {
  return {
    shapes,
    sizes: TABLE_PICTURE_WIDTHS.map((width) => ({ width, height: tablePictureHeight(width), type: "image/webp" })),
    quality: PICTURE_QUALITY,
  };
}

/** What the page says of itself once it has drawn. */
export interface TablePictureState { table: string; style: string; shapes: number }

/** The kept sizes of a picture that is whole: of this table, all its shapes
 * drawn on the style asked for, nothing given up on. */
export function wholeTablePicture(image: RenderImageResult, asked: TablePictureState): Uint8Array[] {
  let said: Partial<TablePictureState> | null = null;
  try { said = JSON.parse(image.consumed ?? "null") as Partial<TablePictureState> | null; } catch { /* Said nothing that can be read. */ }
  const sizes = image.encoded ?? [];
  const whole = said?.table === asked.table && said.style === asked.style && said.shapes === asked.shapes && image.abandoned.length === 0 &&
    sizes.length === TABLE_PICTURE_WIDTHS.length && TABLE_PICTURE_WIDTHS.every((width, i) => {
      const found = webpDimensions(sizes[i]);
      return found?.width === width && found.height === tablePictureHeight(width);
    });
  if (!whole) throw new Error("The table's picture is not whole.");
  return sizes;
}

import type { ExportImageDefinition } from "@/lib/export/image-definition";
import type { PictureRenderRequest } from "@/lib/export/picture-encode";
import { webpDimensions } from "@/lib/export/picture-encode";
import type { RenderImageResult } from "@/lib/export/render-image";
import { fitCamera, MAX_LATITUDE, project, TILE_SIZE, unproject } from "@/lib/fit-camera";
import { boundsOf, expandBounds, type Bounds } from "@/lib/geo-bounds";
import { PICTURE_QUALITY } from "@/lib/pictures/card";
import { TABLE_PICTURE_FRAME, TABLE_PICTURE_WIDTHS, tablePictureHeight, type TablePictureTheme } from "./shape";

/** Changes when what a picture draws does, so that none made before is shown. */
export const TABLE_PICTURE_RECIPE = 2;

/** Room between the shapes and the picture's edge. */
const ROOM = 40;
/** The closest a picture goes, as a table page's own map does: around a
 * single point there is still a place to recognize. */
const CLOSEST = 13;
/** The furthest: the world as high as the picture, and beside itself where
 * the picture is wider. A map goes no further out. */
const FURTHEST = Math.log2(TABLE_PICTURE_FRAME.height / TILE_SIZE);
/** Longitudes may go on past the date line, and are counted from 0 to 360 in
 * some tables. What lies further out is no longitude. */
const MOST_LONGITUDE = 360;

/** The shapes a picture draws, as its page is handed them. */
export interface TableShapes {
  type: "FeatureCollection";
  features: { type: "Feature"; geometry: unknown; properties: Record<string, never> }[];
}

/** The box of what a map can show of these shapes, or null when that is
 * nothing, or when they do not lie on the world. A map ends short of the
 * poles: a shape that reaches past its edge counts up to there, one that lies
 * past it, on no map of the workspace, does not count. */
function boundsOnMap(shapes: TableShapes): Bounds | null {
  let bounds: Bounds | null = null;
  for (const feature of shapes.features) {
    const own = boundsOf([{ features: [feature] }]);
    if (!own) continue;
    const [[west, south], [east, north]] = own;
    if (west < -MOST_LONGITUDE || east > MOST_LONGITUDE || south < -90.001 || north > 90.001) return null;
    if (south > MAX_LATITUDE || north < -MAX_LATITUDE) continue;
    bounds = expandBounds(bounds, [west, Math.max(south, -MAX_LATITUDE), east, Math.min(north, MAX_LATITUDE)]);
  }
  return bounds;
}

/** The view that holds these shapes, or null for shapes that no map shows.
 * It is one that a map takes as it is: a map moves a view that would show
 * more than the world's height. */
export function tablePictureDefinition(shapes: TableShapes, appearance: TablePictureTheme): ExportImageDefinition | null {
  const bounds = boundsOnMap(shapes);
  const fitted = bounds && fitCamera(bounds, TABLE_PICTURE_FRAME, { top: ROOM, right: ROOM, bottom: ROOM, left: ROOM }, { bearing: 0, pitch: 0 }, CLOSEST);
  if (!fitted) return null;
  const zoom = Math.max(fitted.zoom, FURTHEST), half = TABLE_PICTURE_FRAME.height / 2 / 2 ** zoom;
  const [x, y] = project(fitted.lng, fitted.lat);
  const [lng, lat] = unproject(x, Math.min(Math.max(y, half), TILE_SIZE - half));
  return {
    viewport: { ...fitted, lng, lat, zoom },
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

import { bboxAreaKm2, type Bbox } from "@/lib/bbox";

/**
 * What the line under Query Area says, and whether what is chosen may be
 * asked for. The number is the one the server counts, the box around the
 * shape, and the limit is the server's too, so the page never offers what
 * the server refuses.
 */
export type AreaWay = "view" | "rect" | "draw" | "layer" | "boundary";

export interface ChosenArea {
  way: AreaWay;
  /** The box around the area, or null while there is none. */
  box: Bbox | null;
  /** The most one import may cover here, or null where there is no limit or
   * none is known. */
  limitKm2: number | null;
  /** The map shows too much for a rectangle, and nothing was chosen yet. */
  zoomFirst?: boolean;
  /** A query of the person's own that names its area itself. */
  ownArea?: boolean;
}

export interface AreaLine {
  value: string;
  /** Under the line, in amber. */
  problem: string | null;
  /** Said to a screen reader when it appears by itself. */
  said: string;
  /** Whether the area may be asked for. */
  fits: boolean;
}

export const ZOOM_FIRST = "Zoom in to choose an area";
export const OWN_AREA = "Your query sets its own area.";

const SMALLER: Record<AreaWay, string> = {
  view: "Zoom in",
  rect: "Zoom in",
  draw: "Draw a smaller area",
  layer: "Choose a smaller area",
  boundary: "Choose a smaller area",
};

const km2 = (area: number) => (area >= 100 ? Math.round(area).toLocaleString() : area.toFixed(1));

export function areaLine({ way, box, limitKm2, zoomFirst, ownArea }: ChosenArea): AreaLine {
  if (ownArea) return { value: OWN_AREA, problem: null, said: OWN_AREA, fits: true };
  if (!box) {
    return zoomFirst
      ? { value: ZOOM_FIRST, problem: null, said: ZOOM_FIRST, fits: false }
      : { value: "—", problem: null, said: "", fits: false };
  }
  const area = bboxAreaKm2(box);
  if (limitKm2 === null) return { value: `${km2(area)} km²`, problem: null, said: "", fits: true };
  const most = Math.round(limitKm2).toLocaleString();
  if (area <= limitKm2) return { value: `${km2(area)} of up to ${most} km²`, problem: null, said: "", fits: true };
  return { value: `${km2(area)} km²`, problem: `Too big to import. ${SMALLER[way]}: up to ${most} km² at once.`, said: "", fits: false };
}

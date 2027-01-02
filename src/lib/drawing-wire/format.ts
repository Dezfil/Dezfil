import type { LayerRenderData } from "@/lib/layer-render";

/**
 * A layer's inline answer in a compact form, which one of the app's own pages
 * asks for and reads back into the very answer the JSON would have given.
 *
 * The JSON of a large layer writes the name of every property in every row
 * and every number as text, and the browser waits for all of it. Here each
 * column stands by itself: coordinates and numbers as whole numbers over a
 * power of ten, each kept as the step from the one before where that packs
 * better, their bytes sorted by weight; texts once each, where they repeat.
 * What comes back is the same answer, property for property and in the same
 * order, with coordinates to seven decimals, a centimetre on the ground.
 *
 * A drawing is a header, JSON behind its length in four bytes, and then the
 * columns' bytes in the order the header names them.
 */

/** The form's media type. A page asks for it beside JSON, and a server that
 * does not know this version of it answers JSON. */
export const DRAWING_TYPE = "application/vnd.dezfil.drawing.v1";

/** Decimals kept of a coordinate at most. */
export const COORDINATE_DECIMALS = 7;

/** A property that only some of the features have. */
export const VALUE = 0, NOTHING = 1, MISSING = 2;

/** Whole numbers: `width` bytes each, the lowest byte of every number first,
 * then the next. They count from `from`, or from the number before. */
export interface WireInts { count: number; width: number; from: number; steps?: true }

/** What of a feature's properties one column holds. Only the features that
 * have a value take a place in `values`. */
export interface WireColumn {
  name: string;
  /** Which features have a value, `null` or no such property; absent where
   * every one has a value. */
  held?: WireInts;
  values: WireValues;
}

export type WireValues =
  /** Numbers as whole ones over ten to the power of `decimals`. */
  | { as: "numbers"; decimals: number; ints: WireInts }
  /** Numbers that are not: eight bytes each. */
  | { as: "doubles"; count: number }
  /** Any values: the different ones as a JSON list, and each one's place. */
  | { as: "words"; bytes: number; ints: WireInts }
  /** Any values, each in a JSON list. */
  | { as: "list"; bytes: number }
  /** Moments written `2026-12-31`, or `2026-12-31 23:59:59` with what stands
   * between and behind, as days or seconds since 1970. Parts of a second, each
   * without the zeros at its end, are whole numbers of so many digits. */
  | { as: "days"; ints: WireInts }
  | { as: "seconds"; between: string; behind: string; ints: WireInts; digits?: number; parts?: WireInts }
  /** Points, as the way from the feature's first coordinate. */
  | { as: "points"; decimals: number; x: WireInts; y: WireInts };

export interface WireShapes {
  /** The features' geometry types: the different ones, and each one's. */
  types: string[];
  type: WireInts;
  /** How many parts, rings and points each geometry has, from outside in. */
  counts: WireInts;
  decimals: number;
  x: WireInts;
  y: WireInts;
}

export interface WireHeader {
  /** The answer around its features, without the layer's id, which is the
   * asker's to know. */
  answer: Omit<LayerRenderData, "layerId" | "geojson">;
  features: number;
  shapes: WireShapes;
  columns: WireColumn[];
}

/** How deep each geometry type nests its coordinates. */
export const DEPTH: Readonly<Record<string, number>> = {
  Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3,
};

/** A part of a second as it is written behind it. */
export const partOfSecond = (part: number, digits: number): string => (part === 0 ? "" : `.${String(part).padStart(digits, "0").replace(/0+$/, "")}`);

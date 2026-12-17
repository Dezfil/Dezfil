/**
 * A label's halo width is in screen pixels. The text layer draws its halo
 * as an outline on the glyphs' distance field, in a unit of its own: it
 * divides the outline width by the atlas's radius, and the outline then sits
 * three quarters of a unit per atlas pixel out from the glyph's edge, on an
 * atlas face of 64 px drawn at the label's size. These convert between the
 * two, and size the atlas so the widest halo fits.
 */

/** The atlas face the text layer draws glyphs from, in pixels. */
const ATLAS_FACE = 64;
/** Atlas pixels per unit of the text layer's outline width. */
const ATLAS_PER_UNIT = 0.75;

/**
 * The label atlas. Its margin around each glyph and its distance field hold
 * a 3 px halo on a 12 px label; a smaller label's widest halos draw as wide
 * as the field reaches, about a quarter of its size. The edge softness spans
 * the same atlas pixels as the engine's defaults (0.1 over a radius of 12),
 * so letters draw as they did. Cluster counts keep the engine's defaults.
 */
export const LABEL_ATLAS = { sdf: true, buffer: 18, radius: 24, smoothing: 0.05 } as const;

/** The farthest outline the atlas draws, in the text layer's unit. */
const OUTLINE_MAX = LABEL_ATLAS.radius * (1 - LABEL_ATLAS.smoothing / ATLAS_PER_UNIT);

/** The text layer's outline width for a halo of `pixels` on a label of
 * `size` pixels. */
export function labelOutlineWidth(pixels: number, size: number): number {
  if (!(pixels > 0) || !(size > 0)) return 0;
  return Math.min(OUTLINE_MAX, (pixels * ATLAS_FACE) / (ATLAS_PER_UNIT * size));
}

/**
 * The screen pixels an earlier label's halo drew. Before halo widths were
 * pixels, the stored width went to the text layer as its outline width
 * unchanged, on the engine's default atlas, so it drew that many units at
 * the label's size; the whole 0 to 3 scale stayed inside that atlas's reach.
 * Rounded to four places.
 */
export function earlierHaloPixels(width: number, size: number): number {
  if (!(width > 0) || !(size > 0)) return 0;
  return Math.round(((width * ATLAS_PER_UNIT * size) / ATLAS_FACE) * 10_000) / 10_000;
}

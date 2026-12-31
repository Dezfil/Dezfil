import { ApiError } from "@/lib/api/errors";
import { getCustomPalette } from "@/lib/metadata/palettes";
import {
  categoricalColors,
  continuousStops,
  DEFAULT_CATEGORICAL,
  DEFAULT_SEQUENTIAL,
  paletteByName,
  rampColors,
  rampStopColor,
  sequentialColors,
} from "./palettes";
import { NO_DATA_COLOR, type ContinuousFill, type FillPaint, type RgbaColor } from "./style";

/**
 * The second half of a data-driven paint: its colors. Which values,
 * boundaries or range it has is read from the data (see classify.ts); what
 * color each of them gets comes from a palette alone, so a paint can be
 * colored anew without reading a row.
 */

/** Whether a palette of this kind can be resolved now: the curated
 * catalogue, or (for numeric ramps) a saved custom palette. */
export function paletteAvailable(name: string, kind: "sequential" | "categorical"): boolean {
  if (paletteByName(name, kind)) return true;
  return kind === "sequential" && getCustomPalette(name) !== null;
}

/** Whether a palette parts in two around a middle. */
export function isDiverging(palette: string): boolean {
  return paletteByName(palette, "sequential")?.group === "diverging";
}

const unknownPalette = (kind: "sequential" | "categorical", name: string) =>
  new ApiError("invalid_request", `Unknown ${kind} palette "${name}".`, 400);

export function resolvePalette(
  name: string | undefined,
  kind: "sequential" | "categorical",
): string {
  if (name === undefined) return kind === "sequential" ? DEFAULT_SEQUENTIAL : DEFAULT_CATEGORICAL;
  if (!paletteByName(name, kind)) throw unknownPalette(kind, name);
  return name;
}

/** A ramp's colors in place of a palette's, order and any reversal already
 * applied. */
export interface RampSource {
  stops: RgbaColor[];
  positions?: number[];
}

/**
 * A ramp for a numeric fill: the curated catalogue first, then the saved
 * custom palettes; unknown names stay rejected. Reversal is applied
 * here so every consumer bakes identical colors.
 */
export function resolveRamp(
  name: string | undefined,
  reversed: boolean,
  colors?: RampSource,
): RampSource & { palette: string } {
  if (colors) {
    return { palette: name ?? DEFAULT_SEQUENTIAL, stops: colors.stops, positions: colors.positions };
  }
  if (name !== undefined && !paletteByName(name, "sequential")) {
    const custom = getCustomPalette(name);
    if (!custom) throw unknownPalette("sequential", name);
    const ordered = reversed ? [...custom.stops].reverse() : custom.stops;
    return {
      palette: name,
      stops: ordered.map((s) => rampStopColor(s.color)),
      positions: ordered.map((s) => (reversed ? 1 - s.position : s.position)),
    };
  }
  const palette = resolvePalette(name, "sequential");
  return { palette, stops: continuousStops(palette, reversed) };
}

/**
 * Class colors for a classed ramp: curated palettes keep their published
 * per-count sets (upstream-exact); custom palettes sample their gradient
 * evenly.
 */
export function classRampColors(
  name: string | undefined,
  count: number,
  reversed: boolean,
  colors?: RampSource,
): { palette: string; colors: RgbaColor[] } {
  if (colors || (name !== undefined && !paletteByName(name, "sequential"))) {
    const { palette, stops, positions } = resolveRamp(name, reversed, colors);
    return { palette, colors: rampColors(stops, positions, count) };
  }
  const palette = resolvePalette(name, "sequential");
  return { palette, colors: sequentialColors(count, palette, reversed) };
}

export interface RecolorOptions {
  /** Palette name; omitted, the paint's own. */
  palette?: string;
  /** The palette back to front; omitted, as the paint has it. */
  reversed?: boolean;
}

/**
 * The same paint in other colors. Its values and their order, its boundaries,
 * its range and every choice made on them stay as they are; what falls into
 * "other" gets the neutral again. A paint whose colors no palette holds any
 * more, picked by hand or from a palette deleted since, keeps them where no
 * other palette is named, and turns them around where that is asked.
 */
export function recolorPaint(paint: FillPaint, options: RecolorOptions): FillPaint {
  if (paint.type === "constant") {
    throw new ApiError("invalid_request", "This paint is a single color, so there are no values to color.", 400);
  }
  const palette = options.palette ?? paint.palette;
  const reversed = options.reversed ?? paint.reversed === true;
  const kind = paint.type === "categorical" ? "categorical" : "sequential";
  const { reversed: _before, ...rest } = paint;
  void _before;
  const base = { ...rest, palette, ...(reversed ? { reversed } : {}) };
  // Only its own colors stand in for a name that nothing answers to.
  const own = options.palette === undefined && !paletteAvailable(palette, kind);
  const turned = own && reversed !== (paint.reversed === true);
  const inOrder = <Item>(items: Item[]) => (turned ? [...items].reverse() : items);

  if (base.type === "categorical") {
    const colors = own
      ? inOrder(base.map.map((entry) => entry.color))
      : categoricalColors(base.map.length, resolvePalette(palette, "categorical"), reversed);
    return {
      ...base,
      map: base.map.map(({ value }, i) => ({ value, color: colors[i] })),
      other: own ? base.other : { ...NO_DATA_COLOR },
    };
  }
  if (base.type === "quantile") {
    return {
      ...base,
      colors: own ? inOrder(base.colors) : classRampColors(palette, base.colors.length, reversed).colors,
    };
  }
  const { positions: before, center, ...ramp } = base;
  const { stops, positions } = own
    ? { stops: inOrder(base.stops), positions: turned ? before?.map((at) => 1 - at).reverse() : before }
    : resolveRamp(palette, reversed);
  return {
    ...ramp,
    stops,
    ...(positions ? { positions } : {}),
    // A middle belongs to a palette that parts in two.
    ...(own ? (center === undefined ? {} : { center }) : isDiverging(palette) ? { center: center ?? middle(base) } : {}),
  };
}

/** The value a scale draws in the middle of its colors while none is set. */
function middle({ domain, clamp, log }: ContinuousFill): number {
  const [low, high] = clamp ?? domain;
  return log && low > 0 ? Math.sqrt(low) * Math.sqrt(high) : low + (high - low) / 2;
}

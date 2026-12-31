import { counted } from "@/lib/counted";
import type { LayerRenderData } from "@/lib/layer-service";
import { CLUSTER_COLORS, drawnChannels } from "@/lib/style/drawn";
import { representativeColor, type FillPaint, type LayerStyle, type RgbaColor } from "@/lib/style/style";
import { effectiveStyle, isAggregated, type LayerViz } from "@/lib/viz";

/** How much a layer draws: "1 feature", "12 cells". */
export const drawnWords = (viz: LayerViz | null | undefined, count: number): string =>
  counted(count, viz && isAggregated(viz) ? "cell" : "feature");

/** A large layer while the server gets it ready to be drawn. */
export const LAYER_PREPARING = "Preparing the layer…";

/**
 * What a layer is, in one line: how much it draws, and whether that is
 * features or aggregate cells. The layer list has said this; the export
 * menu needs the same sentence, and two surfaces stating the same fact
 * differently is how they drift — so it is one function now.
 *
 * `null` means the render has not answered yet, which the caller shows
 * as it likes; a failed or building render says so in its own words.
 */
export function layerCount(
  viz: LayerViz | null | undefined,
  render: LayerRenderData | undefined,
): string | null {
  if (!render) return null;
  if (!render.ok) return "error";
  if (render.tiles?.state === "building") return LAYER_PREPARING;
  const count = render.featureCount;
  if (count === undefined || count === null) return null;
  return drawnWords(viz, count);
}

/** What kind of thing the layer draws, for surfaces that name it beside
 * the count — the export menu's row identity.
 *
 * A raw line or polygon layer uses the ordinary "points" viz mode, so
 * the viz alone answers "Points" for all three. The
 * render record knows the geometry, and it is the truthful source where
 * the viz has nothing to add. */
export function layerKind(
  viz: LayerViz | null | undefined,
  render?: LayerRenderData | undefined,
): string {
  if (!viz || viz.type === "points") {
    const geometry = (render?.ok ? render.geometryType : null)?.toUpperCase();
    if (geometry?.includes("POLYGON")) return "Polygons";
    if (geometry?.includes("LINE")) return "Lines";
    return "Points";
  }
  switch (viz?.type) {
    case "hexbin":
      return "Hex bins";
    case "grid":
      return "Grid";
    case "heatmap":
      return "Heatmap";
    case "cluster":
      return "Clusters";
    case "arc":
      return "Arcs";
    case "line":
      return "Lines";
    case "icon":
      return "Icons";
    default:
      return "Points";
  }
}

const css = (c: RgbaColor) => `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a})`;

/** One paint channel's colors, in class order — all of them. An empty
 * data-driven list falls back to the constant stroke, the spine's own
 * fallback, never an invented color. */
function paintColors(paint: FillPaint, fallback: RgbaColor): string[] {
  if (paint.type === "constant") return [css(paint.color)];
  const colors =
    paint.type === "categorical"
      ? paint.map.map((m) => m.color)
      : paint.type === "quantile"
        ? paint.colors
        : paint.stops;
  return colors.length ? colors.map(css) : [css(fallback)];
}

/** The colors that identify the layer at a glance — the layer list's
 * spine and the export menu's swatch, one function (a field
 * find: the menu computed its own from the *stored* style, so a hexbin —
 * whose drawn ramp is the viz fill, projected by `effectiveStyle` —
 * showed whatever the point mode last held; it also capped at four
 * colors and blended them, so a long ramp read as its bottom end).
 *
 * The channel is the drawn one: lines and arcs take their visible color
 * from the stroke (a fill-only swatch showed a stale color once the
 * stroke was styled independently), and so do marks that are drawn without a
 * fill; everything else from the effective fill. Clusters and a heatmap have
 * the app's own ramp, or clusters one color of the layer's. Every class color is returned, in order;
 * callers render them as stacked segments, exactly the spine. */
export function layerSwatch(
  style: LayerStyle,
  viz: LayerViz | null | undefined,
  render?: LayerRenderData,
): {
  colors: string[];
  ramp: boolean;
} {
  if (viz?.type === "cluster" || viz?.type === "heatmap") {
    const own = viz.type === "cluster" && viz.color === "fixed" ? [representativeColor(style)] : CLUSTER_COLORS;
    return { colors: own.map(css), ramp: own.length > 1 };
  }
  const effective = viz ? effectiveStyle(style, viz) : style;
  const kind = layerKind(viz, render);
  const drawn = drawnChannels(effective, viz ?? undefined, render?.ok ? render.geometryType : null);
  const colors =
    kind === "Lines" || kind === "Arcs" || (drawn.has("stroke") && !drawn.has("fill"))
      ? paintColors(
          effective.strokeBy ?? { type: "constant", color: effective.stroke },
          effective.stroke,
        )
      : paintColors(effective.fill, effective.stroke);
  return { colors, ramp: colors.length > 1 };
}

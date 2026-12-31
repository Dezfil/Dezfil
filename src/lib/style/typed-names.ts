import { effectiveStyle, isAggregated, isOdViz, type Aggregate, type LayerViz, type LegendAttrs, type LegendChannelKey } from "../viz";
import { cellCounts } from "./field-name";
import type { FillPaint, LayerStyle } from "./style";

/** How a layer is drawn, which decides what the names in its legend are about. */
export interface Drawn {
  style: LayerStyle;
  viz: LayerViz;
}

const column = (name: string | undefined) => (name === undefined ? undefined : { column: name });
const counted = (counts: Aggregate | undefined) => counts && { counts: counts.fn, of: counts.fn === "count" ? null : counts.attribute };

/** What each channel shows: a column, or what the app counts itself. A channel
 * that the legend leaves out for now, as clusters do a layer's colors, still
 * has its column. */
function shownBy({ style: own, viz }: Drawn): Partial<Record<LegendChannelKey, object>> {
  const style = effectiveStyle(own, viz);
  const painted = (paint: FillPaint | undefined) =>
    !paint || paint.type === "constant" ? undefined : (counted(cellCounts(viz, paint.attribute)) ?? column(paint.attribute));
  return {
    fill: painted(style.fill),
    stroke: painted(style.strokeBy) ?? (isOdViz(viz) && viz.targetColor ? { ends: true } : undefined),
    radius: viz.type === "cluster" ? counted({ fn: "count" }) : column(style.pointRadiusBy?.attribute),
    width: column(style.strokeWidthBy?.attribute),
    height: isAggregated(viz) ? counted(viz.elevation?.aggregate) : column(style.heightBy?.attribute),
    color: viz.type === "cluster" && viz.color !== "fixed" ? counted(viz.color) : undefined,
  };
}

/**
 * The typed names that stay true when a layer changes: a name goes with the
 * column or the count it was typed for, and stays through everything else.
 * Null when none is left, undefined when none goes.
 */
export function namesAfter(names: LegendAttrs, before: Drawn, after: Drawn): LegendAttrs | null | undefined {
  const was = shownBy(before), now = shownBy(after);
  const typed = Object.entries(names) as [LegendChannelKey, string | null][];
  const kept = typed.filter(([channel]) => now[channel] !== undefined && JSON.stringify(now[channel]) === JSON.stringify(was[channel]));
  if (kept.length === typed.length) return undefined;
  return kept.length ? Object.fromEntries(kept) : null;
}

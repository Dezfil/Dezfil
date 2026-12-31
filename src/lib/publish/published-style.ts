import { followsColumn } from "@/lib/style/drawn";
import { representativeColor, type LayerStyle } from "@/lib/style/style";
import { shownParts } from "@/lib/style/legend";
import { labelsByPosition, legendLabelsOf, type CarriedLabels, type LegendLabels, type LegendSource } from "@/lib/style/legend-keys";
import { effectiveStyle, isAggregated, type LayerViz, type LegendAttrs, type LegendChannelKey } from "@/lib/viz";

/**
 * The style a published page draws a layer with. A style keeps the settings of
 * every map type, and the page names only columns it reads: a channel that
 * this map type does not draw by a column is left out, and a fill that it does
 * not is one color, which is the one a cluster has. The drawing is the
 * builder's own.
 */
export function publishedStyle(style: LayerStyle, viz: LayerViz): LayerStyle {
  const sent: LayerStyle = { ...effectiveStyle(style, viz) };
  if (!isAggregated(viz) && !followsColumn(viz, "fill")) sent.fill = { type: "constant", color: representativeColor(style) };
  if (!followsColumn(viz, "stroke")) delete sent.strokeBy;
  if (!followsColumn(viz, "radius")) delete sent.pointRadiusBy;
  if (!followsColumn(viz, "width")) delete sent.strokeWidthBy;
  if (!followsColumn(viz, "height")) delete sent.heightBy;
  if (viz.type === "heatmap" || viz.type === "cluster") delete sent.label;
  else if (isAggregated(viz) && sent.label) {
    // Cells are labeled with what they count, and ranked by no column.
    sent.label = { ...sent.label };
    delete sent.label.priorityField;
  }
  return sent;
}

/** A layer's own words in the legend, as a published page carries them. */
export interface PublishedLegendText {
  legendLabels: (string | null)[] | null;
  legendLabelsByKey?: LegendLabels;
  legendAttrs: LegendAttrs | null;
}

/**
 * The words a published page carries for its legend: the labels of the lines
 * and the names of the parts that this legend shows. A word that is kept for
 * another look can name a column or a value the page does not publish.
 */
export function publishedLegendText(
  layer: CarriedLabels & { inLegend: boolean; legendAttrs: LegendAttrs | null },
  drawn: LegendSource & { geometryType?: string | null },
): PublishedLegendText {
  if (!layer.inLegend) return { legendLabels: null, legendAttrs: null };
  const { lines, channels } = shownParts(drawn.style, drawn.viz, drawn.geometryType);
  const labels = among(legendLabelsOf(layer), lines);
  return {
    legendLabels: labelsByPosition(labels, drawn),
    ...(labels ? { legendLabelsByKey: labels } : {}),
    legendAttrs: among<LegendChannelKey, string | null>(layer.legendAttrs, channels),
  };
}

/** The entries whose key is one of these, or null where there are none. */
function among<Key extends string, Text>(texts: Partial<Record<Key, Text>> | null, keys: readonly Key[]): Record<Key, Text> | null {
  const kept = Object.entries(texts ?? {}).filter(([key]) => (keys as readonly string[]).includes(key));
  return kept.length ? (Object.fromEntries(kept) as Record<Key, Text>) : null;
}

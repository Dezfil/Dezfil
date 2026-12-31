import { representativeColor, type LayerStyle } from "@/lib/style/style";
import { legendLineKeys } from "@/lib/style/legend";
import { labelsByPosition, legendLabelsOf, type CarriedLabels, type LegendLabels, type LegendSource } from "@/lib/style/legend-keys";
import { effectiveStyle, type LayerViz } from "@/lib/viz";

/**
 * The style a published page draws a layer with. A heatmap reads no paint and
 * a cluster takes one color for all its bubbles, so for those two the fill is
 * that color and the channels that follow a column are left out, labels
 * included: the page names only columns it reads. The drawing is the
 * builder's own.
 */
export function publishedStyle(style: LayerStyle, viz: LayerViz): LayerStyle {
  if (viz.type !== "heatmap" && viz.type !== "cluster") return effectiveStyle(style, viz);
  const plain: LayerStyle = { ...style, fill: { type: "constant", color: representativeColor(style) } };
  delete plain.strokeBy;
  delete plain.pointRadiusBy;
  delete plain.strokeWidthBy;
  delete plain.heightBy;
  delete plain.label;
  return plain;
}

/**
 * The labels a published page carries: those of the lines its legend shows. A
 * label that is kept for a line of another look can name a column or a value
 * the page does not publish.
 */
export function publishedLabels(layer: CarriedLabels, drawn: LegendSource): { legendLabels: (string | null)[] | null; legendLabelsByKey?: LegendLabels } {
  const shows = new Set(legendLineKeys(drawn.style, drawn.viz));
  const shown = Object.entries(legendLabelsOf(layer) ?? {}).filter(([key]) => shows.has(key));
  if (shown.length === 0) return { legendLabels: null };
  const labels = Object.fromEntries(shown);
  return { legendLabels: labelsByPosition(labels, drawn), legendLabelsByKey: labels };
}

import { representativeColor, type LayerStyle } from "@/lib/style/style";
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

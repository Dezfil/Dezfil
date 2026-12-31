import { isOdViz, type LayerViz } from "../viz";
import type { NewLayerLook } from "./defaults";
import { drawnByFillAlone, painted } from "./drawn";
import type { LayerStyle } from "./style";

/** Icons start twenty pixels tall: a glyph at a point's size is a dot. */
const ICON_RADIUS = 10;

/** The size of a layer's marks before anybody sets one, by how it is drawn.
 * `path` says that its geometry is lines, which start with a width. */
function startsWith(viz: LayerViz, look: NewLayerLook, path: boolean): Pick<LayerStyle, "pointRadius" | "strokeWidth"> {
  return {
    pointRadius: viz.type === "icon" ? Math.max(look.pointRadius, ICON_RADIUS) : look.pointRadius,
    strokeWidth: isOdViz(viz) || path ? look.lineWidth : 0,
  };
}

/**
 * The style of a layer that changes its type: a size that still is the one it
 * started with becomes the one the new type starts with. Any other size was
 * set by somebody and stays, and so does one that follows a column. A fill that
 * is off is turned on where the new type has nothing else to be seen by.
 * Undefined where nothing moves.
 */
export function styleForType(style: LayerStyle, from: LayerViz, to: LayerViz, look: NewLayerLook, path: boolean): LayerStyle | undefined {
  if (from.type === to.type) return undefined;
  const was = startsWith(from, look, path), now = startsWith(to, look, path);
  const next = { ...style };
  if (!style.pointRadiusBy && style.pointRadius === was.pointRadius) next.pointRadius = now.pointRadius;
  if (!style.strokeWidthBy && style.strokeWidth === was.strokeWidth) next.strokeWidth = now.strokeWidth;
  const { fill } = style;
  if (drawnByFillAlone(to) && !painted(style)) {
    next.fillOpacity = look.pointOpacity;
    if (fill.type === "constant" && fill.color.a === 0) next.fill = { ...fill, color: { ...fill.color, a: 1 } };
  }
  const moved = (["pointRadius", "strokeWidth", "fillOpacity", "fill"] as const).some((part) => next[part] !== style[part]);
  return moved ? next : undefined;
}

import { rgbaCss } from "@/lib/style/color";
import type { RgbaColor } from "@/lib/style/style";
import type { LayerViz } from "@/lib/viz";
import { iconSource } from "./icon-source";
import styles from "./LegendSign.module.css";

/**
 * The picture a legend has for a color: a swatch, and for a layer of icons
 * the icon itself in that color, as the map draws it.
 */

/** The image of a layer's icon, or null where its marks are no icons. */
export function legendIcon(viz: LayerViz | undefined): string | null {
  return viz?.type === "icon" ? iconSource(viz.glyph, viz.customSvg).url : null;
}

/** An icon, its image a stencil for one color. The map tints its icons the
 * same way, at full strength whatever the color's own alpha is. Without a
 * color it takes the one of the class. */
export function IconSign({ icon, color, className }: { icon: string; color: RgbaColor | undefined; className: string }) {
  const mask = `url("${icon}") center / contain no-repeat`;
  return <i className={className} style={{ WebkitMask: mask, mask, background: color && `rgb(${color.r}, ${color.g}, ${color.b})` }} data-legend-icon />;
}

export function LegendSign({ color, icon, swatch }: { color: RgbaColor; icon: string | null; /** The surface's own swatch. */ swatch: string }) {
  if (icon) return <IconSign icon={icon} color={color} className={styles.icon} />;
  return <span className={swatch} style={{ background: rgbaCss(color) }} />;
}

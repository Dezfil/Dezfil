import type { Layer as DeckLayer } from "@deck.gl/core";
import { PathStyleExtension, type PathStyleExtensionProps } from "@deck.gl/extensions";
import { ArcLayer, PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import type { DeckColor } from "@/lib/style/deck-style";
import { DARK_PX, LIGHT_PX, type PlaceMark } from "./place-mark";
import type { Ground } from "./tile-parts";

/**
 * The mark of the clicked place as deck layers, to lie over all others. They
 * take no part in pointing, and nothing on the map covers them, whatever is
 * raised in front. The two inks are the light theme's text and panel colors:
 * a dark line with a light edge stands out from a map of any tone, so it is
 * the same in light and dark.
 */

const DARK: DeckColor = [36, 50, 48, 255];
const LIGHT: DeckColor = [255, 255, 255, 255];

/** Draws a path beside its own course and not on it. */
const ASIDE = new PathStyleExtension({ offset: true });
/** A path, and how far to its side it is drawn, in its own widths. */
interface Stripe { path: Ground[]; aside: number }

const overAll = {
  pickable: false,
  parameters: { depthCompare: "always", depthWriteEnabled: false },
} as const;

export function markLayers(mark: PlaceMark, markScale: number): DeckLayer[] {
  const light = LIGHT_PX * markScale;
  const dark = DARK_PX * markScale;
  /** What an arc gains on both sides: the dark edge, and the light one past it. */
  const darkEdge = 2 * dark;
  const lightEdge = darkEdge + light - dark;

  const edges = (id: string, width: number, color: DeckColor) => mark.edges.length > 0 && new PathLayer<Ground[]>({
    id: `clicked-place-${id}`, data: mark.edges, ...overAll,
    getPath: (path) => path as [number, number][],
    getWidth: width,
    getColor: color,
    widthUnits: "pixels",
    capRounded: true,
    jointRounded: true,
  });

  /** A stripe at both sides of a line, this far from its edge. The line is
   * left alone, so it keeps the color it has on what lies under it. */
  const beside = (id: string, width: number, gap: number, color: DeckColor) => mark.lines.length > 0 && new PathLayer<Stripe, PathStyleExtensionProps<Stripe>>({
    id: `clicked-place-line-${id}`, ...overAll,
    data: mark.lines.flatMap(({ path, width: line }) => {
      const aside = (line / 2 + gap) / width + 0.5;
      return [{ path, aside }, { path, aside: -aside }];
    }),
    getPath: (stripe) => stripe.path as [number, number][],
    getWidth: width,
    getColor: color,
    widthUnits: "pixels",
    billboard: mark.upright,
    extensions: [ASIDE],
    getOffset: (stripe) => stripe.aside,
  });

  type Arc = PlaceMark["arcs"][number];
  const arcs = (id: string, more: number, color: DeckColor | null) => mark.arcs.length > 0 && new ArcLayer<Arc>({
    id: `clicked-place-arc-${id}`, data: mark.arcs, ...overAll,
    getSourcePosition: (arc) => arc.source as [number, number],
    getTargetPosition: (arc) => arc.target as [number, number],
    getWidth: (arc) => arc.width + more,
    getHeight: (arc) => arc.height,
    getSourceColor: color ?? ((arc) => arc.sourceColor),
    getTargetColor: color ?? ((arc) => arc.targetColor),
    widthUnits: "pixels",
  });

  type Ring = PlaceMark["rings"][number];
  const rings = (id: string, width: number, color: DeckColor) => mark.rings.length > 0 && new ScatterplotLayer<Ring>({
    id: `clicked-place-ring-${id}`, data: mark.rings, ...overAll,
    getPosition: (ring) => ring.at as [number, number],
    getRadius: (ring) => ring.radius,
    radiusUnits: "pixels",
    billboard: mark.upright,
    filled: false,
    stroked: true,
    getLineWidth: width,
    lineWidthUnits: "pixels",
    getLineColor: color,
  });

  return [
    edges("light", light, LIGHT),
    beside("light", (light - dark) / 2, dark, LIGHT),
    arcs("light", lightEdge, LIGHT),
    rings("light", light, LIGHT),
    edges("dark", dark, DARK),
    beside("dark", dark, 0, DARK),
    arcs("dark", darkEdge, DARK),
    rings("dark", dark, DARK),
    arcs("own", 0, null),
  ].filter((layer): layer is Exclude<typeof layer, false> => layer !== false) as unknown as DeckLayer[];
}

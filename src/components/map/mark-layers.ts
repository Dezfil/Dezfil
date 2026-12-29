import type { Layer as DeckLayer } from "@deck.gl/core";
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

interface Stroke { path: Ground[]; width: number; color?: DeckColor }

const overAll = {
  pickable: false,
  parameters: { depthCompare: "always", depthWriteEnabled: false },
} as const;

export function markLayers(mark: PlaceMark, markScale: number): DeckLayer[] {
  const light = LIGHT_PX * markScale;
  const dark = DARK_PX * markScale;
  /** What a line gains on both sides: the dark edge, and the light one past it. */
  const darkEdge = 2 * dark;
  const lightEdge = darkEdge + light - dark;

  const paths = (id: string, data: Stroke[], color: DeckColor | null) => data.length > 0 && new PathLayer<Stroke>({
    id: `clicked-place-${id}`, data, ...overAll,
    getPath: (stroke) => stroke.path as [number, number][],
    getWidth: (stroke) => stroke.width,
    getColor: color ?? ((stroke) => stroke.color!),
    widthUnits: "pixels",
    // Its own color ends where the line does, as on the layer itself.
    capRounded: color !== null,
    jointRounded: color !== null,
  });

  const around = (width: number, more: number): Stroke[] => [
    ...mark.edges.map((path) => ({ path, width })),
    ...mark.lines.map((line) => ({ path: line.path, width: line.width + more })),
  ];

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
    paths("light", around(light, lightEdge), LIGHT),
    arcs("light", lightEdge, LIGHT),
    rings("light", light, LIGHT),
    paths("dark", around(dark, darkEdge), DARK),
    arcs("dark", darkEdge, DARK),
    rings("dark", dark, DARK),
    paths("own", mark.lines, null),
    arcs("own", 0, null),
  ].filter((layer): layer is Exclude<typeof layer, false> => layer !== false) as unknown as DeckLayer[];
}

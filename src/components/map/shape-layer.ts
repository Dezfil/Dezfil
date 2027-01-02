import type { FilterContext, Layer as DeckLayer, PickingInfo } from "@deck.gl/core";
import { GeoJsonLayer, type GeoJsonLayerProps } from "@deck.gl/layers";
import type { MapLibreOverlay } from "@deck.gl/maplibre";
import { painted, readAsOutlines } from "@/lib/style/drawn";
import type { LayerStyle } from "@/lib/style/style";
import type { LayerViz } from "@/lib/viz";
import { PiercedFill } from "./pierced-fill";

/**
 * A layer's shapes, with one rule deck does not have: shapes of which one sees
 * only the outlines answer the pointer on their lines. Deck finds a shape by
 * its area whether that is painted or not, so districts in outline over
 * colored cells took every hover and click, and the cells could not be read.
 */

/** How wide a line is for the pointer, in pixels, however thin it is drawn. */
const REACH = 12;

const CLEAR = [0, 0, 0, 0];

/** On while a click asks which shape it chooses. Deck picks at once, within
 * the call, and tells its layers no more than that it picks. */
let choosing = false;

interface ShapeProps {
  /** Of the shapes one sees the outlines alone, and they are read on them. */
  onLines?: boolean;
  /** They have a fill all the same, too faint to be seen, and it is drawn. */
  faintFill?: boolean;
}

/** How the shapes of a layer are read, by its look. */
export const readBy = (style: LayerStyle, viz?: LayerViz): Required<ShapeProps> => {
  const onLines = readAsOutlines(style, viz);
  return { onLines, faintFill: onLines && painted(style) };
};

export class ShapeLayer extends GeoJsonLayer<unknown, ShapeProps> {
  static layerName = "ShapeLayer";
  static defaultProps = { onLines: false, faintFill: false } as never;

  /** Each part of an outline is drawn only where it is of use, since the
   * lines of many shapes are most of what a frame costs. The drawn lines are
   * for the picture and the wide ones for the pointer, and in the picture
   * while the wash is on one of them. The area is nothing one points at, drawn
   * only where it has a fill at all, and still the place where a click chooses the shape: then a shape is
   * what it is for any other layer, its area and its drawn line, and the wide
   * lines reach into no neighbor. */
  filterSubLayer(context: FilterContext): boolean {
    const part = this.props.onLines ? context.layer.id.slice(`${this.id}-polygons-`.length) : null;
    if (part === "fill") return context.isPicking ? choosing : this.props.faintFill === true;
    if (part === "stroke") return !context.isPicking || choosing;
    if (part === "reach") return context.isPicking ? !choosing : this.isLit();
    return super.filterSubLayer(context);
  }

  /** Whether the pointer lights one of the shapes: a tile is told which, and
   * otherwise the layer hears of it here. */
  private isLit(): boolean {
    return Number(this.props.highlightedObjectIndex ?? -1) >= 0 || (this.state as { lit?: boolean } | undefined)?.lit === true;
  }

  _updateAutoHighlight(info: PickingInfo): void {
    Object.assign(this.state, { lit: info.picked });
    super._updateAutoHighlight(info);
  }

  renderLayers(): ReturnType<GeoJsonLayer["renderLayers"]> {
    const layers = super.renderLayers();
    const line = this.props.onLines && layers.flat().find((layer) => layer && layer.id === `${this.id}-polygons-stroke`);
    if (!line) return layers;
    // The same lines again under the drawn ones, clear and wide enough to
    // point at. The wash under the pointer paints them.
    const reach = (line as DeckLayer).clone({ id: `${this.id}-polygons-reach`, getColor: CLEAR, widthMinPixels: REACH } as object);
    // The wash is on the lines alone, not over the area that did not answer.
    const unlit = layers.map((layer) => (isFill(layer, this.id) ? layer.clone({ highlightColor: CLEAR } as object) : layer));
    return [reach, ...unlit] as typeof layers;
  }
}

const isFill = (layer: unknown, id: string): layer is DeckLayer => (layer as DeckLayer | null)?.id === `${id}-polygons-fill`;

/** The props of a layer's shapes, as the canvas and its tiles make them. */
export const shapeLayer = (props: object) => new ShapeLayer({ _subLayerProps: FILL, ...(props as GeoJsonLayerProps & ShapeProps) });
const FILL = { "polygons-fill": { type: PiercedFill } };

/** What a click chooses: also an outline that it only lies inside of, and
 * none that it lies beside. */
export function pickWholeShape(overlay: Pick<MapLibreOverlay, "pickObject">, { x, y }: Pick<PickingInfo, "x" | "y">): PickingInfo | null {
  choosing = true;
  try {
    return overlay.pickObject({ x, y });
  } finally {
    choosing = false;
  }
}

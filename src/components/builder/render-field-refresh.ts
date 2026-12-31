import { isLiveKind, liveFilters } from "@/lib/live-filters";
import {
  dockedTimelineField,
  privateFieldNeeds,
  shiftsAutomaticFields,
  widensPrivateFields,
  type PrivateFieldNeeds,
  type PrivateMapContext,
} from "@/lib/field-dependencies";
import { isAggregated } from "@/lib/viz";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { LayerRenderData } from "./render-data";

/**
 * When an edit needs the layer's render again for what its features carry.
 * An inline render carries only the fields the layer and its map read (the
 * private field policy), so an edit that makes the layer read a field its
 * last render was built without asks for a new render, whatever else the
 * edit changes. A tiled render carries the shared archive's fields and
 * keeps its own refresh rule.
 *
 * The comparison is between the accepted state before the edit and after
 * it. A render shown for the earlier state carries what that state needed,
 * and one that adds a need asks again, so what is shown always carries what
 * the accepted state reads once its newest answer lands. An edit that only
 * drops needs leaves it sufficient, except where automatic interactions
 * would show other fields over a new render: then it asks again too, so
 * the tooltip shows what a reload would.
 */

const NO_MAP: PrivateMapContext = { timeline: null, widgets: [] };

/** Whether a render built under `before` no longer shows what one built
 * under `after` would. */
function outdated(before: PrivateFieldNeeds, after: PrivateFieldNeeds): boolean {
  return widensPrivateFields(before, after) || shiftsAutomaticFields(before, after);
}

/** A render shown inline. A layer with no render has nothing shown to be
 * short of a field: the builder asks for every layer's first render after
 * the accepted state it is to read. */
function inline(render: LayerRenderData | undefined): boolean {
  return render !== undefined && render.tiles === undefined;
}

/** Whether a render stands for the layer under any date or number filter: all
 * its features are there for the canvas to filter, and few enough for every
 * type. Any other was made, measured or refused under the bounds of its time. */
function holdsAnyBounds(render: LayerRenderData, before: Layer): boolean {
  return render.ok && inline(render) && !render.tooLargeFor &&
    (render.liveFiltered === true || !before.filters.some((filter) => isLiveKind(filter) && (filter.min !== null || filter.max !== null)));
}

/** Whether a layer edit makes an inline layer read a field its last render
 * may lack (a style channel, a label or its priority, an interaction field
 * or automatic interactions, a filter the canvas applies), or changes what
 * its automatic interactions show. So does an edit of the filters where the
 * last render says how the layer can be drawn only as they were. */
export function layerEditNeedsRender(
  before: Layer,
  after: Layer,
  map: PrivateMapContext | null,
  render: LayerRenderData | undefined,
): boolean {
  if (render && after.filters !== before.filters && !holdsAnyBounds(render, before)) return true;
  if (!inline(render)) return false;
  const context = map ?? NO_MAP;
  return outdated(
    privateFieldNeeds(before, context),
    privateFieldNeeds(after, context),
  );
}

/** What a layer's features are, apart from the fields they carry: its kind,
 * and of cells their size and what they count. */
const shape = ({ viz }: Layer): string => JSON.stringify(isAggregated(viz) ? [viz.type, viz.cellKm, viz.aggregate, viz.elevation?.aggregate] : viz.type);

/** Whether a layer can be drawn as edited only from a new render: it draws
 * other features, or reads a field the ones it has were sent without. */
export function drawnOnlyAnew(before: Layer, after: Layer, map: PrivateMapContext): boolean {
  return shape(before) !== shape(after) || widensPrivateFields(privateFieldNeeds(before, map), privateFieldNeeds(after, map));
}

/**
 * The layers a map edit needs to render again, in map order. A timeline
 * dock that shifts which filters the canvas applies changes the query of
 * any layer, tiled or inline; a widget or timeline edit that makes an
 * inline layer read a field its last render may lack, or changes what its
 * automatic interactions show, changes what its features must carry.
 */
export function mapEditRenders(
  before: PrivateMapContext | null,
  after: MapWithLayers,
  renders: Readonly<Record<string, LayerRenderData>>,
): string[] {
  const prior = before ?? NO_MAP;
  return after.layers
    .filter((layer) => {
      if (!renders[layer.id]) return false;
      const was = liveFilters(layer.viz, layer.filters, dockedTimelineField(layer.id, prior.timeline));
      const is = liveFilters(layer.viz, layer.filters, dockedTimelineField(layer.id, after.timeline));
      if (was.length !== is.length || was.some((filter, i) => filter !== is[i])) return true;
      return (
        inline(renders[layer.id]) &&
        outdated(privateFieldNeeds(layer, prior), privateFieldNeeds(layer, after))
      );
    })
    .map((layer) => layer.id);
}

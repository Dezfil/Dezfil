import { ApiError } from "@/lib/api/errors";
import { publishedMessage } from "@/lib/api/error-catalogue";
import { layerExtent, type LayerExtent } from "@/lib/extent-service";
import type { LayerRenderData } from "@/lib/layer-service";
import type { Layer, MapRecord } from "@/lib/metadata/maps";
import type { DatasetScope } from "@/lib/query/access";
import { isValidFilters, type LayerFilter } from "@/lib/viz";
import { assertPublishedSelections, computeWidgetValues, renderLayerWithSelections, type WidgetValues } from "@/lib/widget-service";
import { isValidSelections, selectionFilter, type WidgetSelection } from "@/lib/widgets";
import { sanitizePublishedRender } from "./publish-service";
import { readerWindow, underReaderWindow } from "./reader-window";

/**
 * What a published page asks for once it stands, under a reader's own choices:
 * the numbers on its cards, a computed layer drawn again, a layer's extent.
 * The page of a published link asks by its token, and somebody who looks at
 * the map before it is public asks signed in; both are answered here, so a
 * rule about what a reader may ask for has one place.
 *
 * Each takes the request's body and how to find the map. The body is checked
 * first, then the map is looked up; null means that the page has no such
 * thing, whether it never had or the author hid it.
 */
export interface ReaderMap {
  map: MapRecord;
  layers: Layer[];
  /** Whose reach the answer is drawn in. */
  scope: DatasetScope;
  /** Throws where the map is no longer theirs to read. Asked once the answer
   * is there and before it goes out. */
  confirm: () => void;
}
type Find = () => ReaderMap | null;

function invalid(message: string): never {
  throw new ApiError("invalid_request", message, 400);
}

function widgetSelections(value: unknown): WidgetSelection[] {
  const selections = value ?? [];
  if (!isValidSelections(selections)) {
    invalid("selections must be a list of { widgetId, kind: values | range, … } entries, at most one per widget.");
  }
  return selections;
}

/** A failed widget's message to a reader is the catalogue sentence for its
 * code; the raw engine text stays on the builder's own lane. */
export const readerNumbersWire = (values: WidgetValues): WidgetValues => ({
  ...values,
  widgets: values.widgets.map((w) => ("error" in w ? { ...w, error: publishedMessage(w.errorCode) } : w)),
});

/**
 * The numbers on the cards. Reader-supplied selections and the reader's window
 * on the map's own timeline pass the same validation and escaping as stored
 * filters.
 */
export async function readerNumbers(body: Record<string, unknown>, find: Find, signal?: AbortSignal): Promise<WidgetValues | null> {
  const selections = widgetSelections(body.selections);
  const window = readerWindow(body.timeline);
  const reader = find();
  if (!reader?.map.widgetsPublished) return null;
  const { map, layers, scope } = reader;
  // A hidden widget is absent from the published payload, so a retained id
  // must behave exactly like an unknown one: its selection resolves to
  // nothing anywhere downstream, never a filter through a card the surface
  // no longer shows.
  const visible = new Set(map.widgets.filter((w) => w.visible).map((w) => w.id));
  const active = selections.filter((s) => visible.has(s.widgetId));
  // Reader selections must be evaluable before anything evaluates: the
  // induction half of the disclosure guard on this lane.
  await assertPublishedSelections(scope, map, layers, active, signal);
  const values = await computeWidgetValues(scope, map, await underReaderWindow(scope, map.timeline, layers, window, signal), active, undefined, signal);
  reader.confirm();
  return readerNumbersWire(values);
}

/**
 * One computed layer (hexbin, grid, cluster, heatmap) drawn again under a
 * reader's selections. Its properties carry the effective published field
 * set, exactly as the view does, and a refused layer the catalogue sentence.
 * A hidden layer is absent from the published surface, so it is answered for
 * exactly as a layer that does not exist.
 */
export async function readerDrawing(body: Record<string, unknown>, layerId: string, find: Find, signal?: AbortSignal): Promise<LayerRenderData | null> {
  const selections = body.selections ?? [];
  if (!isValidFilters(selections)) invalid("selections must be a list of filters: { field, kind: range | timerange | values, … }.");
  const reader = find();
  if (!reader?.map.widgetsPublished) return null;
  const { timeline, widgets, widgetsPublished } = reader.map;
  const layer = reader.layers.find((l) => l.id === layerId);
  if (!layer?.visible) return null;
  const render = await renderLayerWithSelections(reader.scope, layer, selections, signal, { published: { timeline, widgets, widgetsPublished } });
  reader.confirm();
  return sanitizePublishedRender(render);
}

/**
 * A layer's current extent: what the reader's own state leaves drawn, for the
 * case the browser cannot answer, a tiled layer, whose features never reach
 * it whole.
 *
 * The reader never names a field. Widget selections arrive keyed by widget
 * id and their field comes from the stored widget, exactly as for the
 * numbers; so does the timeline window, which moves the published timeline or
 * nothing. That is what keeps this from becoming a way to query a column the
 * publication does not expose.
 *
 * Empty is a distinct outcome from a failure: filtering everything away is a
 * normal thing for a reader to do.
 */
export async function readerExtent(body: Record<string, unknown>, layerId: string, find: Find, signal?: AbortSignal): Promise<LayerExtent | null> {
  const window = readerWindow(body.timeline);
  const reader = find();
  // A hidden layer is absent from the published payload; asking for its
  // extent must read exactly like asking for a layer that is not there.
  const layer = reader?.layers.find((l) => l.id === layerId && l.visible);
  if (!reader || !layer) return null;
  const { map, layers, scope } = reader;
  const extra: LayerFilter[] = [];
  const selections = widgetSelections(body.selections);
  if (map.widgetsPublished) {
    // A hidden widget's id behaves exactly like an unknown one.
    const visible = new Map(map.widgets.filter((w) => w.visible && w.layerId === layerId).map((w) => [w.id, w]));
    const active = selections.filter((s) => visible.has(s.widgetId));
    // The same gate the numbers have: a selection must be evaluable before
    // anything evaluates it, so a drifted field or an incompatible kind
    // answers its documented code rather than reaching the engine as a
    // generic failure.
    await assertPublishedSelections(scope, map, layers, active, signal);
    for (const selection of active) {
      const filter = selectionFilter(selection, visible.get(selection.widgetId));
      if (filter) extra.push(filter);
    }
  }
  const [drawn] = await underReaderWindow(scope, map.timeline, [layer], window, signal);
  const extent = await layerExtent(scope, drawn, extra, signal).catch((error: unknown) => {
    // The documented sentence for the code, as every published answer has.
    throw error instanceof ApiError ? new ApiError(error.code, publishedMessage(error.code), error.status) : error;
  });
  reader.confirm();
  return extent;
}

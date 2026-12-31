import { bubbleCounts } from "@/lib/cluster";
import { AUTO_TOOLTIP_FIELDS } from "@/lib/field-dependencies";
import { cellCounts, wordsTogether } from "@/lib/style/field-name";
import { readsIntervals } from "@/lib/interval-text";
import { fieldText, isEmptyValue, namesSomething } from "@/lib/style/field-text";
import { formatCompact } from "@/lib/style/legend";
import type { RenderedLayer } from "./MapCanvas";

/**
 * What the pop-up and the hint under the pointer say about a feature. Pure:
 * the layer as it is drawn now and the feature's fields in, words out.
 */

type Fields = Record<string, unknown>;
type SaidLayer = Pick<RenderedLayer, "name" | "style" | "viz" | "popup" | "tooltip" | "intervals">;

/** What a layer says of its fields where somebody reads them. */
export interface FieldsSaid {
  /** Tooltip fields; null/undefined = automatic (first few properties). */
  tooltip?: string[] | null;
  /** Click pop-up fields; null/undefined = automatic. */
  popup?: string[] | null;
  /** The fields that hold time differences, whose text is the engine's. */
  intervals?: readonly string[];
}

/** A field by its own name, then its name and its value as they are written. */
export type FieldRow = [field: string, words: string, text: string];

export interface PopupCard {
  /** The layer, over the title. Null where the layer itself is the title. */
  layer: string | null;
  title: string;
  /** Everything but the field that became the title. */
  rows: FieldRow[];
}

/** Field rows for the tooltip and the pop-up — one rule for both. Null
 * fields = automatic first few (the count shared with the published
 * projection); reserved properties never show. */
export function fieldEntries(
  props: Fields,
  fields: string[] | null,
  tiled: boolean,
  dropValue = false,
): [string, unknown][] {
  return fields === null
    ? Object.entries(props)
        // layerName is deck's MVT metadata; __anchor is the server-computed
        // label anchor; elev is the reserved extrusion value — none of them
        // are data.
        .filter(
          ([k]) =>
            k !== "__anchor" && k !== "elev" && !(tiled && k === "layerName"),
        )
        // A count-aggregated cell's value IS its count — one row, not two
        // identical numbers.
        .filter(([k]) => !(dropValue && k === "value"))
        .slice(0, AUTO_TOOLTIP_FIELDS)
    : fields.filter((f) => f in props).map((f) => [f, props[f]]);
}

/** The layer's cells (hex bins or grid), when it draws any. */
function cells(layer: SaidLayer) {
  return layer.viz?.type === "hexbin" || layer.viz?.type === "grid" ? layer.viz : null;
}

function shown(layer: SaidLayer, props: Fields, fields: string[] | null | undefined, tiled: boolean): [string, unknown][] {
  // A cell counted by its rows has value ≡ count.
  return fieldEntries(props, fields ?? null, tiled, cells(layer)?.aggregate.fn === "count");
}

/** The rows of one card or hint. A cell's numbers read exactly like its label
 * and the legend: compact, no floating-point noise. Everything else reads as
 * the answer has it. */
function written(layer: SaidLayer, entries: [string, unknown][], bubble = false): FieldRow[] {
  const { viz } = layer;
  const words = wordsTogether(entries.map(([name]) => ({
    name,
    counts: bubble && viz?.type === "cluster" ? bubbleCounts(viz.color, name) : cellCounts(viz, name),
  })));
  return entries.map(([field, value]) =>
    [field, words(field), cells(layer) && typeof value === "number" ? formatCompact(value) : fieldText(field, inWords(layer, field, value))]);
}

const holdsIntervals = (layer: SaidLayer, field: string) => layer.intervals?.includes(field) ?? false;
const inWords = (layer: SaidLayer, field: string, value: unknown) =>
  typeof value === "string" && holdsIntervals(layer, field) ? readsIntervals(value) : value;

/** The hint under the pointer: the layer's hover fields. `bubble` says that
 * the pointer is on a cluster, whose fields are counts and not a row's. */
export function hintRows(layer: SaidLayer, props: Fields, tiled: boolean, bubble = false): FieldRow[] {
  return written(layer, shown(layer, props, layer.tooltip, tiled), bubble);
}

/** A day or a moment, which the answer spells as text. */
const MOMENT = /^\d{4}-\d{2}-\d{2}(?:$|[T ]\d{2}:\d{2})/;

/** Whether a value can name its place. */
const isName = (value: unknown): value is string =>
  typeof value === "string" && !isEmptyValue(value) && !MOMENT.test(value);

/** The field the layer's labels show on the map. Cells label themselves with
 * their number, and clusters and heatmaps draw no labels. */
function labelField(layer: SaidLayer): string | null {
  const type = layer.viz?.type;
  if (cells(layer) || type === "cluster" || type === "heatmap") return null;
  return layer.style.label?.attribute || null;
}

/**
 * The card a click opens: the layer, the place's own title and the other
 * fields. The title is what stands on the map as the place's label, else the
 * first text among the card's fields that is no id, code or time difference; a place with
 * neither goes by its layer's name. Null where the layer's pop-up shows no
 * field: no card opens.
 */
export function popupCard(layer: SaidLayer, props: Fields, tiled: boolean): PopupCard | null {
  const entries = shown(layer, props, layer.popup, tiled);
  if (entries.length === 0) return null;
  const labelled = labelField(layer);
  const titled = cells(layer)
    ? undefined
    : labelled !== null && isName(props[labelled])
      ? labelled
      : entries.find(([field, value]) => isName(value) && !namesSomething(field) && !holdsIntervals(layer, field))?.[0];
  const rows = written(layer, entries.filter(([field]) => field !== titled));
  return titled === undefined
    ? { layer: null, title: layer.name, rows }
    : { layer: layer.name, title: String(inWords(layer, titled, props[titled])).trim(), rows };
}

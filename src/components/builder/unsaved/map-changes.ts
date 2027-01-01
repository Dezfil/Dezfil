import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { BASEMAP_LAYER_GROUPS, BASEMAP_LAYER_GROUP_LABELS, type BasemapLayers } from "@/lib/basemap-layers";
import { isUntitled } from "@/lib/map-name";
import { legendLabelsOf } from "@/lib/style/legend-keys";
import type { MapTimeline } from "@/lib/timeline";
import { WIDGET_KINDS, type MapWidget } from "@/lib/widgets";
import type { DroppedChange } from "../../document-states/StaleDocumentCard";
import { inOneBreath } from "../../document-states/named";
import type { RailTab } from "../builder-shell-state";
import type { UnsavedDrawing } from "../draw/draft";
import type { LegendLiveText } from "../LegendTab";
import type { TypedWidget } from "../widget-editor/draft";
import { same, styleChanges, vizChanges, type FieldChange } from "./layer-fields";

/**
 * What on this page is not on the server, thing by thing, in words: what the
 * card names after a refused save, what the question before a reload lists,
 * and what the marks in the panel go by. One reading for all three, so they
 * cannot disagree: the map the page holds, with what is typed in it, against
 * the last one the server answered with.
 */
export interface MapChange extends DroppedChange {
  /** What it is called in the middle of a sentence. */
  called: string;
  /** The panel's tab it is found in. */
  tab: RailTab | null;
  layerId?: string;
}

export interface HeldMap {
  /** The map as the server last answered with it. */
  saved: MapWithLayers | null;
  /** The map as this page shows it, its unsaved changes in it. */
  held: MapWithLayers | null;
  /** Legend text being typed. */
  typed: Readonly<Record<string, LegendLiveText>>;
  /** The widgets something is typed for, complete or not. */
  open: readonly TypedWidget[] | null;
}

/** A layer as its page shows it, the legend text being typed included. */
export function withTypedLegend(layer: Layer, typed: LegendLiveText | undefined): Layer {
  if (!typed) return layer;
  const told = Object.fromEntries(Object.entries(typed).filter(([, text]) => text !== undefined));
  return { ...layer, ...told };
}

const attrsOf = (attrs: Layer["legendAttrs"]) => (attrs && Object.keys(attrs).length ? attrs : null);

/** What a layer stores besides its look, and where a change of it is found.
 * Null: nobody changes it on this page. Complete, as the look's tables are. */
const LAYER: Record<Exclude<keyof Layer, "style" | "viz">, ((before: Layer, after: Layer) => boolean) | null> = {
  id: null, mapId: null, ordinal: null, createdAt: null, updatedAt: null,
  name: (a, b) => a.name !== b.name,
  sql: (a, b) => a.sql !== b.sql,
  visible: (a, b) => a.visible !== b.visible,
  tooltip: (a, b) => !same(a.tooltip, b.tooltip),
  popup: (a, b) => !same(a.popup, b.popup),
  publishedFields: (a, b) => !same(a.publishedFields, b.publishedFields),
  inLegend: (a, b) => a.inLegend !== b.inLegend,
  filters: (a, b) => !same(a.filters, b.filters),
  legendTitle: (a, b) => (a.legendTitle || null) !== (b.legendTitle || null),
  // The labels in two forms: told once, by the one that names their lines.
  legendLabels: (a, b) => !same(legendLabelsOf(a), legendLabelsOf(b)),
  legendLabelsByKey: null,
  legendAttrs: (a, b) => !same(attrsOf(a.legendAttrs), attrsOf(b.legendAttrs)),
};
const LAYER_KEYS = Object.keys(LAYER) as (keyof typeof LAYER)[];

/** Every setting of a layer that differs, by the path it is stored under. */
export function layerFieldChanges(before: Layer, after: Layer): FieldChange[] {
  return [
    ...LAYER_KEYS.filter((key) => LAYER[key]?.(before, after)).map((key) => ({ path: key, words: "" })),
    ...vizChanges(before.viz, after.viz),
    ...styleChanges(before.style, after.style),
  ];
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const firstLine = (sql: string) => {
  const line = sql.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};
const texts = (values: readonly (string | null | undefined)[]) => values.filter((v): v is string => typeof v === "string" && v !== "");

function layerChanges(before: Layer, after: Layer): MapChange[] {
  const fields = layerFieldChanges(before, after);
  if (fields.length === 0) return [];
  const has = new Set(fields.map((f) => f.path));
  const of = { called: after.name, layerId: after.id };
  const look = [...new Set(fields.filter((f) => f.words).map((f) => f.words))];
  const facts = [
    ...(has.has("name") ? [`Renamed to “${after.name}”.`] : []),
    ...(has.has("visible") ? [after.visible ? "Shown on the map." : "Hidden on the map."] : []),
    ...(has.has("filters") ? ["Filters changed."] : []),
    ...(has.has("tooltip") ? ["Tooltip changed."] : []),
    ...(has.has("popup") ? ["Pop-up changed."] : []),
    ...(has.has("publishedFields") ? ["Published fields changed."] : []),
  ];
  const labels = [...texts(Object.values(legendLabelsOf(after) ?? {})), ...texts(Object.values(after.legendAttrs ?? {}))];
  const relabelled = has.has("legendLabels") || has.has("legendAttrs");
  return [
    ...(has.has("sql") ? [{ ...of, id: `${after.id}:sql`, tab: "layers" as const, name: `${after.name}: SQL`, facts: [firstLine(after.sql)], copy: after.sql, copyLabel: "Copy SQL" }] : []),
    ...(has.has("legendTitle") ? [{ ...of, id: `${after.id}:title`, tab: "legend" as const, name: `${after.name}: legend title`,
      facts: [after.legendTitle || "Automatic again."], ...(after.legendTitle ? { copy: after.legendTitle, copyLabel: "Copy title" } : {}) }] : []),
    ...(relabelled ? [{ ...of, id: `${after.id}:labels`, tab: "legend" as const, name: `${after.name}: legend labels`,
      facts: [labels.join(", ") || "Automatic again."], ...(labels.length ? { copy: labels.join("\n") } : {}) }] : []),
    ...(has.has("inLegend") ? [{ ...of, id: `${after.id}:legend`, tab: "legend" as const, name: `${after.name}: legend`, facts: [after.inLegend ? "Added to the legend." : "Taken off the legend."] }] : []),
    ...(look.length ? [{ ...of, id: `${after.id}:style`, tab: "layers" as const, name: `${after.name}: style`, facts: [`${capital(look.join(", "))}.`] }] : []),
    ...(facts.length ? [{ ...of, id: after.id, tab: "layers" as const, name: after.name, facts, ...(has.has("name") ? { copy: after.name, copyLabel: "Copy name" } : {}) }] : []),
  ];
}

const widgetName = (widget: MapWidget) => {
  const title = widget.title.trim();
  if (widget.type === "note") return title && title !== "Note" ? `Note ${title}` : "Note";
  return title ? `Widget ${title}` : "New widget";
};
const midSentence = (name: string) => (name === "Note" ? "a note" : name === "New widget" ? "a new widget" : `the ${name.charAt(0).toLowerCase()}${name.slice(1)}`);

function widgetChanges(before: readonly MapWidget[], after: readonly TypedWidget[], gone: readonly TypedWidget[]): MapChange[] {
  const was = new Map(before.map((w) => [w.id, w])), is = new Map(after.map((w) => [w.id, w]));
  // The words somebody wrote; a unit and a caption count as much as a note.
  const written = (widget: MapWidget, fields: readonly ("title" | "unit" | "note")[] = ["unit", "note"]) =>
    fields.flatMap((key) => (widget[key]?.trim() && widget[key] !== was.get(widget.id)?.[key] ? [widget[key]] : []));
  const row = (widget: MapWidget, fact: string, kind?: MapWidget, words = written(kind ?? widget)): MapChange => {
    const name = widgetName(widget);
    return { id: `widget:${widget.id}${kind ? `:${kind.type}` : ""}`, tab: "widgets", name, called: midSentence(name), facts: [fact], ...(words.length ? { copy: words.join("\n") } : {}) };
  };
  // What waits for the kinds that the editor does not show, each told with its
  // kind. What the server has of it is not lost.
  const waiting = (widget: MapWidget, others: readonly MapWidget[] = []) => others.filter((kind) => {
    const old = was.get(widget.id);
    return !old || !same({ ...old, title: kind.title, visible: kind.visible }, kind);
  }).map((kind) => typedFor(widget, kind));
  const typedFor = (widget: MapWidget, kind: MapWidget, words = written(kind)) =>
    row(widget, words.length ? `Typed for ${WIDGET_KINDS[kind.type]}: ${words.map((text) => `“${firstLine(text)}”`).join(", ")}.` : `Settings chosen for ${WIDGET_KINDS[kind.type]}.`, kind, words);
  // A widget that is deleted here stands on the map again after a reload, as
  // the server has it: what was typed for it is told beside, the title too.
  const typedBefore = (widget: MapWidget) => gone.filter(({ id }) => id === widget.id).flatMap(({ others, ...typed }) => {
    const own = { ...typed, deleted: undefined, visible: widget.visible };
    return [...(same(widget, own) ? [] : [typedFor(widget, own, written(own, ["title", "unit", "note"]))]), ...waiting(widget, others)];
  });
  const kept = (list: readonly MapWidget[], other: ReadonlyMap<string, MapWidget>) => list.filter((w) => other.has(w.id)).map((w) => w.id);
  return [
    ...after.flatMap(({ others, ...w }) => {
      const old = was.get(w.id), rest = waiting(w, others);
      if (!old) return [row(w, "Added."), ...rest];
      if (same(old, w)) return rest;
      return [row(w, same({ ...old, visible: w.visible }, w) ? (w.visible ? "Shown." : "Hidden.") : "Changed."), ...rest];
    }),
    ...before.filter((w) => !is.has(w.id)).flatMap((w) => [row(w, "Removed.", undefined, []), ...typedBefore(w)]),
    ...(same(kept(before, is), kept(after, was)) ? [] : [{ id: "widgets", tab: "widgets" as const, name: "Widgets", called: "the widgets", facts: ["In a new order."] }]),
  ];
}

const CORNERS: Record<string, string> = { "top-left": "top left", "top-right": "top right", "bottom-left": "bottom left", "bottom-right": "bottom right" };

const cornerOf = (map: MapWithLayers) => map.legendCorner ?? "bottom-left";

function timelineFacts(was: MapTimeline | null, is: MapTimeline | null): string[] {
  if (same(was, is)) return [];
  if (!was || !is) return [is ? "Added." : "Removed."];
  return was.layerId === is.layerId && was.field === is.field ? [`Speed ${was.speed} to ${is.speed}.`] : ["Changed."];
}

function basemapFacts(before: MapWithLayers, after: MapWithLayers): string[] {
  if (before.basemap === after.basemap && same(before.customBasemap, after.customBasemap)) return [];
  return [after.customBasemap ? `Changed to ${after.customBasemap.name}.` : "Changed."];
}
const hides = (map: MapWithLayers, group: keyof BasemapLayers) => map.basemapLayers?.[group] === false;
const groupFacts = (before: MapWithLayers, after: MapWithLayers) => BASEMAP_LAYER_GROUPS.filter((group) => hides(before, group) !== hides(after, group))
  .map((group) => `${BASEMAP_LAYER_GROUP_LABELS[group]} ${hides(after, group) ? "off" : "on"}.`);

type MapOnly = Exclude<keyof MapWithLayers, "layers" | "widgets">;
/** What the map itself stores. Null: not a change (the place and zoom, who
 * reads it where), or told with the field named beside it. */
const MAP: Record<MapOnly, ((before: MapWithLayers, after: MapWithLayers) => Omit<MapChange, "id"> | null) | null> = {
  id: null, viewport: null, publishToken: null, publishedAt: null, published: null, createdAt: null, updatedAt: null,
  customBasemap: null,
  name: (a, b) => (a.name === b.name ? null
    : { tab: null, name: "Map name", called: "the name", facts: [`Renamed to “${b.name}”.`], copy: b.name, copyLabel: "Copy name" }),
  basemap: (a, b) => told({ tab: "basemap", name: "Basemap", called: "the basemap", facts: basemapFacts(a, b) }),
  basemapLayers: (a, b) => told({ tab: "basemap", name: "Basemap: map layers", called: "the basemap", facts: groupFacts(a, b) }),
  legendCorner: (a, b) => told({ tab: "legend", name: "Legend", called: "the legend", facts: cornerOf(a) === cornerOf(b) ? [] : [`Moved to the ${CORNERS[cornerOf(b)]}.`] }),
  legendOrder: (a, b) => told({ tab: "legend", name: "Legend order", called: "the legend", facts: same(a.legendOrder, b.legendOrder) ? [] : [b.legendOrder ? "In a new order." : "Automatic again."] }),
  timeline: (a, b) => told({ tab: "layers", name: "Timeline", called: "the timeline", facts: timelineFacts(a.timeline, b.timeline) }),
  widgetsPublished: (a, b) => told({ tab: "widgets", name: "Widgets on the published map", called: "the widgets",
    facts: a.widgetsPublished === b.widgetsPublished ? [] : [b.widgetsPublished ? "Shown." : "Hidden."] }),
  note: (a, b) => told({ tab: null, name: "Map note", called: "the note", facts: same(a.note, b.note) ? [] : [b.note ? "Changed." : "Removed."], ...(b.note ? { copy: b.note.body } : {}) }),
};
function told(change: Omit<MapChange, "id">): Omit<MapChange, "id"> | null {
  return change.facts.length ? change : null;
}

export function mapChanges({ saved, held, typed, open }: HeldMap): MapChange[] {
  if (!saved || !held) return [];
  const before = new Map(saved.layers.map((l) => [l.id, l]));
  const layers = held.layers.map((layer) => withTypedLegend(layer, typed[layer.id]));
  const own = (layer: Layer, fact: string): MapChange => ({ id: `${layer.id}:layer`, tab: "layers", layerId: layer.id, name: layer.name, called: layer.name, facts: [fact] });
  const written = (open ?? []).filter(({ deleted }) => !deleted), gone = (open ?? []).filter(({ deleted }) => deleted);
  const widgets = [...held.widgets.map((w) => written.find((one) => one.id === w.id) ?? w), ...written.filter((one) => !held.widgets.some((w) => w.id === one.id))];
  const order = (map: MapWithLayers, other: MapWithLayers) => map.layers.filter((l) => other.layers.some((o) => o.id === l.id)).map((l) => l.id);
  return [
    ...layers.flatMap((layer) => { const was = before.get(layer.id); return was ? layerChanges(was, layer) : [own(layer, "Added.")]; }),
    ...saved.layers.filter((l) => !held.layers.some((h) => h.id === l.id)).map((l) => own(l, "Removed.")),
    ...(same(order(saved, held), order(held, saved)) ? [] : [{ id: "order", tab: "layers" as const, name: "Layer order", called: "the layer order", facts: ["Changed."] }]),
    ...widgetChanges(saved.widgets, widgets, gone),
    ...(Object.keys(MAP) as MapOnly[]).flatMap((key) => { const change = MAP[key]?.(saved, held); return change ? [{ id: key, ...change }] : []; }),
  ];
}

const DRAWING = "drawing";
const TOOL_SHAPES: Record<NonNullable<UnsavedDrawing["unfinished"]>, string> = {
  line: "line", polygon: "polygon", rectangle: "rectangle", circle: "circle", freehand: "freehand shape",
};
/** What was drawn on this page and is not stored. */
export function drawingChanges({ shapes, unfinished }: UnsavedDrawing): MapChange[] {
  const facts = [...(shapes ? [`${shapes} ${shapes === 1 ? "shape" : "shapes"}.`] : []), ...(unfinished ? [`An unfinished ${TOOL_SHAPES[unfinished]}.`] : [])];
  return facts.length ? [{ id: DRAWING, tab: null, name: "Drawing", called: "the drawing", facts }] : [];
}

const TYPED_NAME = "typed-name";
/** The name being typed in the Publish panel, which asks for one where a
 * draft has none. */
export function typedNameChange(typed: string | null, map: MapWithLayers | null): MapChange[] {
  const name = typed?.trim();
  return name && map && !map.published && isUntitled(map.name) && !isUntitled(name)
    ? [{ id: TYPED_NAME, tab: null, name: "Map name", called: "the name", facts: [`Typed in Publish: “${name}”.`], copy: name, copyLabel: "Copy name" }] : [];
}

const only = (change: MapChange, label: string) => change.copyLabel === label && change.facts.length === 1;
/** What one change made, with its verb, where it has a plainer name than
 * "your changes to". */
function made(change: MapChange): string | null {
  if (change.id === "name") return "The new name is";
  if (change.id === "order") return "The new layer order is";
  if (change.id === "basemap") return "The new basemap is";
  if (!change.layerId) return null;
  const what = change.id.slice(change.layerId.length);
  if (what === ":sql") return "Your SQL is";
  if (what === ":title" && change.copy) return "The new legend title is";
  if (what === ":labels" && change.copy) return "The new legend labels are";
  return what === "" && only(change, "Copy name") ? "The new layer name is" : null;
}

/** What a refused save left on this page, for the card that offers to send it
 * again. */
export function stillHere(changes: readonly MapChange[]): string {
  const words = changes.length === 0 ? "Your last change is"
    : (changes.length === 1 && made(changes[0])) || `Your changes to ${inOneBreath([...new Set(changes.map((c) => c.called))])} are`;
  return `${words} still here, but only on this page.`;
}

const shapesWait = (shapes: number) => (shapes === 1 ? "The shape you drew is" : `The ${shapes} shapes you drew are`);
/** What a map that somebody else saved first leaves behind, in the card's
 * sentence: the changes, and the drawn shapes that a reload saves. */
export function refusedWords(changes: readonly MapChange[], shapes = 0): string {
  if (shapes && changes.length === 0) return `${shapesWait(shapes)} not saved yet, and will be when you reload.`;
  if (shapes) return `${refusedWords(changes)} ${shapesWait(shapes)} saved when you reload.`;
  if (changes.length === 0) return "Your last change is not saved.";
  if (changes.every((c) => c.id === "name" || c.id === TYPED_NAME)) return "Your new name for it is not saved.";
  if (changes.every((c) => c.id === DRAWING)) return "Your drawing is not saved. It is still here.";
  return `Your changes to ${inOneBreath([...new Set(changes.map((c) => c.called))])} are not saved. They are still here, marked unsaved.`;
}

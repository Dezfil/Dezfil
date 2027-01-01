import type {
  MapWidget,
  WidgetAgg,
  WidgetFormat,
  WidgetType,
} from "@/lib/widgets";
import { WIDGET_TITLE_MAX } from "@/lib/widgets";
import { tooLong } from "../../name-limit";
import { countedWords, columnWords } from "@/lib/style/field-name";

/** The open editor's working copy — a widget being added or edited.
 *
 * `type` is nullable: adding opens the editor with the four type cards
 * and nothing chosen yet, so the selector is the same control in every
 * state instead of vanishing once it has been used. */
export interface Draft {
  /** Editing an existing widget (its id) or adding (null). */
  id: string | null;
  /** Null while an add has not chosen a type yet. */
  type: WidgetType | null;
  layerId: string | null;
  field: string | null;
  agg: WidgetAgg;
  aggField: string | null;
  unit: string | null;
  note: string | null;
  format: WidgetFormat | null;
  title: string;
  /** Whether the user has touched the title (stop auto-suggesting). */
  titled: boolean;
  /** What was chosen and typed for the other kinds looked at since, and for
   * the one the widget was saved in, to be there again on the way back. */
  others?: Partial<Record<WidgetType, KindSettings>>;
}

/** What each kind has for itself; the title is the widget's in any kind. */
const SETTINGS = ["layerId", "field", "agg", "aggField", "unit", "note", "format"] as const;
type KindSettings = Pick<Draft, (typeof SETTINGS)[number]>;
const settingsOf = (d: Draft) => Object.fromEntries(SETTINGS.map((key) => [key, d[key] ?? null])) as unknown as KindSettings;
const besides = (others: Draft["others"], type: WidgetType): Draft["others"] =>
  Object.fromEntries(Object.entries(others ?? {}).filter(([each]) => each !== type));

/** The selector's four cards, in the order they are offered. */
export const WIDGET_TYPES: readonly WidgetType[] = [
  "formula",
  "category",
  "histogram",
  "note",
];

/** The title a new widget gets. It is saved with the widget and is then a
 * title like any other. */
export function suggestTitle(d: Draft): string {
  if (d.type === null) return "";
  if (d.type === "note") return "Note";
  if (d.type === "formula" && d.agg === "count") return "Row count";
  if (!d.field) return "";
  if (d.type === "formula") return fitted(countedWords({ fn: d.agg, attribute: d.field }));
  return fitted(d.type === "category" ? `By ${columnWords(d.field, true)}` : columnWords(d.field));
}

/** A widget with a longer title cannot be saved, and nobody typed this one. */
const fitted = (title: string) =>
  title.length > WIDGET_TITLE_MAX ? `${title.slice(0, WIDGET_TITLE_MAX - 1).trimEnd()}…` : title;

/** A fresh add: no type, nothing chosen. */
export function emptyDraft(): Draft {
  return {
    id: null,
    type: null,
    layerId: null,
    field: null,
    agg: "count",
    aggField: null,
    unit: null,
    note: null,
    format: null,
    title: "",
    titled: false,
  };
}

/** An existing widget, opened for editing. */
export function draftOf(w: MapWidget): Draft {
  return { ...w, id: w.id, titled: true };
}

/**
 * The draft after a patch — the type-switch reset rules in one place.
 *
 * A kind that was looked at before in this draft has its settings back, and
 * the one that is left keeps its own for the same. For a kind that is new to
 * the draft the resets are what they have always been: a type change clears the
 * type-specific settings, and the note survives a data-to-data switch,
 * clearing only when the Note boundary is crossed. What adds is the case
 * the old UI could not reach — arriving at a data type from Note (or from
 * no type at all) has to seat a layer, because Note cleared it and a
 * one-layer map never renders the Layer control to seat it by hand.
 */
export function nextDraft(
  d: Draft,
  patch: Partial<Draft>,
  fallbackLayerId: string | null,
): Draft {
  const next = { ...d, ...patch };
  if (patch.type !== undefined && patch.type !== d.type) {
    next.field = null;
    next.agg = "count";
    next.aggField = null;
    next.unit = null;
    next.format = null;
    if (d.type === "note" || patch.type === "note") next.note = null;
    next.layerId =
      patch.type === "note" || patch.type === null
        ? null
        : (next.layerId ?? fallbackLayerId);
    const before = patch.type && d.others?.[patch.type];
    if (before) Object.assign(next, before, { layerId: patch.type === "note" ? null : (before.layerId ?? next.layerId) });
    if (d.type) next.others = { ...(patch.type ? besides(d.others, patch.type) : d.others), [d.type]: settingsOf(d) };
  }
  if (patch.layerId && patch.layerId !== d.layerId) {
    next.field = null;
    next.aggField = null;
  }
  if (!next.titled) next.title = suggestTitle(next);
  return next;
}

/** What a widget reads. */
const SOURCE = ["type", "layerId", "field", "agg", "aggField"] as const;
/** How it says it. Another kind has none of the last three. */
const WORDS = ["title", "unit", "note", "format"] as const;

/**
 * An open editor on a widget that was saved anew under it, by an undo, the
 * assistant or another page: what was changed here stays, and the rest is what
 * the widget has now, so Save writes no old setting over a newer one.
 *
 * That goes setting by setting on one layer and in one kind. Another layer has
 * other columns and another kind other uses for them, so once either side has
 * changed those, what the widget reads is one side's as a whole. While another
 * kind is looked at, the settings that wait for the way back to the widget's
 * own kind follow it in the same way.
 */
export function draftOn(d: Draft, was: MapWidget, now: MapWidget): Draft {
  const next = takenOver(d, was, now), own = d.type === was.type ? undefined : d.others?.[was.type];
  if (!own) return next;
  const back = takenOver({ ...d, ...own, type: was.type }, was, now), kind = back.type ?? was.type;
  const others = besides(d.others, was.type);
  return { ...next, others: kind === next.type || chosenIn(kind, others?.[kind]) ? others : { ...others, [kind]: settingsOf(back) } };
}

function takenOver(d: Draft, was: MapWidget, now: MapWidget): Draft {
  const mine = (key: (typeof SOURCE)[number] | (typeof WORDS)[number]) => (d[key] ?? null) !== (was[key] ?? null);
  const anotherKind = now.type !== was.type;
  const elsewhere = anotherKind || now.layerId !== was.layerId || mine("type") || mine("layerId");
  const source = elsewhere && (SOURCE.some(mine) || (anotherKind && WORDS.some((key) => key !== "title" && mine(key))));
  const taken = [
    ...SOURCE.filter((key) => !(elsewhere ? source : mine(key))),
    ...WORDS.filter((key) => !mine(key) && (key === "title" || !(source && (anotherKind || mine("type"))))),
  ];
  const next: Draft = { ...d, ...Object.fromEntries(taken.map((key) => [key, now[key] ?? null])) };
  if (elsewhere) return next;
  // A count of the rows reads no column: whoever chose a column, or a number
  // of one, here still has both where the other side went over to counting.
  const column = next.type === "category" ? "aggField" : "field";
  if (next.agg === "count" && mine(column) && d[column] !== null) next.agg = d.agg;
  if (next.agg !== "count") next[column] ??= d[column];
  return next;
}

/** Whether a save of the draft would undo something that was changed in its
 * widget since: a setting has another value there by now than it `was`, and
 * the draft has neither that nor what was taken over from it. */
export function writesOver(d: Draft, was: MapWidget, now: MapWidget): boolean {
  const [before, there, here] = [draftOf(was), draftOf(now), d].map((each) => materialize(each, was.id, true));
  const differ = (a: MapWidget, b: MapWidget) => (key: (typeof SOURCE)[number] | (typeof WORDS)[number]) => (a[key] ?? null) !== (b[key] ?? null);
  return [...SOURCE, ...WORDS].filter(differ(before, there)).some(differ(there, here));
}

/** Whether anything was chosen or typed for a kind that is not the chosen one:
 * a look alone leaves it as it starts, on whichever layer. */
function chosenIn(type: WidgetType, settings: KindSettings | undefined): boolean {
  const as = (from: Partial<Draft>) => JSON.stringify(materialize({ ...emptyDraft(), ...from, type, layerId: null }, "", true));
  return settings !== undefined && as(settings) !== as({});
}

/** A widget as it is typed: as its editor shows it, and as each other kind
 * that something was chosen or typed for in the same editor. */
export interface TypedWidget extends MapWidget {
  others?: readonly MapWidget[];
  /** The widget was deleted here, and that is not stored. */
  deleted?: boolean;
}
export function typedWidget(d: Draft, id: string, visible: boolean): TypedWidget {
  const others = WIDGET_TYPES.filter((type) => type !== d.type && chosenIn(type, d.others?.[type]))
    .map((type) => materialize({ ...d, ...d.others![type], type }, id, visible));
  return { ...materialize(d, id, visible), ...(others.length ? { others } : {}) };
}

/** Whether the editor holds something its widget does not: an add from its
 * first choice on, an edit once a setting differs or something is typed for
 * another kind. An editor whose widget is gone is not on the page, and nothing
 * in it is anybody's to lose. */
export function draftTouched(d: Draft, widgets: readonly MapWidget[]): boolean {
  if (d.id === null) return d.type !== null || d.title.trim() !== "";
  const widget = widgets.find((w) => w.id === d.id);
  if (widget && WIDGET_TYPES.some((type) => chosenIn(type, d.others?.[type]))) return true;
  return widget !== undefined && JSON.stringify(materialize(d, widget.id, widget.visible)) !== JSON.stringify(materialize(draftOf(widget), widget.id, widget.visible));
}

/** Whether the draft can be saved. An untyped draft never can — which is
 *  also what keeps it out of the rail's live preview. */
export function draftValid(d: Draft): boolean {
  if (d.type === null) return false;
  if (d.title.trim().length === 0 || tooLong(d.title, WIDGET_TITLE_MAX)) {
    return false;
  }
  if (d.type === "note") {
    return d.note !== null && d.note.trim().length > 0;
  }
  if (d.layerId === null) return false;
  if (d.type === "formula") {
    if (d.agg !== "count" && d.field === null) return false;
  } else if (d.field === null) {
    return false;
  }
  if (d.type === "category" && d.agg !== "count" && d.aggField === null) {
    return false;
  }
  return true;
}

/** A valid draft as the widget it would save to (the preview shape). */
export function materialize(d: Draft, id: string, visible: boolean): MapWidget {
  const type = d.type ?? "formula";
  const isNote = type === "note";
  const isFormula = type === "formula";
  return {
    id,
    type,
    layerId: isNote ? null : d.layerId,
    title: d.title.trim(),
    field: isNote || (isFormula && d.agg === "count") ? null : d.field,
    agg: isFormula || type === "category" ? d.agg : "count",
    aggField: type === "category" && d.agg !== "count" ? d.aggField : null,
    unit: isFormula && d.unit?.trim() ? d.unit.trim() : null,
    note: isNote || isFormula ? (d.note?.trim() ? d.note : null) : null,
    format: isFormula ? d.format : null,
    visible,
  };
}

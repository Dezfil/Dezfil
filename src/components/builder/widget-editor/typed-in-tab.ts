import { WIDGET_AGGS, WIDGET_FORMATS, WIDGET_TYPES, type MapWidget } from "@/lib/widgets";
import { forgetTyped, keepTyped, thatFit, typedBefore, type TypedPlace } from "../../auth/typed-text";
import { draftOn, writesOver, type Draft } from "./draft";

/**
 * What is typed for a map's widgets, as the tab keeps it for a page that is
 * loaded anew (typed-text.ts): each text with its widget as the server had it
 * then, so that what was changed there since is still told apart from what was
 * changed here. Where a save would undo such a change its editor says so, since
 * the page takes that save from here on. No editor is open after that, and the
 * map shows none of it: the texts wait in the Widgets tab, marked as not saved.
 */
export interface TypedInTab {
  draft: Draft;
  /** Its widget as the server had it; null for a new one. */
  under: MapWidget | null;
  /** The widget was deleted here, and its text waits for an Undo. */
  deleted?: boolean;
  /** The widget as it was when the text was begun, where a save would undo
   * what was changed in it since, before a page took the text up. */
  began?: MapWidget;
  /** Its save was on its way, and nothing typed since. */
  sent?: boolean;
}

const placeOf = (mapId: string): TypedPlace => [mapId, "widgets"];

const isText = (value: unknown): value is string => typeof value === "string";
const maybeText = (value: unknown) => value === undefined || value === null || isText(value);
const among = (known: readonly string[], value: unknown) => isText(value) && known.includes(value);
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
/** The settings each kind of widget has, in an editor and in a widget. */
const hasSettings = (value: unknown): value is Record<string, unknown> => isObject(value)
  && [value.layerId, value.field, value.aggField, value.unit, value.note].every(maybeText)
  && among(WIDGET_AGGS, value.agg) && (value.format === null || among(WIDGET_FORMATS, value.format));
const isDraft = (value: unknown): value is Draft => hasSettings(value)
  && isText(value.title) && typeof value.titled === "boolean" && (value.type === null || among(WIDGET_TYPES, value.type))
  && (value.others === undefined || (isObject(value.others) && Object.entries(value.others).every(([type, each]) => among(WIDGET_TYPES, type) && hasSettings(each))));
const isWidget = (value: unknown): value is MapWidget => hasSettings(value)
  && isText(value.id) && isText(value.title) && among(WIDGET_TYPES, value.type) && typeof value.visible === "boolean";
const isEntry = (value: unknown): value is [string, TypedInTab] => Array.isArray(value) && isText(value[0]) && isObject(value[1])
  && isDraft(value[1].draft) && (value[1].under === null || isWidget(value[1].under)) && (value[1].began === undefined || isWidget(value[1].began));

/** The texts typed on a map before this page was loaded, where `stored` are
 * the widgets that the server has by now. A new widget that was on its way
 * and is among them has arrived: whatever it says by now is newer. */
export function widgetsBefore(mapId: string, stored: readonly MapWidget[]): [string, Omit<TypedInTab, "sent">][] {
  const was = typedBefore(placeOf(mapId));
  return (Array.isArray(was) ? was.filter(isEntry) : [])
    .filter(([key, { under, sent }]) => !(sent && under === null && stored.some(({ id }) => id === key)))
    .map(([key, { draft, under, deleted, began = under }]) => {
      const now = stored.find(({ id }) => id === key);
      const over = now && under && began && writesOver(draftOn(draft, under, now), began, now);
      return [key, { draft, under, ...(deleted ? { deleted: true } : {}), ...(over ? { began } : {}) }];
    });
}

/** The texts as they stand. `over`: one of them was saved or given up. */
export function keepWidgets(mapId: string, texts: readonly [string, TypedInTab][], over: boolean): void {
  if (texts.length) keepTyped(placeOf(mapId), () => thatFit(texts), over); else forgetTyped(placeOf(mapId));
}

/** All that is typed for a map's widgets is given up. */
export const giveUpWidgets = (mapId: string): void => forgetTyped(placeOf(mapId));

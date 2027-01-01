"use client";

import { useMemo, useState } from "react";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { randomId } from "@/lib/random-id";
import type { MapWidget } from "@/lib/widgets";
import { useUnsavedNote } from "../../unsaved-note";
import { useUnsavedNavigation } from "../../use-unsaved-navigation";
import { same } from "../unsaved/layer-fields";
import type { useBuilderMutations } from "../use-builder-mutations";
import { draftOf, draftOn, draftTouched, draftValid, emptyDraft, materialize, nextDraft, typedWidget, type Draft, type TypedWidget } from "./draft";

/**
 * What is typed in the editors of a map's widgets.
 *
 * One editor is open at a time. What was typed in it stays with its widget
 * when another one is opened, or another tab of the panel, until it is saved
 * or somebody discards it, and leaving the page asks. A widget that is not on
 * the map keeps its text too: a new one, and one that an Undo or another
 * person took away since, which is then a new one to be added. A save sends
 * the kind that is shown. What waits for the others goes once that is stored,
 * and is here again where it was refused.
 */

/** The id an unsaved add previews under; replaced by a real one on save. */
const PREVIEW_ID = "widget-draft-preview";

/** As it was typed, and the widget it was typed on: null for a new one. */
interface Kept {
  draft: Draft;
  under: MapWidget | null;
  /** The widget was deleted here, and its text with it: nothing on the page
   * tells of that, until an Undo brings the widget back. */
  deleted?: boolean;
  /** The widget that was sent, and the map the server had answered with. */
  sent?: { widget: MapWidget; over: Saves["acceptedMap"] };
}
type Saves = Pick<ReturnType<typeof useBuilderMutations>, "acceptedMap" | "stale" | "kept">;
interface State { kept: ReadonlyMap<string, Kept>; open: string | null }
const NOTHING = { widgets: [], layers: [] };

export interface WidgetDraft {
  /** The widget's id while it is on the map, else a name of its own. */
  key: string;
  /** On the widget as it is by now; its id is null where it is not on the map. */
  draft: Draft;
  /** Its widget, while that is on the map. */
  on: MapWidget | null;
  /** Something in it differs from the widget. */
  touched: boolean;
}

export interface WidgetDrafts {
  open: WidgetDraft | null;
  /** Typed, not open, and not on the map. */
  waiting: readonly WidgetDraft[];
  unsaved: (id: string) => boolean;
  /** The widgets as they are typed, complete or not; null where nothing is. */
  typed: readonly TypedWidget[] | null;
  /** The open one as a widget, for the map to show while it is typed. */
  preview: MapWidget | null;
  /** Opens a widget's editor, or a waiting one, with what is typed in it. */
  show: (key: string) => void;
  close: () => void;
  add: () => void;
  patch: (patch: Partial<Draft>) => void;
  /** Drops what is typed for a widget, which was given up. */
  discard: (key: string) => void;
  /** The open one was sent, as this widget. */
  saved: (widget: MapWidget) => void;
  /** A widget goes from the map: what is typed for it goes along, and comes
   * back with it. */
  remove: (key: string) => void;
}

function standing(key: string, { draft, under }: Kept, widgets: readonly MapWidget[], layers: readonly Layer[]): WidgetDraft {
  const on = widgets.find(({ id }) => id === key) ?? null;
  // A layer that went takes its columns along; the words stay.
  const seated = (d: Draft) => (d.layerId === null || layers.some(({ id }) => id === d.layerId) ? d : nextDraft(d, { layerId: layers[0]?.id ?? null }, null));
  if (on) {
    const now = under && under !== on ? draftOn(draft, under, on) : draft;
    return { key, draft: now.layerId === on.layerId ? now : seated(now), on, touched: draftTouched(now, [on]) };
  }
  return { key, draft: { ...seated(draft), id: null }, on, touched: draftTouched(draft, under ? [under] : []) };
}

/** Whether a map has the widget as it was sent, shown or hidden. */
const has = (map: Pick<MapWithLayers, "widgets"> | null, { visible, ...sent }: MapWidget) =>
  map?.widgets.some((widget) => widget.id === sent.id && same({ ...widget, visible }, { ...sent, visible })) ?? false;

/** Whether nothing waits for a save any more: the server has the widget as it
 * was sent, or this page has it no more, since somebody took it back. */
const isSettled = ({ sent }: Kept, accepted: Saves["acceptedMap"], map: Pick<MapWithLayers, "widgets"> | null) =>
  sent !== undefined && ((accepted !== sent.over && has(accepted, sent.widget)) || !has(map, sent.widget));

const without = (kept: State["kept"], key: string) => new Map([...kept].filter(([each]) => each !== key));

export function useWidgetDrafts(map: Pick<MapWithLayers, "widgets" | "layers"> | null, { acceptedMap, stale, kept: refused }: Saves): WidgetDrafts {
  const { widgets, layers }: { widgets: readonly MapWidget[]; layers: readonly Layer[] } = map ?? NOTHING;
  const [state, setState] = useState<State>({ kept: new Map(), open: null });
  const all = useMemo(() => [...state.kept]
    .filter(([, { deleted, sent }]) => !deleted && (!sent || stale || has(refused?.held ?? null, sent.widget)))
    .map(([key, kept]) => standing(key, kept, widgets, layers)), [state.kept, widgets, layers, stale, refused]);
  const open = all.find(({ key }) => key === state.open) ?? null;
  // An editor with nothing of its own goes with its widget.
  if (open && !open.on && !open.touched && state.kept.get(open.key)!.under) setState({ kept: without(state.kept, open.key), open: null });
  const back = [...state.kept].filter(([key, { deleted }]) => deleted && widgets.some(({ id }) => id === key));
  if (back.length > 0) setState({ ...state, kept: new Map([...state.kept, ...back.map(([key, kept]) => [key, { ...kept, deleted: false }] as const)]) });
  const settled = [...state.kept].filter(([, kept]) => isSettled(kept, acceptedMap, map)).map(([key]) => key);
  if (settled.length > 0) {
    const kept = new Map([...state.kept].filter(([key]) => !settled.includes(key)));
    const on = settled.includes(state.open ?? "") && widgets.find(({ id }) => id === state.open);
    setState({ ...state, kept: on ? kept.set(on.id, { draft: draftOf(on), under: on }) : kept });
  }

  const written = JSON.stringify(all.filter(({ touched }) => touched).map(({ key, draft, on }) => typedWidget(draft, on ? key : `${PREVIEW_ID} ${key}`, on?.visible ?? true)));
  const typed = useMemo(() => (written === "[]" ? null : (JSON.parse(written) as TypedWidget[])), [written]);
  useUnsavedNote(typed !== null);
  useUnsavedNavigation(typed !== null);

  // One that an Undo took away has no card, whatever was typed for it.
  const shown = open && draftValid(open.draft) && (open.on || !state.kept.get(open.key)!.under)
    ? JSON.stringify(materialize(open.draft, open.on?.id ?? PREVIEW_ID, open.on?.visible ?? true)) : "";
  const preview = useMemo(() => (shown ? (JSON.parse(shown) as MapWidget) : null), [shown]);

  return useMemo(() => {
    /** What is left as the open one closes: typed text, and nothing else. */
    const closed = (kept: State["kept"]) => (open && !open.touched ? without(kept, open.key) : kept);
    const opened = (kept: State["kept"], key: string, widget: MapWidget | null): State =>
      ({ kept: kept.has(key) ? kept : new Map(kept).set(key, { draft: widget ? draftOf(widget) : emptyDraft(), under: widget }), open: key });
    return {
      open,
      waiting: all.filter(({ key, on, touched }) => !on && touched && key !== open?.key),
      unsaved: (id) => all.some(({ key, on, touched }) => on && touched && key === id),
      typed,
      preview,
      show: (key) => {
        const widget = widgets.find(({ id }) => id === key) ?? null;
        const waits = all.some((each) => each.key === key);
        if (key !== open?.key && (widget || waits)) setState(({ kept }) => opened(waits ? closed(kept) : without(closed(kept), key), key, widget));
      },
      close: () => setState(({ kept }) => ({ kept: closed(kept), open: null })),
      add: () => setState(({ kept }) => opened(closed(kept), `new ${randomId()}`, null)),
      patch: (patch) => setState((now) => {
        const was = now.open === null ? undefined : now.kept.get(now.open);
        if (!was) return now;
        const { draft, on } = standing(now.open!, was, widgets, layers);
        const next = nextDraft(draft, patch, layers[0]?.id ?? null);
        return { ...now, kept: new Map(now.kept).set(now.open!, { draft: { ...next, id: was.draft.id }, under: on ?? was.under }) };
      }),
      saved: (widget) => open && setState((now) => {
        const kept = without(now.kept, open.key), { others } = typedWidget(open.draft, widget.id, widget.visible);
        if (others) kept.set(widget.id, { draft: { ...open.draft, id: widget.id }, under: widget, sent: { widget, over: acceptedMap } });
        return { kept, open: now.open === open.key ? null : now.open };
      }),
      discard: (key) => setState((now) => ({ kept: without(now.kept, key), open: now.open === key ? null : now.open })),
      remove: (key) => setState((now) => {
        const was = all.some((each) => each.key === key && each.touched) ? now.kept.get(key) : undefined;
        return { kept: was ? new Map(now.kept).set(key, { draft: was.draft, under: was.under, deleted: true }) : without(now.kept, key), open: now.open === key ? null : now.open };
      }),
    };
  }, [all, open, typed, preview, widgets, layers, acceptedMap]);
}

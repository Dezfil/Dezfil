"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { randomId } from "@/lib/random-id";
import type { MapWidget } from "@/lib/widgets";
import { departure } from "../../auth/departure";
import { useUnsavedNote } from "../../unsaved-note";
import { useUnsavedNavigation } from "../../use-unsaved-navigation";
import { same } from "../unsaved/layer-fields";
import type { useBuilderMutations } from "../use-builder-mutations";
import type { SaveAnswer } from "../builder-drafts";
import { draftOf, draftOn, draftTouched, draftValid, emptyDraft, materialize, nextDraft, typedWidget, writesOver, type Draft, type TypedWidget } from "./draft";
import { giveUpWidgets, keepWidgets, widgetsBefore, type TypedInTab } from "./typed-in-tab";

/**
 * What is typed in the editors of a map's widgets.
 *
 * One editor is open at a time. What was typed in it stays with its widget
 * when another one is opened, or another tab of the panel, until it is stored
 * or somebody discards it, and leaving the page asks. A widget that is not on
 * the map keeps its text too: a new one, and one that an Undo or another
 * person took away since, which is then a new one to be added. A save sends
 * the kind that is shown. All that was typed, for the others too, stays until
 * that save is answered, goes once it is stored, and is here again where it
 * was refused. A page that is loaded anew finds it in the tab
 * (typed-in-tab.ts), as typed and not saved.
 */

/** The id an unsaved add previews under; replaced by a real one on save. */
const PREVIEW_ID = "widget-draft-preview";

/** As it was typed, and its widget as the server had it then: null for a new
 * one. */
interface Kept {
  draft: Draft;
  under: MapWidget | null;
  /** The widget was deleted here, and its text with it: nothing on the page
   * tells of that, until an Undo brings the widget back. */
  deleted?: boolean;
  /** See typed-in-tab.ts. */
  began?: MapWidget;
  /** Its save, and what the server said to that. None once more is typed. */
  save?: { id: string; is: "sent" | "stored" | "refused" | "dismissed" };
}
type Saves = Pick<ReturnType<typeof useBuilderMutations>, "acceptedMap" | "stale" | "kept">;
interface State { kept: ReadonlyMap<string, Kept>; open: string | null }
/** The map as the page shows it, the widgets the server has, and whether the
 * page has stopped. */
interface Page { widgets: readonly MapWidget[]; layers: readonly Layer[]; stored: readonly MapWidget[]; stale: boolean }
const NOTHING: readonly never[] = [];

export interface WidgetDraft {
  /** The widget's id while it is on the map, else a name of its own. */
  key: string;
  /** On the widget as it is by now; its id is null where it is not on the map. */
  draft: Draft;
  /** Its widget, while that is on the map. */
  on: MapWidget | null;
  /** Something in it differs from the widget. */
  touched: boolean;
  /** A save of it undoes a change that was made in the widget after this was
   * begun, in a page before this one. */
  outdated: boolean;
}

/** The save of an editor. */
export interface WidgetSave {
  widget: MapWidget;
  /** The same as the server has it: null where it has none. */
  had: MapWidget | null;
  /** Hears what becomes of it. */
  answered: (answer: SaveAnswer) => void;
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
  /** The open one is sent, as this widget. */
  saved: (widget: MapWidget) => WidgetSave;
  /** A widget goes from the map: what is typed for it goes along, and comes
   * back with it. */
  remove: (key: string) => void;
}

const find = (widgets: readonly MapWidget[] | undefined, key: string) => widgets?.find(({ id }) => id === key) ?? null;

function standing(key: string, { draft, under, save, began }: Kept, { widgets, layers, stored, stale }: Page): WidgetDraft {
  const on = find(widgets, key), had = find(stored, key) ?? under;
  const now = under && had && had !== under ? draftOn(draft, under, had) : draft;
  // A layer that went takes its columns along; the words stay.
  const seated = now.layerId === null || now.layerId === on?.layerId || layers.some(({ id }) => id === now.layerId)
    ? now : nextDraft(now, { layerId: layers[0]?.id ?? null }, null);
  // A page that has stopped stores nothing more, whether or not the save that
  // still waits for its turn has heard so.
  const waits = stale || save?.is !== "sent";
  const outdated = !!began && !!on && !!had && writesOver(seated, began, had);
  if (on) return { key, draft: { ...seated, id: key }, on, outdated, touched: waits && draftTouched({ ...seated, id: key }, [on]) };
  return { key, draft: { ...seated, id: null }, on, outdated, touched: waits && draftTouched({ ...now, id: had && key }, had ? [had] : []) };
}

type Standing = WidgetDraft & { kept: Kept };
/** Whether the server has not what is typed. A change that was refused stands
 * on the page as if it were saved, and is not. */
const notStored = ({ key, draft, on, touched, kept }: Standing, stored: readonly MapWidget[]): boolean => {
  if (kept.deleted || kept.save?.is === "sent") return true;
  const had = on && (find(stored, key) ?? kept.under);
  return on ? draftTouched({ ...draft, id: had && key }, had ? [had] : []) : touched;
};

/** What is typed on a map is in the tab as well, and what was typed there
 * before this page is taken up once the map is here. */
function useTypedInTab(mapId: string | null, stored: readonly MapWidget[], every: readonly Standing[], takeUp: (texts: readonly [string, Kept][]) => void): boolean {
  const [readOf, setReadOf] = useState<string | null>(null);
  const reads = mapId !== null && readOf !== mapId;
  if (reads) { setReadOf(mapId); takeUp(widgetsBefore(mapId, stored)); }
  const texts = useMemo(() => every.filter((each) => notStored(each, stored))
    .map(({ key, kept: { draft, under, deleted, began, save } }): [string, TypedInTab] => [key, { draft, under, ...(deleted ? { deleted } : {}), ...(began ? { began } : {}), ...(save?.is === "sent" ? { sent: true } : {}) }]), [every, stored]);
  const before = useRef<readonly string[]>([]);
  useEffect(() => {
    if (readOf === null) return;
    const keys = texts.map(([key]) => key);
    keepWidgets(readOf, texts, before.current.some((key) => !keys.includes(key)));
    before.current = keys;
  }, [readOf, texts]);
  // The card of a map that somebody else has changed names these texts as
  // what a reload loses. Whoever reloads all the same has given them up.
  useEffect(() => {
    if (readOf === null) return;
    const leaves = () => { if (departure() === "asked") giveUpWidgets(readOf); };
    window.addEventListener("pagehide", leaves);
    return () => window.removeEventListener("pagehide", leaves);
  }, [readOf]);
  return reads;
}

export function useWidgetDrafts(map: Pick<MapWithLayers, "id" | "widgets" | "layers"> | null, { acceptedMap, stale, kept: refused }: Saves): WidgetDrafts {
  const widgets = map?.widgets ?? NOTHING, layers = map?.layers ?? NOTHING, stored = acceptedMap?.widgets ?? NOTHING;
  const page = useMemo<Page>(() => ({ widgets, layers, stored, stale }), [widgets, layers, stored, stale]);
  const [state, setState] = useState<State>({ kept: new Map(), open: null });
  const every = useMemo(() => [...state.kept].map(([key, kept]) => ({ ...standing(key, kept, page), kept })), [state.kept, page]);
  const takesUp = useTypedInTab(map && acceptedMap ? map.id : null, stored, every, (texts) => {
    if (texts.length) setState((now) => ({ ...now, kept: new Map([...texts, ...now.kept]) }));
  });
  const all = useMemo(() => every.filter(({ kept }) => !kept.deleted), [every]);
  const open = all.find(({ key }) => key === state.open) ?? null;

  /** What is left to keep for a widget as the page stands: null for nothing. */
  const left = ({ key, draft, on, touched, kept }: (typeof every)[number]): Kept | null => {
    const shown = key === state.open, under = find(stored, key), is = kept.save?.is;
    if (is === "dismissed" || (is === "stored" && under)) return shown && on ? { draft: draftOf(on), under } : null;
    if (kept.deleted) return on ? { ...kept, deleted: false } : kept;
    const [had, held] = [refused?.saved, refused?.held].map((each) => find(each?.widgets, key));
    const stands = !same(had && { ...had, visible: true }, held && { ...held, visible: true });
    if (touched || is === "sent" || (on && stands)) return kept;
    // Nothing in it is its own: an open editor follows its widget, or goes
    // with that, and a closed one is over.
    if (!shown || (!on && kept.under)) return null;
    return on && kept.under !== under ? { draft, under } : kept;
  };
  const rest = every.map((each) => [each.key, left(each)] as const);
  if (!takesUp && rest.some(([key, kept]) => kept !== state.kept.get(key))) {
    const kept = new Map(rest.filter((each): each is readonly [string, Kept] => each[1] !== null));
    setState({ kept, open: state.open !== null && kept.has(state.open) ? state.open : null });
  }

  // What is typed for a widget that was deleted here is the page's to offer
  // where the server still has that, and the deletion can no longer be stored.
  const written = JSON.stringify([
    ...all.filter(({ touched }) => touched).map(({ key, draft, on }) => typedWidget(draft, on ? key : `${PREVIEW_ID} ${key}`, on?.visible ?? true)),
    ...(stale ? every : []).filter(({ key, kept, touched }) => kept.deleted && touched && find(stored, key)).map(({ key, draft }) => ({ ...typedWidget(draft, key, true), deleted: true })),
  ]);
  const typed = useMemo(() => (written === "[]" ? null : (JSON.parse(written) as TypedWidget[])), [written]);
  useUnsavedNote(typed !== null);
  useUnsavedNavigation(typed !== null);

  // One that an Undo took away has no card, whatever was typed for it.
  const shown = open && draftValid(open.draft) && (open.on || !open.kept.under)
    ? JSON.stringify(materialize(open.draft, open.on?.id ?? PREVIEW_ID, open.on?.visible ?? true)) : "";
  const preview = useMemo(() => (shown ? (JSON.parse(shown) as MapWidget) : null), [shown]);

  return useMemo(() => {
    const opened = ({ kept }: State, key: string, widget: MapWidget | null): State => ({
      kept: kept.has(key) ? kept : new Map(kept).set(key, { draft: widget ? draftOf(widget) : emptyDraft(), under: find(page.stored, key) }), open: key,
    });
    return {
      open,
      waiting: all.filter(({ key, on, touched }) => !on && touched && key !== open?.key),
      unsaved: (id) => all.some(({ key, on, touched }) => on && touched && key === id),
      typed,
      preview,
      show: (key) => {
        const widget = find(page.widgets, key);
        if (key !== open?.key && (widget || all.some((each) => each.key === key))) setState((now) => opened(now, key, widget));
      },
      close: () => setState((now) => ({ ...now, open: null })),
      add: () => setState((now) => opened(now, `new ${randomId()}`, null)),
      patch: (patch) => setState((now) => {
        const key = now.open, was = key === null ? undefined : now.kept.get(key);
        if (key === null || !was) return now;
        const draft = nextDraft(standing(key, was, page).draft, patch, page.layers[0]?.id ?? null);
        return { ...now, kept: new Map(now.kept).set(key, { draft, under: find(page.stored, key) ?? was.under, began: was.began }) };
      }),
      saved: (widget) => {
        const key = widget.id, had = find(page.stored, key), id = randomId();
        if (open) setState((now) => {
          const kept = new Map(now.kept);
          kept.delete(open.key);
          return { kept: kept.set(key, { draft: open.draft, under: had, began: open.kept.began, save: { id, is: "sent" } }), open: now.open === open.key ? null : now.open };
        });
        return { widget, had, answered: (answer) => setState((now) => {
          const was = now.kept.get(key), has = typeof answer === "string" ? null : find(answer.stored.widgets, key);
          if (!was) return now;
          const put = (kept: Kept) => ({ ...now, kept: new Map(now.kept).set(key, kept) });
          // One that the server answers without is not stored: it went meanwhile.
          // And a deletion that is taken back brings the text back as well.
          if (was.save?.id === id) return put({ ...was, save: { id, is: has ? "stored" : answer === "dismissed" && !was.deleted ? answer : "refused" } });
          // More was typed since, or sent: that is over what is stored by now.
          return has ? put({ ...was, draft: was.under ? draftOn(was.draft, was.under, has) : was.draft, under: has, began: undefined }) : now;
        }) };
      },
      discard: (key) => setState((now) => {
        // With its save on its way nothing was typed since: it only closes.
        const kept = now.kept.get(key)?.save?.is === "sent" ? now.kept : new Map([...now.kept].filter(([each]) => each !== key));
        return { kept, open: now.open === key ? null : now.open };
      }),
      remove: (key) => setState((now) => {
        const on = find(page.widgets, key), under = find(page.stored, key), kept = new Map(now.kept);
        // What the server has not goes along, a refused change as well.
        const was = kept.get(key) ?? (on && { draft: draftOf(on), under });
        kept.delete(key);
        const typed = was && { ...was, save: undefined };
        if (typed && standing(key, typed, { ...page, widgets: NOTHING }).touched) kept.set(key, { ...was, deleted: true });
        return { kept, open: now.open === key ? null : now.open };
      }),
    };
  }, [all, open, typed, preview, page]);
}

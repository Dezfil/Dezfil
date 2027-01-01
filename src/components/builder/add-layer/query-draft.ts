"use client";

import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { onPrivateReset, privateStateOpen } from "../../auth/private-state";
import { forgetTyped, keepTyped, typedBefore, type TypedPlace } from "../../auth/typed-text";
import { NO_NAME, type LayerName } from "./catalog-state";
import { PreviewRun } from "./preview-run";

/**
 * A query being written for a map: a new layer's, or a layer's changed one.
 *
 * It is kept in the page's memory and not in the window that shows it.
 * However that window closes, the text, the layer's name and a preview that
 * runs are there when it opens again on the same map. They go once the layer
 * is added or updated, with Start fresh, and with the account; an answer that
 * arrives after that brings nothing back.
 *
 * What was typed is in the tab as well (typed-text.ts), for a page that is
 * loaded anew: the text, the name and the query it was begun from. A preview
 * and a layer on its way are not. Such a text stands there as typed and not
 * saved, and nothing is sent or run by itself. Where it was sent and nobody
 * heard what came of it, the window says so: sent again, it would make a second
 * layer.
 *
 * A layer's query can be changed meanwhile, by the assistant, an undo or
 * another person, with the window closed or open. A window with nothing typed
 * shows the new one; what was typed stays, and the window says that it was
 * begun from another.
 */
export interface QueryText {
  sql: string;
  /** The text a picked dataset wrote by itself: nobody's typing. */
  seed: string | null;
  name: LayerName;
  /** Which of the two ways to a new layer was on screen. */
  view: "tables" | "sql";
  /** The layer is being added or updated. */
  busy: boolean;
  /** It went to the server as a new layer as it stands, and may have arrived:
   * nobody has heard. */
  sent: boolean;
  /** Why that failed. */
  error: string | null;
}

/** What the tab keeps of it. */
interface KeptQuery extends Pick<QueryText, "sql" | "seed" | "name" | "view" | "sent"> {
  /** The layer's query as the page had it last, and the one it was begun from. */
  stored: string | null;
  begunFrom: string | null;
}
const isText = (value: unknown): value is string => typeof value === "string";
const maybeText = (value: unknown): value is string | null => value === null || isText(value);

/** The query typed there before this page was loaded, if it is one. */
function queryBefore(place: TypedPlace | null, ofLayer: boolean): KeptQuery | null {
  const was = (place && typedBefore(place)) as Partial<KeptQuery> | null;
  return was && isText(was.sql) && maybeText(was.seed) && isText(was.name?.text) && typeof was.name.typed === "boolean"
    && (was.view === "tables" || was.view === "sql") && maybeText(was.stored) && maybeText(was.begunFrom)
    && (was.stored !== null) === ofLayer && (was.begunFrom !== null) === ofLayer ? was as KeptQuery : null;
}

export class QueryDraft {
  readonly preview = new PreviewRun();
  private text: QueryText;
  private listeners = new Set<() => void>();
  /** Closes the window that shows it, while one does. */
  private close: (() => void) | null = null;
  /** The preview ended while no window showed it. */
  private unseen = false;
  /** The layer's stored query, which a window opens on; none for a new one. */
  private stored: string | null;
  /** The stored query that what is typed was begun from. */
  private begunFrom: string | null;
  /** It was sent, as it stands, before this page was loaded. */
  sentBefore = false;
  private readonly forget: () => void;

  constructor(stored: string | null, private readonly keep: (kept: boolean) => void, private readonly place: TypedPlace | null = null) {
    const was = queryBefore(place, stored !== null);
    // As it was left. The window that opens says which query the layer has by now.
    this.stored = was ? was.stored : stored;
    this.begunFrom = was ? was.begunFrom : stored;
    this.text = this.untouched();
    if (was) this.text = { ...this.text, sql: was.sql, seed: was.seed, name: was.name, view: was.view, sent: was.sent === true };
    this.sentBefore = this.text.sent;
    let running = false;
    this.forget = this.preview.subscribe(() => {
      const now = this.preview.snapshot().running;
      if (running && !now && !this.close) this.unseen = true;
      running = now;
    });
  }
  private untouched = (): QueryText => ({ sql: this.stored ?? "", seed: null, name: NO_NAME, view: "tables", busy: false, sent: false, error: null });

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = (): QueryText => this.text;
  change = (part: Partial<QueryText> | ((now: QueryText) => Partial<QueryText>)): void => {
    const was = this.text, next = { ...was, ...(typeof part === "function" ? part(was) : part) };
    this.text = next.sql === was.sql ? next : { ...next, sent: false };
    this.sentBefore &&= this.text.sent;
    this.remember(this.text.sent && !was.sent);
    for (const listener of this.listeners) listener();
  };
  /** What is typed is in the tab for as long as it is that, also while the
   * layer is on its way: an answer that never comes has taken nothing. */
  private remember(now = false): void {
    if (!this.place) return;
    if (this.typed) keepTyped(this.place, this.toKeep, now); else forgetTyped(this.place);
  }
  private toKeep = (): KeptQuery | null => {
    const { sql, seed, name, view, sent } = this.text;
    return this.typed ? { sql, seed, name, view, sent, stored: this.stored, begunFrom: this.begunFrom } : null;
  };

  /** Whether something in it was written by hand. */
  get typed(): boolean {
    const { sql, seed, name } = this.text;
    if (this.stored !== null) return sql.trim() !== this.stored.trim();
    return (sql !== "" && sql !== seed) || name.typed;
  }
  /** The layer has another query by now than what is typed was begun from. Not
   * said of a query that is on its way to the layer. */
  get outdated(): boolean {
    return this.typed && !this.text.busy && (this.stored ?? "").trim() !== (this.begunFrom ?? "").trim();
  }
  /** Whether a window that opens goes on with it. */
  get goesOn(): boolean { return this.typed || this.text.busy || this.unseen || this.preview.snapshot().running; }

  /** A window opens on it; `stored` is the layer's query as it is by now. */
  opens(stored: string | null, close: () => void, mapId?: string): void {
    const begun = !this.takes(stored) && (this.goesOn || this.preview.snapshot().settled !== null);
    this.close = close;
    this.unseen = false;
    this.keep(true);
    // A layer opens on its data; the text a person left is theirs to run.
    if (!begun && stored !== null) this.preview.start(stored, mapId);
  }
  /** The layer has this query by now, while the window is open. */
  follows(stored: string | null, mapId?: string): void {
    if (this.takes(stored) && stored !== null) this.preview.start(stored, mapId);
  }
  /** Takes the layer's query as it is by now; true where the window shows it
   * anew, because nothing was typed over the one from before. */
  private takes(stored: string | null): boolean {
    const typed = this.typed, other = (stored ?? "").trim() !== (this.stored ?? "").trim();
    this.stored = stored;
    if (other && !typed) {
      // Its text and its rows are of the query from before.
      this.preview.clear();
      this.change(this.untouched());
    } else if (other) this.change({});
    if (!this.typed) this.begunFrom = stored;
    if (other) this.remember();
    return other && !typed;
  }
  closes(): void {
    this.close = null;
    if (!this.goesOn) this.keep(false);
  }
  get shown(): boolean { return this.close !== null; }

  /** Everything typed goes, and the window is as at its first opening. */
  startFresh(mapId?: string): void {
    this.preview.clear();
    this.begunFrom = this.stored;
    this.change({ ...this.untouched(), view: this.text.view });
    if (this.stored !== null) this.preview.start(this.stored, mapId);
  }
  /** The layer has the query: there is nothing left to keep. */
  done(): void {
    const close = this.close;
    this.drop();
    close?.();
  }
  /** A dataset was added as it is; a query written beside it stays. */
  added(): void {
    const close = this.close;
    this.change({ busy: false, name: NO_NAME, view: "sql" });
    close?.();
  }
  drop(): void {
    this.close = null;
    this.forget();
    this.preview.clear();
    this.text = this.untouched();
    this.remember();
    this.keep(false);
  }
}

const kept = new Map<string, QueryDraft>();
onPrivateReset(() => { for (const draft of [...kept.values()]) draft.drop(); kept.clear(); });

const placeOf = (mapId: string | undefined, layerId: string | undefined) => JSON.stringify([mapId ?? null, layerId ?? null]);

/** This query, which was typed for a layer, is given up. What somebody has
 * typed on since is another one, and stays. */
export function giveUpQuery(mapId: string, layerId: string, sql: string): void {
  const draft = kept.get(placeOf(mapId, layerId)), place: TypedPlace = [mapId, "query", layerId];
  if ((draft?.snapshot().sql ?? queryBefore(place, true)?.sql ?? sql).trim() !== sql.trim()) return;
  draft?.drop();
  forgetTyped(place);
}

/** The query being written at a place, or a new one. */
function draftAt(place: string, stored: string | null, inTab: TypedPlace | null): QueryDraft {
  const found = kept.get(place);
  if (found?.goesOn) return found;
  const draft: QueryDraft = new QueryDraft(stored, (keep) => {
    if (keep && privateStateOpen()) kept.set(place, draft);
    else if (kept.get(place) === draft) kept.delete(place);
  }, inTab);
  return draft;
}

/** The query a window shows: of a new layer on this map, or of one of its
 * layers, with that layer's stored query. */
export function useQueryDraft({ mapId, layer, onClose }: {
  mapId?: string;
  layer: { id: string; sql: string } | null;
  onClose: () => void;
}): { draft: QueryDraft; text: QueryText } {
  const place = placeOf(mapId, layer?.id), stored = layer?.sql ?? null;
  // One window holds one draft for as long as it is open.
  const draft = useMemo(() => draftAt(place, stored, mapId ? [mapId, "query", layer?.id ?? ""] : null), [place]); // eslint-disable-line react-hooks/exhaustive-deps
  const text = useSyncExternalStore(draft.subscribe, draft.snapshot, draft.snapshot);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });
  // Before the first paint: a layer's window never says that nothing was run.
  useLayoutEffect(() => {
    draft.opens(stored, () => close.current(), mapId);
    return () => draft.closes();
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { draft.follows(stored, mapId); }, [draft, stored, mapId]);
  return { draft, text };
}

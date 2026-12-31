"use client";

import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { onPrivateReset, privateStateOpen } from "../../auth/private-state";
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
  /** Why that failed. */
  error: string | null;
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
  private readonly forget: () => void;

  constructor(stored: string | null, private readonly keep: (kept: boolean) => void) {
    this.stored = this.begunFrom = stored;
    this.text = this.untouched();
    let running = false;
    this.forget = this.preview.subscribe(() => {
      const now = this.preview.snapshot().running;
      if (running && !now && !this.close) this.unseen = true;
      running = now;
    });
  }
  private untouched = (): QueryText => ({ sql: this.stored ?? "", seed: null, name: NO_NAME, view: "tables", busy: false, error: null });

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = (): QueryText => this.text;
  change = (part: Partial<QueryText> | ((now: QueryText) => Partial<QueryText>)): void => {
    this.text = { ...this.text, ...(typeof part === "function" ? part(this.text) : part) };
    for (const listener of this.listeners) listener();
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
    this.keep(false);
  }
}

const kept = new Map<string, QueryDraft>();
onPrivateReset(() => { for (const draft of [...kept.values()]) draft.drop(); kept.clear(); });

/** The query being written at a place, or a new one. */
function draftAt(place: string, stored: string | null): QueryDraft {
  const found = kept.get(place);
  if (found?.goesOn) return found;
  const draft: QueryDraft = new QueryDraft(stored, (keep) => {
    if (keep && privateStateOpen()) kept.set(place, draft);
    else if (kept.get(place) === draft) kept.delete(place);
  });
  return draft;
}

/** The query a window shows: of a new layer on this map, or of one of its
 * layers, with that layer's stored query. */
export function useQueryDraft({ mapId, layer, onClose }: {
  mapId?: string;
  layer: { id: string; sql: string } | null;
  onClose: () => void;
}): { draft: QueryDraft; text: QueryText } {
  const place = JSON.stringify([mapId ?? null, layer?.id ?? null]), stored = layer?.sql ?? null;
  // One window holds one draft for as long as it is open.
  const draft = useMemo(() => draftAt(place, stored), [place]); // eslint-disable-line react-hooks/exhaustive-deps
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

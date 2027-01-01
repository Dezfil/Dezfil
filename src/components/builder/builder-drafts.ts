import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { DocumentSequence } from "../document-sequence";
import { settingIntent } from "./setting-intent";
import { same } from "./unsaved/layer-fields";
import { mapChanges } from "./unsaved/map-changes";

type Intent = (map: MapWithLayers) => Record<string, unknown>;
/** What became of a gesture: the map as the server has it with that, or that
 * it is not stored, or that somebody took it back after a refusal. */
export type SaveAnswer = { stored: MapWithLayers } | "refused" | "dismissed";
type Draft = { layerId?: string; patch: Intent; answered?: (answer: SaveAnswer) => void };
/** Whose changes they are: the map's own, or one layer's. */
export type DraftLane = "map" | `layer:${string}`;

/** A change the server refused, or broke over. */
interface Kept {
  /** The server's own reason; null when it only had a problem. */
  reason: string | null;
  /** Its number in the order they failed, the last try counted. */
  nth: number;
  /** Puts what is left of it back in the queue. */
  again: () => Promise<unknown>;
}

/** The changes of one lane that are not stored and stand on this page. */
export interface KeptLane {
  lane: DraftLane;
  layerId?: string;
  /** How many gestures it holds. */
  count: number;
  /** Of the one that failed last. */
  reason: string | null;
  nth: number;
  /** They are on their way again. */
  trying: boolean;
}

/** What the server refused and this page still shows. */
export interface KeptChanges {
  /** The map as the server last answered with it. */
  saved: MapWithLayers;
  /** The same with the kept changes over it, and nothing that is still on
   * its way. */
  held: MapWithLayers;
  lanes: readonly KeptLane[];
}

const laneOf = (edit: Draft): DraftLane => (edit.layerId ? `layer:${edit.layerId}` : "map");
const target = (edit: Pick<Draft, "layerId">, map: MapWithLayers): Record<string, unknown> | null =>
  (edit.layerId ? map.layers.find(layer => layer.id === edit.layerId) ?? null : map) as Record<string, unknown> | null;

/** An order drawn over layers that came or went since: those it names in its
 * order, and one it does not know on top, where a new layer stands. */
export function layersInOrder(layers: readonly Layer[], order: readonly string[]): Layer[] {
  const place = new Map(order.map((id, index) => [id, index]));
  const known = layers.filter(layer => place.has(layer.id)).sort((a, b) => place.get(a.id)! - place.get(b.id)!);
  return [...known, ...layers.filter(layer => !place.has(layer.id))];
}

const apply = (map: MapWithLayers, edit: Draft): MapWithLayers => {
  const patch = edit.patch(map);
  if (edit.layerId) return { ...map, layers: map.layers.map(layer => layer.id === edit.layerId ? { ...layer, ...patch } : layer) };
  // The map draws its order as the order of its layers.
  const layers = Array.isArray(patch.layerOrder) ? layersInOrder(map.layers, patch.layerOrder as string[]) : map.layers;
  return { ...map, ...patch, layers };
};

/** Whether a write would change nothing of what is stored. */
export function storedAlready(stored: object, body: Record<string, unknown>): boolean {
  const map = stored as Record<string, unknown> & { layers?: readonly Layer[] };
  return Object.entries(body).every(([field, value]) => same(value, field === "layerOrder" ? map.layers?.map(layer => layer.id) : map[field]));
}

/**
 * The gestures of this page that the server has not stored, drawn over
 * whatever it answers with: those on their way, and those it refused.
 * Accepted fields retire earlier intent on those fields, preserving later
 * drafts.
 */
export class BuilderDrafts {
  /** They are one editor's, and end with it. */
  constructor(readonly editor?: DocumentSequence) {}
  private next = 0;
  private edits = new Map<number, Draft>();
  private kept = new Map<number, Kept>();
  private trying = new Set<DraftLane>();
  private failed = 0;
  private listeners = new Set<() => void>();
  private read: { stored: MapWithLayers; kept: KeptChanges | null } | null = null;
  private way: { stored: MapWithLayers; sent: MapWithLayers } | null = null;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private tell() { this.read = this.way = null; this.listeners.forEach(listener => listener()); }

  private begin() { this.way = null; return ++this.next; }
  layer(id: string, compose: (layer: Layer) => Record<string, unknown>) {
    const ticket = this.begin();
    this.edits.set(ticket, { layerId: id, patch: map => {
      const layer = map.layers.find(layer => layer.id === id);
      return layer ? compose(layer) : {};
    } });
    return ticket;
  }
  map(compose: (map: MapWithLayers | null) => Record<string, unknown>, answered?: Draft["answered"]) {
    const ticket = this.begin();
    this.edits.set(ticket, { patch: compose, answered });
    return ticket;
  }
  /** Tells whoever waits for a gesture what became of it. */
  answer(ticket: number, answer: SaveAnswer) { this.edits.get(ticket)?.answered?.(answer); }
  /** What is left of a gesture, over the map it is about to be stored in;
   * null once something newer took its place. */
  body(ticket: number, map: MapWithLayers | null): Record<string, unknown> | null {
    const edit = this.edits.get(ticket);
    return edit ? edit.patch(map as MapWithLayers) : null;
  }

  /** `map` is the one it was stored in, and `stored` the same with it. */
  accepted(ticket: number, map: MapWithLayers | null, stored = map) {
    const accepted = this.edits.get(ticket);
    if (!accepted) return;
    this.drop(ticket);
    if (map) this.retire(accepted, map, this.before(ticket));
    if (stored) accepted.answered?.({ stored });
    this.tell();
  }
  private before(ticket: number) { return [...this.edits.keys()].filter(older => older < ticket); }
  /** Earlier intent on the fields a gesture sets, taken out of the drafts
   * before it. Of one that is gone with that, the gesture answers for both. */
  private retire(newer: Draft, map: MapWithLayers, earlier: readonly number[]) {
    const before = target(newer, apply(map, newer)), fields = Object.keys(newer.patch(map));
    for (const older of earlier) {
      const edit = this.edits.get(older)!;
      if (edit.layerId !== newer.layerId) continue;
      if (!Object.keys(edit.patch(map)).some(field => fields.includes(field))) continue;
      // Apply the newer intent to both sides of the older draft. Only
      // unresolved differences remain, including nested fields and list IDs.
      const after = target(edit, apply(apply(map, edit), newer));
      const remaining = Object.fromEntries(Object.keys(edit.patch(map))
        .filter(field => JSON.stringify(before?.[field]) !== JSON.stringify(after?.[field]))
        .map(field => [field, after?.[field]]));
      if (Object.keys(remaining).length === 0) {
        const { answered } = newer;
        if (edit.answered) newer.answered = (answer) => { edit.answered!(answer); answered?.(answer); };
        this.drop(older);
      } else {
        const compose = settingIntent(before, remaining);
        edit.patch = current => compose(target(edit, current));
      }
    }
  }
  private drop(ticket: number) { this.edits.delete(ticket); this.kept.delete(ticket); }

  /** The server stored nothing of it. The gesture stays on the page, and takes
   * the place of what failed before it on the same fields. */
  keep(ticket: number, map: MapWithLayers | null, how: Pick<Kept, "reason" | "again">) {
    const edit = this.edits.get(ticket);
    if (!edit) return;
    this.kept.set(ticket, { ...how, nth: ++this.failed });
    if (map) this.retire(edit, map, this.before(ticket));
    this.tell();
  }
  /** Whether a gesture is not stored and not refused either. */
  get waitsAny() { return this.edits.size > this.kept.size || this.trying.size > 0; }
  get keepsAny() { return this.kept.size > 0; }
  /** Whether something of a lane was refused and stands on the page. */
  keeps(lane: DraftLane) { return [...this.kept.keys()].some(ticket => laneOf(this.edits.get(ticket)!) === lane); }

  private of(lane: DraftLane) {
    return [...this.kept].filter(([ticket]) => laneOf(this.edits.get(ticket)!) === lane).sort(([a], [b]) => a - b);
  }
  /** Sends the kept changes of a lane again, each by itself and in the order
   * they were made, so one that is refused holds back no other. */
  async again(lane: DraftLane): Promise<void> {
    if (this.trying.has(lane)) return;
    this.trying.add(lane);
    this.tell();
    try { await Promise.all(this.of(lane).map(([, change]) => change.again())); }
    finally { this.trying.delete(lane); this.tell(); }
  }
  /** Takes the kept changes of a lane back, and says which fields they drew.
   * Not while they are on their way: they may be stored by then. */
  dismiss(lane: DraftLane, map: MapWithLayers | null): string[] {
    if (this.trying.has(lane)) return [];
    const taken = this.of(lane).map(([ticket]) => ticket);
    const fields = new Set(taken.flatMap(ticket => map ? Object.keys(this.edits.get(ticket)!.patch(map)) : []));
    taken.forEach(ticket => { this.answer(ticket, "dismissed"); this.drop(ticket); });
    this.tell();
    return [...fields];
  }

  /** Whether the map as it was read again holds another value where a kept
   * change sets one. */
  crossed(known: MapWithLayers, read: MapWithLayers): boolean {
    const changed = (held: MapWithLayers) => mapChanges({ saved: known, held, typed: {}, open: null }).map(change => change.id);
    const moved = new Set(changed(read));
    return moved.size > 0 && [...this.kept.keys()].some(ticket => changed(apply(known, this.edits.get(ticket)!)).some(id => moved.has(id)));
  }
  /** What the map as it was read again holds anew takes the place of the
   * kept changes of the same settings. */
  overtake(known: MapWithLayers, read: MapWithLayers) {
    const order = (map: MapWithLayers) => map.layers.map(layer => layer.id);
    /** The fields that differ, as one gesture made on what was known. */
    const newer = (layerId: string | undefined, was: Record<string, unknown>, is: Record<string, unknown>): Draft => {
      const compose = settingIntent(was, Object.fromEntries(Object.entries(is).filter(([field, value]) => field !== "layers" && !same(value, was[field]))));
      const ordered = layerId || same(order(known), order(read)) ? {} : { layerOrder: order(read) };
      return { layerId, patch: map => ({ ...compose(target({ layerId }, map)), ...ordered }) };
    };
    for (const id of [undefined, ...read.layers.map(layer => layer.id)]) {
      const was = target({ layerId: id }, known), is = target({ layerId: id }, read);
      if (was && is) this.retire(newer(id, was, is), known, [...this.kept.keys()]);
    }
    this.tell();
  }

  /** What was refused and still differs from the stored map. A change of a
   * layer that is gone says nothing, and is there again when the layer is. */
  standing(stored: MapWithLayers | null): KeptChanges | null {
    if (!stored || this.kept.size === 0) return null;
    if (this.read?.stored === stored) return this.read.kept;
    const lanes = new Map<DraftLane, KeptLane>();
    let held = stored;
    for (const [ticket, edit] of this.edits) {
      const change = this.kept.get(ticket), at = target(edit, stored);
      if (!change || !at) continue;
      held = apply(held, edit);
      if (storedAlready(at, edit.patch(stored))) continue;
      const lane = laneOf(edit), so = lanes.get(lane);
      const last = !so || change.nth > so.nth ? change : so;
      lanes.set(lane, { lane, layerId: edit.layerId, count: (so?.count ?? 0) + 1, reason: last.reason, nth: last.nth, trying: this.trying.has(lane) });
    }
    this.read = { stored, kept: lanes.size ? { saved: stored, held, lanes: [...lanes.values()] } : null };
    return this.read.kept;
  }

  private onItsWay([ticket, edit]: [number, Draft]) { return !this.kept.has(ticket) || this.trying.has(laneOf(edit)); }
  /** Whether a layer has a change on its way. */
  waits(id: string) { return [...this.edits].some((each) => each[1].layerId === id && this.onItsWay(each)); }
  /** The stored map with what is on its way over it, and nothing that was
   * refused. A page that has stopped sends nothing any more. */
  sent(stored: MapWithLayers | null): MapWithLayers | null {
    if (!stored || this.editor?.stale || !this.waitsAny) return stored;
    if (this.way?.stored !== stored) {
      this.way = { stored, sent: [...this.edits].filter((each) => this.onItsWay(each)).reduce((map, [, edit]) => apply(map, edit), stored) };
    }
    return this.way.sent;
  }
  hasLayer(id: string) { return [...this.edits.values()].some(edit => edit.layerId === id); }
  apply = (map: MapWithLayers): MapWithLayers => [...this.edits.values()].reduce(apply, map);
}

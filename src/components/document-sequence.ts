import { editHeaders } from "@/lib/edit-basis";
import { SaveWatch } from "./save-again";

export const STALE_MESSAGE = "This item has changed. Reload it before trying again.";
/** What a halted editor says once access has ended: reading the item again
 * in place cannot help, so its Reload reloads the page. */
export const ACCESS_ENDED_MESSAGE = "You can no longer edit this item. Reload the page to continue.";
/** What a change hears whose editor, or whose session, ended before it was
 * stored: nobody else changed the item. */
const PAGE_ENDED_MESSAGE = "This change was not saved. Reload the page to continue.";

/** Whether a write changes the publication: the publish operations, their
 * settings among them, or one
 * of the two publication settings that travel through ordinary edits, a
 * map's widget publication toggle and a layer's published fields. All of
 * it is the map owner's alone, whatever an editor's standing. */
function changesPublication(path: string, body: unknown): boolean {
  if (/\/publish(?:\/settings)?(?:[?#]|$)/.test(path)) return true;
  if (typeof body !== "string") return false;
  try {
    const fields: unknown = JSON.parse(body);
    return !!fields && typeof fields === "object" &&
      (Object.hasOwn(fields, "widgetsPublished") || Object.hasOwn(fields, "publishedFields"));
  } catch { return false; }
}

/** A write refused because the person can no longer change this document:
 * it is no longer theirs to reach (removed from its project, or gone), or
 * no longer theirs to change (made a Viewer, or its owner deactivated).
 * Every later write would meet the same refusal. A change to the
 * publication is refused to an editor whose editing stands, so its refusal
 * says nothing about the editor's access; a read that finds nothing is not
 * a refused write. */
function accessEnded(status: number, code: unknown, method: string, path: string, body: unknown): boolean {
  if (method === "GET" || changesPublication(path, body)) return false;
  return (status === 403 && code === "forbidden") || (status === 404 && code === "not_found");
}

/** One editor lifetime and one accepted revision. Camera persistence never
 * enters this sequence. Work builds its payload only when its turn starts. */
export class DocumentSequence {
  private tail: Promise<unknown> | null = null;
  private waiting = 0;
  private edits = 0;
  get pending() { return this.waiting > 0; }
  /** Whether an edit is on its way: not a step of the history, a drawn shape,
   * a reading of the map, a run or a turn of the assistant. */
  get editing() { return this.edits > 0; }
  idle = async () => { while (this.tail) await this.tail; };
  private closed = false;
  get disposed() { return this.closed; }
  private life = new AbortController();
  /** Ends with the editor. */
  get ended(): AbortSignal { return this.life.signal; }
  /** What the saves the editor makes by itself are doing. */
  readonly saves = new SaveWatch();
  stale = false;
  /** Whether a halt came from access ending rather than a stale revision.
   * Reading the document again in place cannot recover that, so the
   * editor's Reload reloads the page and the server decides what the
   * person may now see. */
  accessLost = false;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.stale;
  /** The version of the document the editor stands on. */
  accepted = () => this.revision;
  lost = () => this.accessLost;
  /** What the halted editor says, and so every refusal after the halt. */
  get haltMessage() { return this.accessLost ? ACCESS_ENDED_MESSAGE : STALE_MESSAGE; }
  /** Set where an undo or redo was refused by the halt: it changed nothing,
   * so no change of the person's is left unsaved by it. */
  haltedStep: "undo" | "redo" | null = null;
  halt(accessLost = false, step: DocumentSequence["haltedStep"] = null) {
    if (accessLost) this.accessLost = true;
    if (!this.stale) this.haltedStep = step;
    this.stale = true; this.listeners.forEach((listener) => listener());
  }
  /** Refused work keeps its old basis until an explicit discard installs a
   * new editor. A stale revision halts the sequence, and so does a write
   * refused because access has ended. */
  async observe(response: Response, method = "GET", path = "", sent?: unknown, step: DocumentSequence["haltedStep"] = null) {
    if (response.status === 409 || response.status === 403 || response.status === 404) {
      const body = await response.clone().json().catch(() => null);
      const code = body?.error?.code;
      if (response.status === 409 && code === "stale_revision") this.halt(false, step);
      else if (accessEnded(response.status, code, method, path, sent)) this.halt(true);
    }
    return response;
  }
  refusal() {
    const error = this.stale ? { code: "stale_revision", message: this.haltMessage } : { code: "page_ended", message: PAGE_ENDED_MESSAGE };
    return Response.json({ error }, { status: 409 });
  }
  writeFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (this.stale || this.closed) return this.refusal();
    const path = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
    return this.observe(await fetch(input, { ...init, headers: this.headers(init?.headers) }), init?.method ?? "GET", path, init?.body);
  };
  constructor(readonly documentId?: string) {}
  revision: string | null = null;
  accept(value: unknown) {
    if (this.closed || this.stale || !value || typeof value !== "object") return;
    const revision = (value as { editRevision?: unknown }).editRevision;
    if (typeof revision !== "string" || revision === this.revision) return;
    this.revision = revision;
    this.listeners.forEach((listener) => listener());
  }
  headers(initial?: HeadersInit) {
    return this.revision ? editHeaders({ editRevision: this.revision }, initial) : new Headers(initial);
  }
  enqueue<T>(work: () => Promise<T>, kind: "edit" | "step" = "edit"): Promise<T> {
    const execute = () => {
      if (this.closed) return Promise.reject<T>(new Error("This editor is closed."));
      try { return work(); } catch (error) { return Promise.reject<T>(error); }
    };
    const edits = kind === "edit" ? 1 : 0;
    this.waiting++; this.edits += edits;
    const result = this.tail ? this.tail.then(execute) : execute();
    const settled = result.finally(() => { this.waiting--; this.edits -= edits; if (this.tail === tail) this.tail = null; });
    const tail = settled.catch(() => undefined);
    this.tail = tail;
    return settled;
  }
  dispose() { this.closed = true; this.life.abort(); }
}

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => !!value && typeof value === "object" && !Array.isArray(value);
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const identified = (value: unknown[]): value is (RecordValue & { id: string })[] => value.every((v) => record(v) && typeof v.id === "string");

/** Capture a field change relative to the displayed value, then apply only
 * those changes to the accepted predecessor. IDs preserve unrelated widget
 * edits and additions; discriminator changes replace their entire variant. */
export function fieldIntent<T>(before: T, after: T,
  /** How one part of the field is compared: by its own parts, as told here. */
  part: (before: unknown, after: unknown, key: string) => (accepted: unknown) => unknown = (was, is) => fieldIntent(was, is)): (accepted: T) => T {
  if (equal(before, after)) return (accepted) => accepted;
  if (Array.isArray(before) && Array.isArray(after) && identified(before) && identified(after)) {
    const old = new Map(before.map((v) => [v.id, v]));
    const next = new Map(after.map((v) => [v.id, v]));
    const edits = new Map(after.map((v) => [v.id, part(old.get(v.id), v, v.id)]));
    const reordered = !equal(before.filter((v) => next.has(v.id)).map((v) => v.id), after.filter((v) => old.has(v.id)).map((v) => v.id));
    return (accepted) => {
      const current = Array.isArray(accepted) && identified(accepted) ? accepted : before;
      const byId = new Map(current.map((v) => [v.id, v]));
      const ids = reordered ? [...after.map((v) => v.id), ...current.filter((v) => !old.has(v.id) && !next.has(v.id)).map((v) => v.id)]
        : current.filter((v) => !old.has(v.id) || next.has(v.id)).map((v) => v.id);
      if (!reordered) {
        // New items retain their place relative to the next surviving item.
        // Appending here changed note stacking when undo restored a removal.
        after.forEach((item, index) => {
          if (old.has(item.id) || byId.has(item.id)) return;
          const anchor = after.slice(index + 1).find((v) => ids.includes(v.id));
          ids.splice(anchor ? ids.indexOf(anchor.id) : ids.length, 0, item.id);
        });
      }
      return ids.flatMap((id) => {
        // An accepted deletion is not undone by an old widget snapshot.
        if (old.has(id) && !byId.has(id)) return [];
        return edits.has(id) ? [edits.get(id)!(byId.get(id))] : [byId.get(id)];
      }) as T;
    };
  }
  if (record(before) && record(after) && before.type === after.type) {
    const removed = Object.keys(before).filter((key) => !Object.hasOwn(after, key));
    const edits = Object.entries(after).filter(([key, value]) => !equal(before[key], value))
      .map(([key, value]) => [key, part(before[key], value, key)] as const);
    return (accepted) => {
      // An edit made in one variant has nothing to stand on in another: where
      // the switch to it was never stored, it brings the variant along.
      const result: RecordValue = { ...(record(accepted) && accepted.type === before.type ? accepted : before) };
      for (const key of removed) delete result[key];
      for (const [key, apply] of edits) result[key] = apply(result[key]);
      return result as T;
    };
  }
  return () => after;
}

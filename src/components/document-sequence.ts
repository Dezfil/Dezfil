import { editHeaders } from "@/lib/edit-basis";
import { CHANGED, haltMessage, partAt, saysMore, STALE_MESSAGE, type Halt } from "./document-states/halt";
import { SaveWatch } from "./save-again";

export { STALE_MESSAGE };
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

/** What a refused write says of the document. It moved on; or something the
 * write names is not there (the document, a part of it, or what the write
 * was to use); or it is no longer the person's to change (made a Viewer, or
 * its owner deactivated). Later writes would meet the same refusal. A change
 * to the publication is refused to an editor whose editing stands, so its
 * refusal says nothing about the editor's access; a read that finds nothing
 * is not a refused write. */
function haltIn(status: number, code: unknown, method: string, path: string, body: unknown): Halt | null {
  if (status === 409 && code === "stale_revision") return { kind: "changed", part: partAt(path) };
  if (method === "GET" || changesPublication(path, body)) return null;
  if (status === 404 && code === "not_found") return { kind: "missing", part: partAt(path) };
  return status === 403 && code === "forbidden" ? { kind: "ended" } : null;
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
  /** Why nothing more is sent; null while the document takes changes. */
  halted: Halt | null = null;
  get stale() { return this.halted !== null; }
  /** Whether the person can no longer edit the document, or no longer reach
   * it: reading it again in place cannot recover that. */
  get accessLost() { return this.halted?.kind === "ended" || this.halted?.kind === "gone"; }
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.stale;
  why = () => this.halted;
  /** The version of the document the editor stands on. */
  accepted = () => this.revision;
  /** What the halted editor says, and so every refusal after the halt. */
  get haltMessage() { return haltMessage(this.halted); }
  /** Set where an undo, a redo or a run was refused by the halt: it changed
   * nothing, so no change of the person's is left unsaved by it. */
  haltedStep: "undo" | "redo" | "run" | null = null;
  /** The undo or redo whose turn it is, where that is made of ordinary
   * changes: a halt met in this turn is that step's, and one that comes
   * later is not. */
  private taking: "undo" | "redo" | null = null;
  /** Nothing more is sent. What is learned of the reason afterwards replaces
   * it where it says more. */
  halt(why: Halt = CHANGED, step: DocumentSequence["haltedStep"] = null) {
    if (!saysMore(why, this.halted)) return;
    if (!this.halted) this.haltedStep = step ?? this.taking;
    this.halted = why; this.listeners.forEach((listener) => listener());
  }
  /** Refused work keeps its old basis until an explicit discard installs a
   * new editor. A stale revision halts the sequence, and so does a write
   * refused because access has ended or what it names is not there. */
  async observe(response: Response, method = "GET", path = "", sent?: unknown, step: DocumentSequence["haltedStep"] = null) {
    if (response.status === 409 || response.status === 403 || response.status === 404) {
      const body = await response.clone().json().catch(() => null);
      const why = haltIn(response.status, body?.error?.code, method, path, sent);
      if (why) this.halt(why, step);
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
  /** `step` names the undo or redo that this work is a part of. */
  enqueue<T>(work: () => Promise<T>, kind: "edit" | "step" = "edit", step: "undo" | "redo" | null = null): Promise<T> {
    const execute = () => {
      if (this.closed) return Promise.reject<T>(new Error("This editor is closed."));
      this.taking = step;
      try { return work(); } catch (error) { return Promise.reject<T>(error); }
    };
    const edits = kind === "edit" ? 1 : 0;
    this.waiting++; this.edits += edits;
    const result = this.tail ? this.tail.then(execute) : execute();
    const settled = result.finally(() => { this.waiting--; this.edits -= edits; this.taking = null; if (this.tail === tail) this.tail = null; });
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

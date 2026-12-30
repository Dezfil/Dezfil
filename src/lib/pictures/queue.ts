import { isStorageExhausted } from "@/lib/system/storage-errors";
import { readStorageState } from "@/lib/system/storage-state";
import { storageWritersState } from "@/lib/system/storage-fence";
import { EvaluationCancelled } from "@/lib/api/errors";
import type { Database } from "better-sqlite3";
import { listPictureStates, settlePicture, type PictureState } from "./state";
import { PictureRenderError } from "./card";
/** The longest that pictures yield without a break: then one is begun all the
 * same, so that a map whose readers never stop does not keep every card old. */
const LONGEST_YIELD_MS = 5 * 60_000;
export interface PictureQueueOptions {
  db: Database;
  now(): number;
  available(): boolean;
  building(mapId: string): boolean;
  /** Whether a map cannot be drawn whole for a reason that no attempt
   * changes. Its row waits as it is: nothing is tried, nothing fails, and
   * the picture it has stays served. */
  held(mapId: string): boolean;
  /** Whether something else needs the memory that a picture would take now.
   * None is begun meanwhile, and every row waits as it is; one under way
   * goes on. */
  yields(): boolean;
  capacity(): number;
  run(state: PictureState): Promise<void>;
  /** Told of each attempt that ends failed, after the row records it,
   * with the request's failures so far; the attempt holds its slot until
   * this settles. */
  failed?(state: PictureState, attemptCount: number): Promise<void> | void;
}
/** Pending work is derived from rows; only admitted attempts occupy memory. */
export class PictureQueue {
  private running = new Map<string, Promise<void>>();
  /** Since when a picture that is due has yielded, without a break. */
  private yieldedSince: number | null = null;
  constructor(private readonly options: PictureQueueOptions) {}
  tick(): void {
    if (readStorageState().full || storageWritersState().fenced) return;
    const o = this.options, now = o.now(), yields = o.yields();
    if (!yields) this.yieldedSince = null;
    for (const state of listPictureStates(o.db)) {
      if ((state.state === "current" || state.state === "unsupported") || this.running.has(state.mapId)) continue;
      if (!o.available()) {
        if (state.state !== "unavailable") settlePicture(state.mapId, state.requestedGeneration, { state: "unavailable" }, o.db);
        continue;
      }
      if (state.state === "unavailable") {
        settlePicture(state.mapId, state.requestedGeneration, { state: "waiting", nextAttemptAt: now }, o.db);
        state.nextAttemptAt = now;
      }
      if (state.nextAttemptAt > now || o.building(state.mapId) || o.held(state.mapId)) continue;
      if (this.running.size >= o.capacity()) break;
      const active = o.db.prepare("SELECT 1 FROM maps m JOIN accounts a ON a.id = m.owner_id WHERE m.id = ? AND a.status = 'active'").get(state.mapId);
      if (!active) continue;
      if (yields) {
        this.yieldedSince ??= now;
        if (now - this.yieldedSince < LONGEST_YIELD_MS) break;
        // This one, and the next after as long again.
        this.yieldedSince = now;
      }
      const work = o.run(state).catch(error => {
        if (isStorageExhausted(error) || (error && typeof error === "object" && "code" in error && error.code === "storage_full")) {
          try { settlePicture(state.mapId, state.requestedGeneration, { state: "waiting", nextAttemptAt: o.now() + 30_000 }, o.db); }
          catch (failure) { if (!isStorageExhausted(failure)) throw failure; }
          return;
        }
        if (error instanceof EvaluationCancelled) {
          settlePicture(state.mapId, state.requestedGeneration, { state: "waiting", nextAttemptAt: o.now() }, o.db);
          return;
        }
        const unavailable = error && typeof error === "object" && "code" in error && error.code === "render_unavailable";
        const attemptCount = state.attemptCount + 1;
        const outcome = unavailable ? "unavailable" : error instanceof PictureRenderError ? error.state : "failed";
        const settled = settlePicture(state.mapId, state.requestedGeneration, outcome === "unavailable" ? { state: "unavailable" } : {
          state: outcome,
          attemptCount,
          nextAttemptAt: o.now() + (attemptCount === 1 ? 0 : attemptCount === 2 ? 60000 : attemptCount === 3 ? 600000 : 3600000),
        }, o.db);
        if (settled && outcome === "failed") return o.failed?.(state, attemptCount);
      }).finally(() => { this.running.delete(state.mapId); });
      this.running.set(state.mapId, work);
    }
  }
  /** Whether a picture could be begun now, if only there were a place for it:
   * whatever goes after the maps' pictures waits meanwhile. */
  get due(): boolean {
    const o = this.options, now = o.now();
    return o.available() && listPictureStates(o.db).some(({ mapId, state, nextAttemptAt }) =>
      state !== "current" && state !== "unsupported" && !this.running.has(mapId) && nextAttemptAt <= now && !o.building(mapId) && !o.held(mapId) &&
      !!o.db.prepare("SELECT 1 FROM maps m JOIN accounts a ON a.id = m.owner_id WHERE m.id = ? AND a.status = 'active'").get(mapId));
  }
  async drain(): Promise<void> { await Promise.all([...this.running.values()]); }
  get busy(): boolean { return this.running.size > 0; }
  /** Independent populated-store observation for the erasure proof. */
  runningIdsForTests(): string[] { return [...this.running.keys()]; }
}

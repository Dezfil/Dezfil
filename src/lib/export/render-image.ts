import { StorageWriter } from "@/lib/system/storage-fence";
import { admitResourceWork, inDeletionWork, registerRenderDeletionWork } from "@/lib/auth/account-deletion-work";
import { pictureMeasure } from "@/lib/pictures/measurement";
import { drainAccountRenders } from "./render-work";
import { trackRenderWork } from "./render-work";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { ApiError, EvaluationCancelled } from "@/lib/api/errors";
import { imageryHostOf, imageryHostRefused } from "@/lib/basemap-satellite-tiles";
import { limits } from "@/lib/limits";
import { onCommittedSettings } from "@/lib/settings/state";
import { renderRequestBoundMs, type RequestRule } from "./render-stall";
import { driveLaunches, driveRender, renderTimeout, type RenderBudget, type RenderImageResult } from "./render-drive";
import { RENDER_CHECK_DEFINITION, RENDER_CHECK_PATH } from "./render-check";
import { EGRESS_REFUSAL, type RenderDriver } from "./render-driver";
export type { RenderBrowser, RenderDriver } from "./render-driver";
export type { RenderImageResult } from "./render-drive";
import type { ExportImageDefinition } from "./image-definition";
import type { PictureRenderRequest } from "./picture-encode";

/**
 * The server image renderer: drive a headless browser at the bare render
 * route and screenshot the settled composition. Bounded and honest — a
 * documented budget spans queue wait through response, a documented
 * concurrency cap holds software-GL pressure, and caller departure,
 * timeout, and crash each kill the browser process and release the slot.
 * Every failure is a documented coded error; health is never touched.
 * The drive itself, from a held slot to the screenshot, is
 * `render-drive.ts`.
 */

// ---- the slot queue (documented cap; budget covers the wait) ----

interface Waiter { start: () => boolean; background: boolean; }

const slotKey = Symbol.for("dezfil.image-lane");
const shared = process as typeof process & { [slotKey]?: { active: number; background: number; interrupts: (() => void)[]; giveWay: (() => void) | null; waiters: Waiter[] } };
const slots = shared[slotKey] ??= { active: 0, background: 0, interrupts: [] as (() => void)[], giveWay: null as (() => void) | null, waiters: [] as Waiter[] };
const { waiters } = slots;

function pumpSlots(): void {
  while (slots.active < limits.exportRenderConcurrency && waiters.length) {
    const foreground = waiters.findIndex(waiter => !waiter.background);
    if (foreground < 0 && slots.background >= Math.max(1, limits.exportRenderConcurrency - 1)) break;
    const waiter = waiters.splice(foreground < 0 ? 0 : foreground, 1)[0];
    if (waiter.start()) { slots.active += 1; if (waiter.background) slots.background += 1; }
  }
}
onCommittedSettings("image-lane", pumpSlots);

function releaseSlot(background = false, interrupt?: () => void): void {
  if (interrupt) slots.interrupts.splice(slots.interrupts.indexOf(interrupt), 1);
  slots.active -= 1;
  if (background) slots.background -= 1;
  pumpSlots();
}

function acquireSlot(deadline: number, signal: AbortSignal | undefined, budget: RenderBudget, background = false, interrupt?: () => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const leave = (error: unknown) => {
      const i = waiters.indexOf(waiter);
      if (i >= 0) waiters.splice(i, 1);
      cleanup(); reject(error);
    };
    const waiter: Waiter = { background, start: () => {
      // A commit or release can pump before an expired waiter's timer fires.
      if (signal?.aborted) { leave(new EvaluationCancelled()); return false; }
      if (!background && Date.now() >= deadline) { leave(renderTimeout(budget)); return false; }
      cleanup();
      if (interrupt) slots.interrupts.push(interrupt);
      resolve(); return true;
    } };
    const timer = background ? undefined : setTimeout(() => leave(renderTimeout(budget)), Math.max(deadline - Date.now(), 1));
    const onAbort = () => leave(new EvaluationCancelled());
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) { onAbort(); return; }
    waiters.push(waiter);
    // A table's picture goes after every other image, one under way too.
    slots.giveWay?.();
    if (!background && limits.exportRenderConcurrency === 1) for (const stop of slots.interrupts) stop();
    pumpSlots();
  });
}

/** Take a slot now, when one is free and no image waits for one; never
 * queue. Whoever takes one releases it. */
function takeSlotNow(): boolean {
  if (waiters.some(waiter => !waiter.background) || slots.active >= limits.exportRenderConcurrency) return false;
  slots.active += 1;
  return true;
}

/** A step before the queue, held to the same budget and caller. */
function withinBudget<T>(step: Promise<T>, deadline: number, signal: AbortSignal | undefined, budget: RenderBudget): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); };
    const onAbort = () => { done(); reject(new EvaluationCancelled()); };
    const timer = setTimeout(() => { done(); reject(renderTimeout(budget)); }, Math.max(deadline - Date.now(), 1));
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) { onAbort(); return; }
    step.then((value) => { done(); resolve(value); }, (error: unknown) => { done(); reject(error); });
  });
}

export interface RenderImageInput {
  mapId: string;
  /** Background pictures reserve foreground capacity and budget only held slots. */
  background?: boolean;
  /** Internal work may renew its credential once queue wait has ended. */
  admitted?: () => void;
  definition: ExportImageDefinition;
  /** A map picture's frame and kept sizes; only the picture service
   * passes one. */
  picture?: PictureRenderRequest;
  baseUrl: string;
  credential: string;
  signal?: AbortSignal;
  /** Injected by unit tests; the real driver otherwise. */
  driver?: RenderDriver;
  /** A per-call budget in milliseconds: the assistant's
   * check bounds its own wait; absent, the export's documented budget. */
  budgetMs?: number;
  /** How a stalled outside request is bounded under that budget; absent,
   * a third of it (render-stall.ts). */
  requestRule?: RequestRule;
  /** What must still hold at every phase besides the account's activity:
   * the product's callers pass the map's reach (render-standing.ts). */
  standing?: () => void;
}

/** Render one map to PNG under the documented bounds. */
export function renderMapImage(scope: AccountScope, input: RenderImageInput): Promise<RenderImageResult> {
  const accountId = requireAccountScope(scope);
  const lease = admitResourceWork(scope, [{ table: "maps", id: input.mapId }]);
  let writer: StorageWriter;
  try { writer = new StorageWriter(); } catch (error) { lease.release(); throw error; }
  input = { ...input, signal: AbortSignal.any([writer.signal, ...(input.signal ? [input.signal] : [])]) };
  const unregister = registerRenderDeletionWork(input.credential, lease);
  const rendering = trackRenderWork(accountId, inDeletionWork(lease, () => performRenderMapImage(scope, input)));
  return rendering.then(result => { writer.assertCanCommit(); lease.assertCommit(); return result; }, error => { writer.assertCanCommit(); throw error; }).finally(() => {
    // A timed-out response can precede browser launch/render/close settlement.
    void drainAccountRenders(accountId).finally(() => { unregister(); lease.release(); writer.close(); });
  });
}

async function performRenderMapImage(
  scope: AccountScope,
  input: RenderImageInput,
): Promise<RenderImageResult> {
  // Asked again at every phase: before the imagery's check and the queue,
  // after the slot, after the launch and after the render.
  const stand = () => { requireAccountScope(scope); input.standing?.(); };
  stand();
  const budget: RenderBudget = { timeoutMs: input.budgetMs ?? limits.exportRenderTimeoutMs, check: input.budgetMs !== undefined };
  const requestBoundMs = renderRequestBoundMs(input.budgetMs, input.requestRule);
  let deadline = Date.now() + budget.timeoutMs;
  const background = input.background ?? false;
  const interruption = new AbortController();
  const interrupt = background ? () => {
    if (!interruption.signal.aborted) pictureMeasure({ kind: "interrupted", mapId: input.mapId });
    interruption.abort();
  } : undefined;
  const signal = background ? AbortSignal.any([interruption.signal, ...(input.signal ? [input.signal] : [])]) : input.signal;
  const release = () => {
    pictureMeasure({ kind: "released", mapId: input.mapId, background });
    releaseSlot(background, interrupt);
  };
  if (background) {
    await acquireSlot(deadline, signal, budget, true, interrupt);
    deadline = Date.now() + budget.timeoutMs;
    pictureMeasure({ kind: "admitted", mapId: input.mapId, background });
  }
  // Imagery is checked only for a map that draws it, so every other image
  // joins the queue at once.
  const imageryHost = imageryHostOf(input.mapId);
  try {
  if (imageryHost !== null) {
    if (await withinBudget(imageryHostRefused(imageryHost), deadline, signal, budget)) {
      throw new ApiError("render_failed", EGRESS_REFUSAL, 502);
    }
    stand();
  }
  } catch (error) { if (background) release(); throw error; }
  if (!background) {
    await acquireSlot(deadline, input.signal, budget);
    pictureMeasure({ kind: "admitted", mapId: input.mapId, background });
  }
  // A launch given up on at the budget may still be starting when the
  // export answers: the slot stays held until it has ended.
  const late: { end: Promise<void> | null } = { end: null };
  try {
    input.admitted?.();
    return await driveRender({
      url: `${input.baseUrl}/render/${encodeURIComponent(input.mapId)}`,
      credential: input.credential,
      definition: input.definition,
      ...(input.picture ? { picture: input.picture } : {}),
      deadline,
      requestBoundMs,
      budget,
      signal,
      driver: input.driver,
      accountId: scope.accountId,
      stand,
      hold: (end) => { late.end = end; },
    });
  } finally {
    if (late.end) void late.end.then(release);
    else release();
  }
}

export interface CheckImageInput {
  baseUrl: string;
  credential: string;
  /** The account the browser's work is tracked against. */
  accountId: string;
  /** The hard stop: the browser is killed and the slot given back by then. */
  timeoutMs: number;
  signal?: AbortSignal;
  /** Injected by unit tests; the real driver otherwise. */
  driver?: RenderDriver;
}

/**
 * The image renderer's Test: one image of the render route's fixed check
 * picture, from no map or data, on a slot taken now. When every slot is
 * in use or an image already waits for one it answers busy at once and
 * launches nothing, so it never queues and never goes ahead of an image.
 * Its slot counts against Images at once like any image's, and an image
 * asked while it runs waits for it as it would behind any image, at most
 * its hard stop.
 */
export async function renderCheckImage(input: CheckImageInput): Promise<RenderImageResult | "busy"> {
  if (!takeSlotNow()) return "busy";
  try {
    return await driveRender({
      url: `${input.baseUrl}${RENDER_CHECK_PATH}`,
      credential: input.credential,
      definition: RENDER_CHECK_DEFINITION,
      deadline: Date.now() + input.timeoutMs,
      requestBoundMs: renderRequestBoundMs(input.timeoutMs),
      budget: { timeoutMs: input.timeoutMs, check: true },
      signal: input.signal,
      driver: input.driver,
      accountId: input.accountId,
      stand: () => {},
    });
  } finally {
    releaseSlot();
  }
}

export interface TableImageInput {
  /** The page that draws the table's picture. */
  url: string;
  credential: string;
  definition: ExportImageDefinition;
  picture: PictureRenderRequest;
  budgetMs: number;
  signal?: AbortSignal;
  /** What must still hold at every phase: the table and its owner. */
  standing: () => void;
  /** Injected by unit tests; the real driver otherwise. */
  driver?: RenderDriver;
}

/**
 * A table's small picture, which goes after every other image: it is begun
 * only while no image is drawn or waits, else it answers busy at once and
 * launches nothing, and it ends, cancelled, as soon as another asks for a
 * place. So there is never more than one, and it holds a background place, so
 * that a map's picture is not begun beside its closing browser.
 */
export async function renderTableImage(scope: AccountScope, input: TableImageInput): Promise<RenderImageResult | "busy"> {
  const accountId = requireAccountScope(scope);
  if (waiters.length > 0 || slots.active > 0) return "busy";
  const gaveWay = new AbortController();
  slots.active += 1; slots.background += 1; slots.giveWay = () => gaveWay.abort();
  try {
    return await trackRenderWork(accountId, driveRender({
      url: input.url,
      credential: input.credential,
      definition: input.definition,
      picture: input.picture,
      deadline: Date.now() + input.budgetMs,
      requestBoundMs: renderRequestBoundMs(input.budgetMs, "export"),
      budget: { timeoutMs: input.budgetMs, check: true },
      signal: AbortSignal.any([gaveWay.signal, ...(input.signal ? [input.signal] : [])]),
      driver: input.driver,
      accountId,
      stand: () => { requireAccountScope(scope); input.standing(); },
    }));
  } finally {
    slots.giveWay = null;
    releaseSlot(true);
  }
}

/** The images drawn now, and those that wait for a place. */
export function renderQueueState(): { active: number; waiting: number } {
  return { active: slots.active, waiting: waiters.length };
}

/** Test and measurement seam: physical launch attempts since the process
 * started, a failed one too (renders counted at the renderer, never
 * from successful results). */
export function renderStats(): { launches: number } {
  return { launches: driveLaunches() };
}

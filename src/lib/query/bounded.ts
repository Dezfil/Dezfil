import { currentTrustedOperation } from "@/lib/trusted-operation";
import { serverAdvice, settingRemedy } from "@/lib/settings/remedy";
import { inDelegatedDeletionWork, inDeletionWork } from "@/lib/auth/account-deletion-work";
import { authorityOf } from "./context";
import { admitEvaluationWork } from "./work-admission";
import { normalizeEngineError } from "./engine-message";
import { leaseStagingInputs, type StagingInput } from "./staging";
import { requireDatasetScope, type DatasetScope } from "./access";
import type { DuckDBConnection } from "@duckdb/node-api";
import { connectQueryInstance } from "@/lib/duckdb";
import { limits } from "@/lib/limits";
import { ApiError, EvaluationCancelled } from "@/lib/api/errors";
import { registerTableViews } from "./views";
import { trackInflight } from "./inflight";
import { statementPlaces } from "./statement-places";
import { isEngineEnded, type RemoteConnection } from "@/lib/engine/remote";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { pinBindings, type BindingSnapshot } from "./binding-snapshot";
import { foldEvaluation, openCollections } from "./evaluation-inputs";

// The boundary's callers import the cancellation from here; it lives with
// the API errors so the response mapping stays cycle-free.
export { EvaluationCancelled };

/**
 * The bounded-evaluation boundary: the one door to the hardened instance
 * for user SQL. Every evaluation gets a wall-clock budget covering the
 * whole thing — connection acquisition (the first caller after boot pays
 * for instance creation), the connection-local view registration, and the engine
 * statements — and reaching the budget genuinely interrupts the engine on
 * the evaluation's own connection, which is never shared. The caller's
 * departure (an aborted request) cancels the same way, silently.
 *
 * An abandoned registration is interrupted until it settles: its per-table
 * error handling degrades that one pass (see query/views), the next
 * evaluation re-registers. The connection is released only once the
 * abandoned work settles. Engine statements are bounded by interruption,
 * re-fired on an interval so a deadline that lands between two statements
 * still stops the next one. A statement that does not look at the interrupt
 * is ended with the engine's process, which nothing else lives in; the next
 * evaluation starts another. An evaluation that was under way in it without
 * being the cause is run again, once, where its work allows that.
 */

/** How often the interrupt re-fires once a budget is exhausted, so work
 * started just after the deadline cannot slip past a one-shot signal. */
const REINTERRUPT_MS = 250;
/** How long an interrupted statement may take to stop before the engine's
 * process is ended with it. */
const STOP_GRACE_MS = 2_000;

export interface EvaluationOptions {
  /** Authority retained by this evaluation, independent of a visitor. */
  scope: DatasetScope;
  /** Opaque inputs held only by the provider job that prepared them. */
  inputs?: readonly StagingInput[];
  /** The caller's departure; aborting cancels the evaluation silently. */
  signal?: AbortSignal;
  /** Budget override for the lanes with their own documented bound (the
   * tile build). Everything else takes the configured query timeout. */
  budgetMs?: number;
  /** Error override to pair with `budgetMs` — the lane's own coded error. */
  timeoutError?: () => ApiError;
  /** The work only reads, and leaves nothing outside itself that a second
   * run would meet: it may be run again when another query ended the engine.
   * Work that writes a file never is. */
  again?: boolean;
  /** Materialization opts into one catalog snapshot for all its statements. */
  pinBindings?: boolean;
  /** The work writes a file that whoever stops it removes. A stop then begins
   * the same short grace as the time limit does, and the evaluation settles
   * only once nothing writes any more. */
  stopEnds?: boolean;
}

/**
 * Per-evaluation state the boundary exposes to its callback. Inner
 * degradation catches (the widget loop) ask `interrupted()` instead of
 * sniffing error text, which user data can forge — a value literally
 * containing "interrupt" must stay an ordinary per-item error.
 */
export interface EvaluationBounds {
  /** True once the boundary has interrupted this evaluation — its budget
   * fired or its caller left — or its engine has ended. Whatever error
   * surfaced after that is the boundary's outcome, not the statement's. */
  interrupted(): boolean;
  /** Present only when this evaluation requested pinned bindings. */
  bindings?: BindingSnapshot;
}

/**
 * True when the engine refused an allocation over the configured memory
 * budget. Anchored to the engine's own error prefix so user data quoting
 * the phrase cannot forge it. Inner degradation catches rethrow it raw,
 * and the boundary maps it to the coded error.
 */
export function isOutOfMemory(error: unknown): boolean {
  return error instanceof Error && /^out of memory error/i.test(error.message);
}

/**
 * True for outcomes the boundary has already ruled on — a timeout, the
 * memory budget, or a cancellation. For degradation catches sitting
 * *above* a nested bounded evaluation (fill and elevation fallbacks): a
 * genuine compute failure may degrade, but these must propagate.
 */
export function isBoundedOutcome(error: unknown): boolean {
  return (
    error instanceof EvaluationCancelled ||
    (error instanceof ApiError &&
      (error.code === "query_timeout" ||
        error.code === "query_engine_ended" ||
        error.code === "query_memory_exceeded"))
  );
}

/** Whether an error says what is wrong with the work that was asked for,
 * rather than that the asking did not finish. Only then is it known that the
 * same work would be refused again. */
export function isRefusal(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status < 500 && !isBoundedOutcome(error);
}

function defaultTimeoutError(budgetMs: number): ApiError {
  return new ApiError(
    "query_timeout",
    `The query exceeded the ${Math.round(
      budgetMs / 1000,
    )}s timeout. Narrow it down. ${settingRemedy("queryTimeoutS")}`,
    422,
  );
}

function memoryError(): ApiError {
  return new ApiError(
    "query_memory_exceeded",
    `The query exceeded the ${Math.round(
      limits.queryMemoryMb,
    )} MB memory budget shared by all queries. Narrow it down, or ${serverAdvice("raise DEZFIL_QUERY_MEMORY_MB")}.`,
    400,
  );
}

export function boundedEvaluation<T>(
  fn: (conn: DuckDBConnection, bounds: EvaluationBounds) => Promise<T>,
  options: EvaluationOptions,
): Promise<T> {
  // Registered as an in-flight reader: artifact retirement waits for
  // evaluations that may have bound a replaced artifact's path.
  return trackInflight(inDelegatedDeletionWork(authorityOf(options.scope), () => runAgainAfterAnother(fn, options)));
}

/** How an evaluation's engine ended under it. */
class EngineEndedUnder extends ApiError {
  /** `early`: before it gave this evaluation a connection. */
  constructor(readonly fault: NonNullable<RemoteConnection["fault"]>, readonly early = false) { super("query_engine_ended", ERROR_CATALOGUE.query_engine_ended, 500); }
}
/** The part a failed evaluation had in its engine's ending, or null where the
 * failure is another. */
export const partInEnding = (error: unknown) => error instanceof EngineEndedUnder ? error.fault : null;

/** Every evaluation under way, whichever server bundle runs it. Those that
 * may not be run again would lose their work with the engine's process. */
const openKey = Symbol.for("dezfil.query-open");
const openHost = process as typeof process & { [openKey]?: Set<{ readonly again: boolean }> };
const open = openHost[openKey] ??= new Set();

/** The end of the line of those that are run again one after another: one line
 * for the one engine, whichever server bundle asks. */
const lineKey = Symbol.for("dezfil.query-again-line");
const lineHost = process as typeof process & { [lineKey]?: Promise<unknown> };

/** Those that may have ended the engine are run again one at a time, so that
 * the one that did meets none of the others a second time. Nobody waits for
 * its turn past `until`, or after its caller has left. */
async function inTurn<T>(work: () => Promise<T>, options: EvaluationOptions, ended: EngineEndedUnder, until: number): Promise<T> {
  const before = lineHost[lineKey] ?? Promise.resolve(), mine = Promise.withResolvers<void>();
  lineHost[lineKey] = before.then(() => mine.promise);
  let timer: ReturnType<typeof setTimeout> | undefined, leave: (() => void) | undefined;
  try {
    await Promise.race([before, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(ended), Math.max(until - performance.now(), 0));
      leave = () => reject(new EvaluationCancelled());
      options.signal?.addEventListener("abort", leave, { once: true });
      if (options.signal?.aborted) leave();
    })]);
    return await work();
  } finally {
    clearTimeout(timer); mine.resolve();
    if (leave) options.signal?.removeEventListener("abort", leave);
  }
}

/** An evaluation that lost its engine through no fault it is known to have
 * had is run again. One that had no call under way cannot be the cause, and
 * is run again as often as that happens to it, but once where the engine did
 * not even give it a connection: that one may never start. One that may be
 * the cause is run again once, in its turn. One that was alone at it, or may be the cause
 * a second time, says so. No run begins later than two of its time limits
 * after the first, so an answer takes three at most. */
async function runAgainAfterAnother<T>(
  fn: (conn: DuckDBConnection, bounds: EvaluationBounds) => Promise<T>,
  options: EvaluationOptions,
): Promise<T> {
  const until = performance.now() + 2 * (options.budgetMs ?? limits.queryTimeoutMs);
  let suspect = false, early = false;
  const run = async (): Promise<T> => {
    for (;;) {
      try { return await runBoundedEvaluation(fn, options); }
      catch (error) {
        if (!(error instanceof EngineEndedUnder) || !options.again || error.fault === "alone" || performance.now() >= until) throw error;
        if (error.early ? early : error.fault === "among" && suspect) throw error;
        early ||= error.early;
        if (error.fault === "beside") continue;
        suspect = true;
        return inTurn(run, options, error, until);
      }
    }
  };
  return run();
}

async function runBoundedEvaluation<T>(
  fn: (conn: DuckDBConnection, bounds: EvaluationBounds) => Promise<T>,
  options: EvaluationOptions,
): Promise<T> {
  const { scope } = options ?? {};
  // A preparation read retains its own query budget inside the admitted lifetime.
  const parent = currentTrustedOperation();
  const signal = parent?.signal ?? options?.signal;
  parent?.assertCanCommit();
  requireDatasetScope(scope);
  if (signal?.aborted) throw new EvaluationCancelled();
  // Whatever this evaluation binds is evidence for the artifacts being
  // assembled where it was started.
  const collections = openCollections();

  const budgetMs = options.budgetMs ?? limits.queryTimeoutMs;
  const timeoutError = (): ApiError =>
    options.timeoutError ? options.timeoutError() : defaultTimeoutError(budgetMs);
  const deadline = Date.now() + budgetMs;

  // Acquisition joins the bound: the first evaluation after boot (or a
  // reset) pays for instance creation and extension loading here, and a
  // stall in that must not outlive the budget or the caller. An abandoned
  // acquisition releases its connection whenever it finally arrives.
  const staging = leaseStagingInputs(scope, options.inputs);
  const admission = admitEvaluationWork(scope);
  const own = { again: options.again === true };
  open.add(own);
  const connecting = connectQueryInstance();
  connecting.catch(() => {});
  const conn = await new Promise<RemoteConnection>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(timeoutError()),
      Math.max(deadline - Date.now(), 1),
    );
    const onAbort = () => reject(new EvaluationCancelled());
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    connecting.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    });
  }).catch(async (error: unknown) => {
    open.delete(own);
    staging.release();
    const drained = connecting.then((late) => late.disconnectSync()).catch(() => {}).finally(() => admission.release());
    if (parent) await drained;
    // An engine that ended between its start and this connection, or as it
    // was asked for one: this evaluation had no statement in it.
    throw isEngineEnded(error) ? new EngineEndedUnder("beside", true) : error;
  });

  // A statement that has run through the whole grace has not looked at the
  // interrupt. One that only began late in it gets the grace as well. Before
  // its time limit, a stopped one waits for those beside it whose work would
  // be lost with the engine; at the limit it waits for nobody.
  let overdue: ReturnType<typeof setTimeout> | undefined;
  const judge = (after: number) => {
    clearTimeout(overdue);
    overdue = setTimeout(() => {
      const ran = statementPlaces().running(conn) ?? 0, late = Date.now() >= deadline + STOP_GRACE_MS;
      if (ran < STOP_GRACE_MS) judge(STOP_GRACE_MS - ran);
      else if (!late && [...open].some((one) => one !== own && !one.again)) judge(REINTERRUPT_MS);
      else conn.endEngine(late ? "a statement did not stop at its time limit" : "a statement did not stop when it was told to");
    }, after);
    overdue.unref();
  };
  judge(Math.max(deadline - Date.now(), 0) + STOP_GRACE_MS);
  const onStop = () => judge(STOP_GRACE_MS);
  if (options.stopEnds) signal?.addEventListener("abort", onStop, { once: true });
  const release = () => {
    open.delete(own);
    clearTimeout(overdue);
    signal?.removeEventListener("abort", onStop);
    conn.disconnectSync();
    staging.release();
    admission.release();
  };

  let deferDisconnect = false;
  try {
    // Preparation: mount only this scope’s local views, racing the budget
    // and the caller's departure. A genuine registration failure propagates
    // like it always has. The abandonment probe lets an interrupted pass
    // exit without affecting other connections (see query/views).
    let prepAbandoned = false;
    let bindings: BindingSnapshot | undefined;
    const registration = registerTableViews(scope, conn, () => prepAbandoned,
      async (registered) => {
        await staging.mount(conn, () => prepAbandoned);
        if (options.pinBindings) bindings = await pinBindings(conn, registered);
      }, admission,
    );
    registration.catch(() => {});
    try {
      await new Promise<void>((resolve, reject) => {
        const prepTimer = setTimeout(
          () => reject(timeoutError()),
          Math.max(deadline - Date.now(), 1),
        );
        const onPrepAbort = () => reject(new EvaluationCancelled());
        signal?.addEventListener("abort", onPrepAbort, { once: true });
        // The caller may have left between the entry check and the listener
        // attach — a settled promise ignores the double reject.
        if (signal?.aborted) onPrepAbort();
        registration.then(resolve, reject).finally(() => {
          clearTimeout(prepTimer);
          signal?.removeEventListener("abort", onPrepAbort);
        });
      });
    } catch (error) {
      // Abandoned during mounting: interrupt whatever the
      // registration is doing on this connection until it settles — a
      // stuck statement must not hold the connection open — and
      // release the connection only then. The probe makes the interrupted
      // pass exit cleanly; the next evaluation re-registers.
      deferDisconnect = true;
      prepAbandoned = true;
      conn.interrupt();
      const drain = setInterval(() => conn.interrupt(), REINTERRUPT_MS);
      const drained = registration
        .finally(() => {
          clearInterval(drain);
          release();
        })
        .catch(() => {});
      // Owned preparation keeps its files until this native reader has drained.
      if (parent) await drained;
      throw conn.fault && !(error instanceof ApiError) && !(error instanceof EvaluationCancelled) ? new EngineEndedUnder(conn.fault) : error;
    }

    // Engine statements: interrupt on the evaluation's own connection.
    let timedOut = false;
    let cancelled = false;
    let repeater: ReturnType<typeof setInterval> | undefined;
    const startInterrupting = () => {
      conn.interrupt();
      repeater ??= setInterval(() => conn.interrupt(), REINTERRUPT_MS);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      startInterrupting();
    }, Math.max(deadline - Date.now(), 1));
    const onAbort = () => {
      cancelled = true;
      startInterrupting();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    // Same re-check as in preparation: a departure during the hand-off
    // between the two phases must not slip past its listener.
    if (signal?.aborted && !cancelled) onAbort();

    const bounds: EvaluationBounds = {
      interrupted: () => timedOut || cancelled || conn.fault !== null,
      ...(bindings ? { bindings } : {}),
    };

    try {
      requireDatasetScope(scope, undefined, admission);
      staging.assertLive();
      const result = await inDeletionWork(admission, () => fn(conn, bounds));
      staging.assertLive();
      requireDatasetScope(scope, undefined, admission);
      // The bound is wall-clock, not statements-only: a callback whose
      // engine work finished but whose tail (tile probes, archive reads)
      // outlived the budget or its caller does not return as a success.
      if (cancelled) throw new EvaluationCancelled();
      if (timedOut) throw timeoutError();
      // Work that carries on past a failed statement may have made less of
      // its answer than it would with an engine.
      if (conn.fault) throw new EngineEndedUnder(conn.fault);
      return result;
    } catch (error) {
      // Once we interrupted the connection, whatever surfaced is our doing —
      // attribute it to the interruption, never to the user's SQL.
      if (cancelled) throw new EvaluationCancelled();
      if (timedOut) throw timeoutError();
      if (conn.fault) throw new EngineEndedUnder(conn.fault);
      if (isOutOfMemory(error)) throw memoryError();
      throw normalizeEngineError(error);
    } finally {
      clearTimeout(timer);
      if (repeater) clearInterval(repeater);
      signal?.removeEventListener("abort", onAbort);
      foldEvaluation(collections, conn);
    }
  } finally {
    if (!deferDisconnect) release();
    if (options.stopEnds && conn.engine.ended) await conn.engine.whenGone;
  }
}

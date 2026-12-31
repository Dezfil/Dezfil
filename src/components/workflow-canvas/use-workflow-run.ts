"use client";

import { useEffect, useMemo, useState } from "react";
import { WorkflowDocument } from "./workflow-document";
import { editHeaders } from "@/lib/edit-basis";
import { readApiFailure, type ApiErrorBody } from "../api";
import { serverUnreachable } from "../failure-copy";
import type { EditOutcome } from "./use-recipe-edits";
import { HELD_REASON } from "@/lib/operations/held-back";
import { notSaved } from "./edit-drafts";
import { haltWhereGone } from "./run-not-found";
import { mergeRun, type WorkflowRun } from "./run-overlay";

/**
 * The workflow's runs, owned in one place: the newest hundred as the API
 * lists them, the run in flight discovered from that list or started
 * here, polled for as long as it lives — no more than two seconds between
 * completed reads, never abandoned by a timer — and every answer merged
 * into the list, so the tiles, the dock and the Messages log have one
 * live source. Every start goes through the pre-run barrier first: what
 * is typed lands, every canvas-origin change still in flight is awaited,
 * and a save that failed starts nothing. A wrong value that cannot be saved
 * is its own step's: that step is held back, never run with the settings
 * from before, and the others run.
 */

export type RunPhase = "idle" | "starting" | "running" | "cancelling" | "settling";

export interface RunPlan {
  /** A confirmation preview precedes the save barrier; a changed local basis must be planned again. */
  preview?: boolean;
  editRevision?: string;
  kind: "run_all" | "from_step";
  wide: boolean;
  members: string[];
  /** What becomes of each member, in the same order. */
  steps?: PlannedStep[];
  /** The steps this page held back when it asked. */
  heldBack?: string[];
  /** The version this page's own changes stood on when it asked. */
  basis?: string;
}

/** One member of a plan, as the server composed it. */
export interface PlannedStep {
  stepId: string;
  runs: boolean;
  /** It has a change that waits, and runs with it. */
  changed: boolean;
  /** The step whose result it needs, or a code; then `stoppedReason` says what is wrong. */
  stoppedBy: string | null;
  stoppedReason: string | null;
}

/** What a run is asked for. Every member but the first and `preview` is that
 * of the plan it was confirmed on, where there was one; `stopped` are the
 * steps the plan said do not run. */
export interface RunAsk { fromStepId?: string; members?: string[]; stopped?: string[]; editRevision?: string; preview?: boolean; heldBack?: string[]; basis?: string }

/** Why a plan could not be made. Planning starts nothing. */
export interface PlanRefusal { refused: string; code: string; retryable: boolean }

export type StartOutcome =
  | { kind: "started"; run: WorkflowRun }
  /** The API's refusal; `retryable` when a retry can succeed (the lane, a
   * server that failed). The caller that owns the refusal owns its Retry. A
   * start whose answer was lost is `unconfirmed_start`: it may be running, so
   * it is never offered again before somebody has looked. `own`: what changed
   * the plan is this page's own save. */
  | { kind: "refused"; code: string; message: string; retryable: boolean; own?: true }
  | { kind: "save_failed"; message: string }
  /** The caller let it go before it was sent. */
  | { kind: "let_go" }
  | { kind: "nothing_to_run" };

/** The caller's hand on a start that waits for the page's saves. */
export interface StartHold {
  /** Aborted, nothing is sent any more. */
  signal: AbortSignal;
  /** The start goes to the server now. */
  sent: () => void;
}

/** What the page could not do about its runs, and how to go on. */
export interface RunReadFailure {
  /** The run followed, the list of runs, what stands after a run, or a cancel. */
  of: "run" | "list" | "after" | "cancel";
  message: string;
  /** No answer came at all, so the message knows no more than that. */
  unanswered: boolean;
  retry: () => void;
}

export interface WorkflowRunState {
  runs: WorkflowRun[];
  /** The run in flight, or the run whose outcome is still being shown. */
  active: WorkflowRun | null;
  phase: RunPhase;
  /** The last run to end, until the next starts: the outcome line's. */
  ended: WorkflowRun | null;
  /** A read that could not be made: the last state stays, Retry resumes. */
  readFailure: RunReadFailure | null;
  /** Whether the overlay is still worn: until the post-run reads land. */
  overlaid: boolean;
  /** The steps a press on Run has asked for, until the server has answered
   * it; "all" while nobody knows yet which they are. */
  asked?: readonly string[] | "all" | null;
  /** The step whose run waits for the page's last change with no question
   * open to say so; "all" for a run of more than one. */
  waits?: string | null;
}

export interface WorkflowRunner {
  state: WorkflowRunState;
  plan: (fromStepId?: string, preview?: boolean) => Promise<RunPlan | PlanRefusal>;
  start: (request: RunAsk, hold?: StartHold) => Promise<StartOutcome>;
  runNode: (stepId: string) => Promise<StartOutcome>;
  /** Lets the run go that `state.waits` tells of: none comes. */
  letGo: () => void;
  cancel: () => Promise<void>;
  /** Whether a member of the run in flight has not settled. */
  unsettled: (stepId: string) => boolean;
  /** The panel's flush, registered while it is open: what is typed lands first. */
  setFlush: (flush: (() => Promise<EditOutcome | null>) | null) => void;
  /** Land what the open panel holds, now (a copy reads what the panel shows). */
  flushPanel: () => Promise<EditOutcome | null>;
  /** The open panel's draft as it stands, registered while it is open: the values a copy carries. */
  setDraft: (read: (() => PanelDraft | null) | null) => void;
  panelDraft: () => PanelDraft | null;
  /** Re-read the runs and adopt one in flight: a run something else
   * started (an assistant action resolved here). Whether they were read. */
  observe: () => Promise<boolean>;
}

/** What the panel shows for editing: its values, or why they cannot be saved as they stand. */
export interface PanelDraft {
  values: Record<string, unknown>;
  invalid: string | null;
}

interface Ports {
  /** Every canvas-origin change still in flight, awaited before a start;
   * answers the last one refused or failed, so nothing starts over it. */
  settle: () => Promise<EditOutcome | null>;
  /** The steps that hold a value nobody can save, each with what is wrong. */
  heldBack?: () => ReadonlyMap<string, string>;
  /** Re-read; true when the read landed. */
  onRecipeChanged: () => Promise<boolean>;
  onTablesChanged: () => Promise<boolean>;
  onRunSeen: (run: WorkflowRun) => void;
}

const POLL_MS = 1000;
const CHANGED_MEANWHILE = "The workflow changed just now, so nothing started. Run it again.";

const terminal = (run: WorkflowRun) => run.outcome !== null;

type Answer = { ok: true; body: unknown } | { ok: false; refused: ApiErrorBody["error"]; status: number } | { ok: false; failed: string };

async function call(path: string, init: RequestInit, action: string, request: typeof fetch = fetch): Promise<Answer> {
  let response: Response;
  try {
    response = await request(path, { ...init, headers: { "content-type": "application/json", ...Object.fromEntries(new Headers(init.headers)) }, cache: "no-store" });
  } catch {
    return { ok: false, failed: serverUnreachable(action) };
  }
  if (response.ok) {
    try { return { ok: true, body: response.status === 204 ? null : await response.json() }; }
    catch { return { ok: false, failed: "Couldn't read the response." }; }
  }
  return { ok: false, refused: await readApiFailure(response), status: response.status };
}

/** Whether asking again can help: the lane was full, or the server failed. */
const passing = (code: string) => code === "operation_queue_full" || code === "internal";

function refusalOf(result: Answer & { ok: false }): { code: string; message: string; retryable: boolean } {
  if ("failed" in result) return { code: "unreachable", message: result.failed, retryable: true };
  // An answer that is not the app's own says only that something in front of
  // it is busy; the server refused nothing.
  const code = result.refused.unread ? "unreachable" : result.refused.code;
  return { code, message: result.refused.message, retryable: code === "unreachable" || passing(code) };
}

/** Whether the request can have arrived all the same: the connection broke,
 * the answer broke, or what stands in front of the app gave up waiting. A
 * busy answer means that it was not taken. */
const answerLost = (result: Answer & { ok: false }) =>
  "failed" in result || (result.refused.unread === true && result.status !== 429 && result.status !== 503);

const readFailureOf = (of: RunReadFailure["of"], result: Answer & { ok: false }, retry: () => void): RunReadFailure =>
  ({ of, message: "failed" in result ? result.failed : result.refused.message, unanswered: "failed" in result, retry });

class Runner implements WorkflowRunner {
  state: WorkflowRunState = { runs: [], active: null, phase: "idle", ended: null, readFailure: null, overlaid: false };
  private generation = 0;
  private disposed = false;
  private lifetime = 0;
  private observation: AbortController | null = null;
  private wake: (() => void) | null = null;

  private beginObservation(): number {
    this.observation?.abort();
    this.wake?.();
    this.observation = new AbortController();
    return ++this.generation;
  }
  /** Open for its screen: every setup of the effect that owns it, whether
   * or not it reads, so a mount replayed by development's strict mode
   * (setup, cleanup, setup) leaves it working. A start begun before the
   * cleanup stays refused: the lifetime moved on. */
  activate = () => {
    this.disposed = false;
  };
  dispose = () => {
    this.disposed = true;
    ++this.lifetime;
    ++this.generation;
    this.observation?.abort();
    this.wake?.();
  };
  private wait(): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        if (this.wake === done) this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, POLL_MS);
      this.wake = done;
    });
  }
  private flush: (() => Promise<EditOutcome | null>) | null = null;
  private listeners = new Set<() => void>();

  private readonly document: WorkflowDocument;

  constructor(
    private readonly id: string,
    private ports: Ports,
    /** The document of the workflow's own page. A row of a list has none: no
     * page waits there, so no refusal stands, and the next press asks about the
     * workflow as it is then. */
    private readonly page?: WorkflowDocument,
  ) {
    this.document = page ?? new WorkflowDocument(id);
  }

  setPorts(ports: Ports) {
    this.ports = ports;
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private set(patch: Partial<WorkflowRunState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }
  setFlush = (flush: (() => Promise<EditOutcome | null>) | null) => {
    this.flush = flush;
  };
  flushPanel = (): Promise<EditOutcome | null> => (this.flush ? this.flush() : Promise.resolve(null));
  private draft: (() => PanelDraft | null) | null = null;
  setDraft = (read: (() => PanelDraft | null) | null) => {
    this.draft = read;
  };
  panelDraft = (): PanelDraft | null => (this.draft ? this.draft() : null);
  observe = async () => (await this.load()) !== undefined;
  unsettled = (stepId: string) => {
    const run = this.state.active;
    if (!run || terminal(run) || !this.state.overlaid) return false;
    const m = run.members.find((x) => x.stepId === stepId);
    return !!m && (m.state === "pending" || m.state === "running");
  };

  /** The runs list, and the run in flight found in it. Only the effect's
   * setup opens the runner: a read asked for after a real unmount reads
   * nothing and leaves it closed, so no later start goes through. Undefined
   * is a list nobody read. */
  load = async (): Promise<WorkflowRun | null | undefined> => {
    if (this.disposed) return undefined;
    const gen = this.beginObservation();
    const result = await call(`/api/recipes/${this.id}/runs`, { method: "GET", signal: this.observation?.signal }, "read the workflow's runs");
    if (gen !== this.generation) return undefined;
    if (!result.ok) {
      this.set({ readFailure: readFailureOf("list", result, () => { if (gen === this.generation) void this.load(); }) });
      return undefined;
    }
    const runs = (result.body as { runs: WorkflowRun[] }).runs;
    const active = runs.find((r) => !terminal(r)) ?? null;
    this.set({ runs, readFailure: null });
    if (active) {
      this.set({ active, phase: "running", overlaid: true, ended: null });
      this.ports.onRunSeen(active);
      void this.poll(active.id, gen);
    } else {
      // Re-observation cancels the previous poll. If that run finished
      // before this list arrived, this observation must settle it instead.
      const ended = runs.find((run) => run.id === this.state.active?.id && terminal(run));
      if (ended) {
        this.set({ active: ended, phase: "settling" });
        void this.settleAfter(ended, gen);
      }
    }
    return active;
  };

  /** Follow one run to its outcome, merging every answer; keep the overlay
   * until the post-run reads land. */
  private async poll(runId: string, gen: number) {
    let last: WorkflowRun | null = this.state.active;
    for (;;) {
      if (gen !== this.generation) return;
      const result = await call(`/api/recipes/${this.id}/runs/${runId}`, { method: "GET", signal: this.observation?.signal }, "read the run");
      if (gen !== this.generation) return;
      if (!result.ok) {
        this.set({ readFailure: readFailureOf("run", result, () => { if (gen === this.generation) void this.poll(runId, this.beginObservation()); }) });
        return;
      }
      const run = (result.body as { run: WorkflowRun }).run;
      const changed = !last || run.members.some((m, i) => {
        const was = last!.members[i];
        return !was || was.state !== m.state || was.attempt?.state !== m.attempt?.state;
      });
      const succeededNow = last
        ? run.members.some((m) => m.state === "succeeded" && last!.members.find((x) => x.stepId === m.stepId)?.state !== "succeeded")
        : run.members.some((m) => m.state === "succeeded");
      // A cancel that failed is still so when the run is read again.
      const { readFailure } = this.state;
      this.set({ runs: mergeRun(this.state.runs, run), active: run, readFailure: readFailure?.of === "cancel" && !terminal(run) ? readFailure : null });
      if (terminal(run)) {
        this.set({ phase: "settling" });
        await this.settleAfter(run, gen);
        return;
      }
      if (changed) {
        void this.ports.onRecipeChanged();
        if (succeededNow) void this.ports.onTablesChanged();
      }
      last = run;
      await this.wait();
    }
  }

  /** The tiles keep the run's words until the recipe and the tables say
   * what stands after it; a read that does not land keeps
   * the overlay and offers Retry. */
  private async settleAfter(run: WorkflowRun, gen: number) {
    const [recipe, tables] = await Promise.all([this.ports.onRecipeChanged(), this.ports.onTablesChanged()]);
    if (gen !== this.generation) return;
    if (!recipe || !tables) {
      this.set({
        readFailure: {
          of: "after",
          message: serverUnreachable("read the workflow after the run"),
          unanswered: true,
          retry: () => {
            if (gen !== this.generation) return;
            this.set({ readFailure: null });
            void this.settleAfter(run, this.generation);
          },
        },
      });
      return;
    }
    this.set({ phase: "idle", ended: run, active: null, overlaid: false, readFailure: null });
    await this.refreshList(gen);
  }

  private async refreshList(gen: number) {
    const result = await call(`/api/recipes/${this.id}/runs`, { method: "GET", signal: this.observation?.signal }, "read the workflow's runs");
    if (gen !== this.generation || !result.ok) return;
    this.set({ runs: (result.body as { runs: WorkflowRun[] }).runs });
  }

  /** The newest press, whose steps are the ones held. */
  private press = {};

  /** What a press on Run does, with its steps held still from the press on:
   * a form that is locked only by the answer cuts off what is typed until then.
   * A start that is let go lets them go too, though its save is still on its
   * way, and leaves those of a later press alone. */
  private async held<T>(asked: WorkflowRunState["asked"], work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const press = (this.press = {});
    const letGo = () => { if (this.press === press) this.set({ asked: null }); };
    signal?.addEventListener("abort", letGo, { once: true });
    this.set({ asked });
    try { return await work(); } finally { letGo(); }
  }

  private waiting: AbortController | null = null;
  letGo = () => this.waiting?.abort();

  /** A start that nobody was asked about, so no question over it says what it
   * waits for or lets it go: until it is sent, the page does. */
  private async unasked(of: string, work: (hold: StartHold) => Promise<StartOutcome>): Promise<StartOutcome> {
    // The last press is the one that counts.
    this.letGo();
    const own = (this.waiting = new AbortController());
    const over = () => {
      if (this.waiting !== own) return;
      this.waiting = null;
      this.set({ waits: null });
    };
    own.signal.addEventListener("abort", over, { once: true });
    this.set({ waits: of });
    try { return await work({ signal: own.signal, sent: over }); } finally { over(); }
  }

  plan = (fromStepId?: string, preview = false) => this.held(fromStepId ? [fromStepId] : "all", () => this.planned(fromStepId, preview));

  private planned = async (fromStepId: string | undefined, preview: boolean): Promise<RunPlan | PlanRefusal> => {
    if (!preview) {
      const blocked = await this.barrier();
      if (blocked) return { refused: `Couldn't save the change, so nothing started. ${blocked.message}`, code: "save_failed", retryable: false };
    }
    const wrong = fromStepId && this.heldBack().get(fromStepId);
    if (wrong) return { refused: `Couldn't save the change, so nothing started. ${wrong}`, code: "save_failed", retryable: false };
    const readPlan = async (): Promise<RunPlan | PlanRefusal> => {
      if (this.document.stale) return { refused: this.document.haltMessage, code: "stale_revision", retryable: false };
      const held = this.heldBack(), heldBack = [...held.keys()], basis = this.document.revision;
      const result = await call(`/api/recipes/${this.id}/runs`,
        { method: "POST", body: JSON.stringify({ plan: true, ...(fromStepId ? { fromStepId } : {}), ...(heldBack.length ? { heldBack } : {}) }) }, "plan the run", this.watched);
      if (!result.ok) {
        const { message, ...why } = refusalOf(result);
        return { refused: message, ...why };
      }
      const body = result.body as { plan: RunPlan & { refusal?: { code: string; message: string } | null }; editRevision?: string };
      const { refusal, ...plan } = body.plan;
      // The server only knows that a step was held back; what is wrong with
      // its value stands here.
      if (refusal) {
        const first = plan.steps?.find((step) => step.stoppedReason === HELD_REASON);
        return { refused: refusal.message.replace(HELD_REASON, () => notSaved(held.get(first?.stepId ?? ""))), code: refusal.code, retryable: false };
      }
      const steps = plan.steps?.map((step) => (!step.runs && held.has(step.stepId) ? { ...step, stoppedReason: notSaved(held.get(step.stepId)) } : step));
      return { ...plan, ...(steps ? { steps } : {}), heldBack, ...(basis ? { basis } : {}), ...(body.editRevision ? { editRevision: body.editRevision } : {}), ...(preview ? { preview: true } : {}) };
    };
    // The confirmation can be opened while a save waits or has failed.
    // Only starting consumes the barrier and the displayed revision.
    const plan = await (preview ? readPlan() : this.document.enqueue(readPlan, "step"));
    if ("refused" in plan) await this.lookFor(plan, fromStepId);
    return plan;
  };

  private heldBack = (): ReadonlyMap<string, string> => this.ports.heldBack?.() ?? new Map<string, string>();

  /** The pre-run barrier: what is typed lands, everything in flight is
   * awaited; a save that failed starts nothing. */
  private async barrier(): Promise<Extract<StartOutcome, { kind: "save_failed" }> | null> {
    if (this.document.stale) return { kind: "save_failed", message: this.document.haltMessage };
    if (this.flush) {
      const outcome = await this.flush();
      // What was refused is on record with its step, and is read below.
      if (outcome?.kind === "failed") return { kind: "save_failed", message: outcome.message };
    }
    // Everything else on the wire — an edit whose debounce already fired,
    // an add, a discard, a removal — and its answer.
    const rejected = await this.ports.settle();
    if (rejected && (rejected.kind === "refused" || rejected.kind === "failed")) return { kind: "save_failed", message: rejected.message };
    return null;
  }

  private adopt(run: WorkflowRun) {
    if (this.disposed) return;
    const gen = this.beginObservation();
    this.set({ active: run, phase: "running", overlaid: true, ended: null, runs: mergeRun(this.state.runs, run), readFailure: null });
    this.ports.onRunSeen(run);
    void this.ports.onRecipeChanged();
    void this.poll(run.id, gen);
  }

  /** Sends what asks for a run. Its refusal tells of the workflow what that of
   * a save does: that it has a newer version, or that it is no longer this
   * person's. What was not found is asked for afterwards. */
  private watched: typeof fetch = async (path, init) => {
    const response = await fetch(path, init);
    return this.page && response.status !== 404 ? this.page.observe(response, "POST", String(path), undefined, "run") : response;
  };
  /** The same for a start, which a halted workflow no longer sends. */
  private asks: typeof fetch = (path, init) =>
    this.document.stale ? Promise.resolve(this.document.refusal()) : this.watched(path, init);

  /** Before a refusal is told: whether it is the workflow that is not there. */
  private async lookFor(refusal: { code: string }, from?: string): Promise<void> {
    const { page } = this;
    if (page && refusal.code === "not_found") await page.enqueue(() => haltWhereGone(page, from), "step").catch(() => {});
  }

  private closedStart(lifetime: number): StartOutcome | null {
    return this.disposed || lifetime !== this.lifetime
      ? { kind: "refused", code: "screen_closed", message: "The workflow was closed before the action finished.", retryable: false }
      : null;
  }

  private async finishStart(result: Answer, lifetime: number, from?: string): Promise<StartOutcome> {
    const closed = this.closedStart(lifetime);
    if (closed) return closed;
    if (!result.ok) {
      if (answerLost(result)) {
        const run = await this.load();
        const closed = this.closedStart(lifetime);
        if (closed) return closed;
        if (run) return { kind: "started", run };
        this.set({ phase: this.state.active ? "running" : "idle" });
        return { kind: "refused", code: "unconfirmed_start", message: "Couldn’t confirm that the run started. It may be running.", retryable: false };
      }
      const refusal = refusalOf(result);
      await this.lookFor(refusal, from);
      this.set({ phase: this.state.active ? "running" : "idle" });
      // Where no page waits there is nothing to reload: the run is asked for
      // again, on the workflow as it is then.
      const anew = !this.page && refusal.code === "stale_revision" ? { code: "plan_changed", message: CHANGED_MEANWHILE } : {};
      return this.closedStart(lifetime) ?? { kind: "refused", ...refusal, ...anew };
    }
    const run = (result.body as { run: WorkflowRun }).run;
    this.adopt(run);
    return { kind: "started", run };
  }

  start = (request: RunAsk, asked?: StartHold): Promise<StartOutcome> => {
    const go = (hold: StartHold) => this.held(
      request.members?.filter((id) => !request.stopped?.includes(id)) ?? (request.fromStepId ? [request.fromStepId] : "all"),
      () => this.startRun(request, hold),
      hold.signal,
    );
    return asked ? go(asked) : this.unasked(request.fromStepId ?? (request.members?.length === 1 ? request.members[0] : "all"), go);
  };

  private startRun = async (request: RunAsk, hold: StartHold): Promise<StartOutcome> => {
    const lifetime = this.lifetime;
    const beforeSaving = this.document.revision;
    const blocked = await this.barrier();
    const closed = this.closedStart(lifetime);
    if (closed) return closed;
    if (hold.signal.aborted) return { kind: "let_go" };
    if (blocked) return blocked;
    const { editRevision, preview, heldBack: planned, basis = beforeSaving, ...input } = request;
    const held = this.heldBack(), wrong = input.fromStepId && held.get(input.fromStepId);
    if (wrong) return { kind: "save_failed", message: wrong };
    // A plan can already include somebody else's change while the page's own
    // edits keep the version they were made on. Only a save of this page's
    // own, since it asked or during this barrier, can invalidate that preview
    // locally; the server checks the version it was planned on.
    const savedMeanwhile = preview && editRevision && this.document.revision !== basis && editRevision !== this.document.revision;
    // So can a value that turned out wrong: the question said its step runs.
    if (savedMeanwhile || (planned && (planned.length !== held.size || planned.some((id) => !held.has(id))))) {
      return { kind: "refused", code: "plan_changed", message: "The workflow changed while saving. Check the run again.", retryable: false, own: true };
    }
    const body = JSON.stringify({ ...input, ...(held.size ? { heldBack: [...held.keys()] } : {}) });
    const result = await this.sendStart(hold, () =>
      call(`/api/recipes/${this.id}/runs`, { method: "POST", headers: editRevision ? editHeaders({ editRevision }) : this.document.headers(), body }, "start the run", this.asks));
    return result ? this.finishStart(result, lifetime, input.fromStepId) : { kind: "let_go" };
  };

  /** Sends a start in its turn; null where it was let go before that, for
   * another change of the page can have been in front of it. */
  private sendStart = (hold: StartHold, send: () => Promise<Answer>): Promise<Answer | null> =>
    this.document.enqueue(async () => {
      if (hold.signal.aborted) return null;
      this.set({ phase: "starting" });
      hold.sent();
      return send();
    }, "step");

  runNode = (stepId: string) => this.unasked(stepId, (hold) => this.held([stepId], () => this.startNode(stepId, hold), hold.signal));

  private startNode = async (stepId: string, hold: StartHold): Promise<StartOutcome> => {
    const lifetime = this.lifetime;
    const blocked = await this.barrier();
    const closed = this.closedStart(lifetime);
    if (closed) return closed;
    if (hold.signal.aborted) return { kind: "let_go" };
    if (blocked) return blocked;
    const wrong = this.heldBack().get(stepId);
    if (wrong) return { kind: "save_failed", message: wrong };
    const result = await this.sendStart(hold, () => call(`/api/recipes/${this.id}/steps/${stepId}/run`, { method: "POST", headers: this.document.headers() }, "run the node", this.asks));
    return result ? this.finishStart(result, lifetime, stepId) : { kind: "let_go" };
  };

  cancel = async () => {
    const run = this.state.active;
    if (!run || terminal(run)) return;
    this.set({ phase: "cancelling", readFailure: null });
    const result = await call(`/api/recipes/${this.id}/runs/${run.id}/cancel`, { method: "POST" }, "cancel the run");
    if (!result.ok) {
      this.set({ phase: "running", readFailure: readFailureOf("cancel", result, () => void this.cancel()) });
      return;
    }
    // The answer is the record after the cancel; the poll carries it home.
    const after = (result.body as { run: WorkflowRun }).run;
    this.set({ runs: mergeRun(this.state.runs, after) });
  };
}

/** `quiet`: a workflow whose runs list is never asked for (a template's,
 * which has none; a row that only offers Run). It is opened all the same. */
export function useWorkflowRun(id: string, ports: Ports, document?: WorkflowDocument, quiet = false): WorkflowRunner {
  const runner = useMemo(() => new Runner(id, ports, document), [id, document]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    runner.setPorts(ports);
  }, [runner, ports]);
  const [, bump] = useState(0);
  useEffect(() => runner.subscribe(() => bump((n) => n + 1)), [runner]);
  useEffect(() => {
    runner.activate();
    if (!quiet) void runner.load();
    return runner.dispose;
  }, [runner, quiet]);
  return runner;
}

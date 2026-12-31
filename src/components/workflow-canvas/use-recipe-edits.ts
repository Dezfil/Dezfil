"use client";

import { useEffect, useMemo } from "react";
import type { WorkflowStep } from "../workflow-model";
import { editCall as call, type EditAnswer as Answer } from "./edit-transport";
import { storedEdit } from "./lost-save";
import { EditDrafts, type EditRejection } from "./edit-drafts";
import { WorkflowDocument } from "./workflow-document";
import { fieldIntent } from "../document-sequence";
import type { SaveState } from "./use-layout-saves";
import { additionRecovery } from "./addition-recovery";
import type { Direction } from "./canvas-history";

/**
 * The recipe-edit coordinator: every change is one documented call — add a
 * step, edit a step's whole definition, discard its pending edit, remove it
 * — made as it is made. A node's edits are serialized (its lane); a change
 * the API refuses comes back to the field that made it with the API's
 * reason; a network failure keeps the value and offers Retry through the
 * frame's whisper. Every accepted change tells the screen, which re-reads
 * the recipe: the recipe's state is the API's, never a client's guess.
 */

export type EditOutcome =
  | { kind: "accepted"; step: WorkflowStep | null; applied?: "active" | "proposed" }
  | { kind: "superseded" }
  | { kind: "refused"; code: string; message: string; status?: number }
  | { kind: "failed"; message: string };

export interface RemovalAnswer {
  removed: string;
  output: { name: string; state: "exists" | "deleted" | "never" } | null;
  readers: { id: string; operation: string; label: string }[];
  outputsRemain: boolean;
  message: string;
}

export type RemovalOutcome = { kind: "accepted"; answer: RemovalAnswer } | Exclude<EditOutcome, { kind: "accepted" }>;

/** What came back with a removed step, as the server found it. */
export interface RestorationAnswer {
  name: string | null;
  /** The name it had, when that was no longer available. */
  renamedFrom: string | null;
  output: "back" | "deleted" | "lost" | "none";
  message: string;
}
export type RestorationOutcome = { kind: "accepted"; step: WorkflowStep; restored: RestorationAnswer } | Exclude<EditOutcome, { kind: "accepted" }>;
/** The server keeps no record of the removed step. */
export const NO_RECORD = "removed_step_gone";

/** What a caller can tell the record about the change it is making (spec
 * the field an edit came from and the focus session it was typed
 * in, so a slow typist's sends are one step, and whether an add came from
 * a paste, for the word its notice uses. The coordinator itself never
 * reads it; the recording layer over it does. */
export interface EditNote {
  field?: string;
  session?: string | null;
  pasted?: boolean;
}

/** A step to add, and the workflow its values were written in when that is
 * another one. */
export type AddInput = { operation: string; parameters: Record<string, unknown>; writtenIn?: { kind: "workflow"; id: string } };

export interface RecipeEdits {
  /** Shared unresolved drafts; wrappers pass this read/subscription seat through. */
  readonly drafts?: EditDrafts;
  readonly document?: WorkflowDocument;
  /** Add a step; resolves with the step the API made, or the refusal. A
   * pasted node from another workflow says where it was written. */
  add: (input: AddInput, note?: EditNote) => Promise<EditOutcome>;
  /** Replace a step's definition; serialized per node. */
  edit: (stepId: string, parameters: Record<string, unknown>, note?: EditNote) => Promise<EditOutcome>;
  discard: (stepId: string) => Promise<EditOutcome>;
  remove: (stepId: string) => Promise<RemovalOutcome>;
  /** Bring back the step removed under this identity, from the server's own
   * record of the removal. Asked again after a lost answer, the server
   * answers the step it brought back the first time. */
  restore: (stepId: string) => Promise<RestorationOutcome>;
  /** Move a step to a place in the order: the record's
   * restoration of a removed node needs it. */
  reorder: (stepId: string, ordinal: number) => Promise<EditOutcome>;
  /** Every change still in flight, on every node: the pre-run barrier's wait. */
  idle: () => Promise<void>;
  /** Await every mutation and return the newest unresolved parameter outcome
   * or structural rejection that landed during this call. A run asks for what
   * stands `besidesHeldBack`: the steps it leaves out do not stop it. */
  settled: (options?: { besidesHeldBack?: boolean }) => Promise<EditOutcome | null>;
}

/** What a run asks of the page's unsaved changes: the wait for what can be
 * saved, and the steps that hold a value nobody can. */
export const savesForRun = (edits: RecipeEdits) => ({
  settle: () => edits.settled({ besidesHeldBack: true }),
  heldBack: () => edits.drafts?.heldBack() ?? new Map<string, string>(),
});

/** The coordinator the screen made: the calls above, and a view of them
 * that carries a caller's own continuation. */
export interface RecipeCoordinator extends RecipeEdits {
  /** `step` says that the calls make an undo or a redo: none of them is the
   * person's own change, so one that the workflow refuses leaves nothing
   * unsaved behind.
   *
   * The same calls, each offering *this* continuation to the frame's
   * whisper when it fails, instead of the coordinator's own re-issue of
   * the raw call: an inverse's Retry resumes the history operation,
   * which reads the recipe first and applies no stage twice, and a
   * recorded change's Retry re-enters the recording layer. The
   * continuation travels **with each call**, never through a slot read
   * when a call is made: two operations overlap routinely (an inverse
   * issues its request after a read, and the canvas stays editable
   * meanwhile), and a failure must be offered its own caller's Retry,
   * never whichever caller's block happened to stand open. */
  owned: (retry: () => void, step?: Direction) => RecipeEdits;
  /** The canvas-local lock and notice read when a Retry re-enters a raw
   * coordinator road. The coordinator is made by the screen above the
   * canvas, so the canvas fills this seat after it mounts. */
  setRetryPorts: (ports: RetryPorts) => void;
}

interface Ports {
  onState: (state: SaveState) => void;
  onAccepted: () => void;
  /** A step came back, and its table may have been deleted meanwhile: the
   * page's list of tables is older than the answer. */
  onBroughtBack?: () => void;
}

export interface RetryPorts {
  lockReason: () => string | null;
  say: (text: string, tone?: "bad") => void;
}

const UNBOUND_RETRY_PORTS: RetryPorts = {
  lockReason: () => {
    throw new Error("The recipe editor's Retry was used before the canvas gave it its ports.");
  },
  say: () => {
    throw new Error("The recipe editor's Retry was used before the canvas gave it its ports.");
  },
};

type Outcome = EditOutcome | RemovalOutcome | RestorationOutcome;
type Pending = { revision: number; made: number; parameters: Record<string, unknown>; owner: (() => void) | null; step?: Direction };
type ParameterIntent = (accepted: Record<string, unknown> | undefined) => Record<string, unknown> | undefined;

/** The coordinator as a plain object: its methods call one another for
 * Retry, which a hook's memoized callbacks cannot do without a ref.
 * Exported for its tests, which run it over a fetch they answer by hand;
 * the screen makes it through `useRecipeEdits`. */
export class RecipeEditor implements RecipeCoordinator {
  private recoveredAdditions = new WeakMap<AddInput, WorkflowStep>();
  readonly drafts = new EditDrafts();
  private latest = new Map<string, { parameters: Record<string, unknown>; intents: Map<number, ParameterIntent> }>();
  /** Every mutation on the wire, with what it answered. */
  private inflight = new Set<Promise<Outcome>>();
  private windows = new Set<{ rejected: EditRejection | null }>();

  private track<T extends Outcome>(p: Promise<T>): Promise<T> {
    const tracked = p.then((outcome) => {
      return outcome;
    });
    this.inflight.add(tracked);
    void tracked.finally(() => this.inflight.delete(tracked));
    return tracked;
  }

  private current: Ports;
  private retryCurrent: RetryPorts;

  constructor(
    private readonly id: string,
    ports: Ports,
    retryPorts: RetryPorts,
    readonly document = new WorkflowDocument(id),
  ) {
    this.current = ports;
    this.retryCurrent = retryPorts;
  }

  /** The screen's latest callbacks, kept in step by an effect. */
  setPorts(ports: Ports): void {
    this.current = ports;
  }

  /** The canvas's latest lock reader and notice. */
  setRetryPorts(ports: RetryPorts): void {
    this.retryCurrent = ports;
  }

  private ports(): Ports {
    return this.current;
  }

  /** A coordinator-owned fallback Retry. The lock is read at the press,
   * never at the failed attempt, so a failure stays recoverable and the
   * same Retry can leave after unlock. */
  private retry(run: () => void): () => void {
    return () => {
      if (this.document.stale || this.document.disposed) return;
      const reason = this.retryCurrent.lockReason();
      if (reason) {
        this.retryCurrent.say(reason, "bad");
        return;
      }
      run();
    };
  }

  /** A refused or failed answer, settled: the whisper told, the outcome
   * made. The retry is the one the call carried — its caller's own
   * continuation when it had one, the raw re-issue otherwise. */
  private published: SaveState | null = null;
  private publish(state: SaveState): void {
    const next = this.document.stale ? { kind: "stale" as const } : this.drafts.failure() ?? state;
    if (next === this.published) return;
    this.published = next;
    this.ports().onState(next);
  }

  private settle(result: Answer, retry: () => void, key?: string, revision?: number): EditOutcome {
    if (result.ok) return { kind: "accepted", step: null };
    const outcome = "refused" in result
      ? { kind: "refused" as const, ...result.refused }
      : { kind: "failed" as const, message: result.failed };
    if (key !== undefined) this.drafts.reject(key, outcome, retry, revision);
    else {
      const rejected = this.drafts.stamp(outcome);
      for (const window of this.windows) window.rejected = rejected;
      if (outcome.kind === "failed") {
        // Structural failures need their own Retry even while a draft fails.
        // The next aggregate publish restores the stored draft's notice.
        const state = { ...outcome, retry };
        this.published = state;
        this.ports().onState(state);
        return outcome;
      }
    }
    if ("refused" in result) {
      // Refused is not a failure to save: the whisper is quiet, the field speaks.
      this.publish({ kind: "saved" });
      return outcome;
    }
    this.publish({ kind: "failed", message: result.failed, retry });
    return outcome;
  }

  private async sendEdit(stepId: string, pending: Pending): Promise<EditOutcome> {
    const { parameters, owner, revision, made, step } = pending;
    this.publish({ kind: "saving" });
    const result = await call(`/api/recipes/${this.id}/steps/${stepId}`, { method: "PATCH", body: JSON.stringify({ parameters }) }, "save the change",
      (path, init) => this.document.save(String(path), init ?? {}, made, () => storedEdit(this.document, stepId, parameters)));
    if (result.ok) {
      const body = result.body as { step: WorkflowStep; applied: "active" | "proposed" };
      const intents = this.latest.get(stepId)?.intents;
      if (intents) for (const ticket of intents.keys()) if (ticket <= revision) intents.delete(ticket);
      this.drafts.accept(stepId, revision);
      this.publish({ kind: "saved" });
      this.ports().onAccepted();
      return { kind: "accepted", step: body.step, applied: body.applied };
    }
    const outcome = this.settle(result, owner ?? this.retry(() => {
      const again = this.latest.get(stepId);
      if (again) void this.edit(stepId, again.parameters);
    }), stepId, revision);
    if (step && this.document.stale) {
      // Nothing was undone, and nobody typed these values: the step shows what
      // is saved. What was typed after them is a later draft and stays.
      this.latest.get(stepId)?.intents.delete(revision);
      this.drafts.accept(stepId, revision);
    }
    return outcome;
  }

  private editWith(stepId: string, parameters: Record<string, unknown>, owner: (() => void) | null, note?: EditNote, step?: Direction): Promise<EditOutcome> {
    if (this.document.disposed) return Promise.resolve({ kind: "superseded" });
    const previous = this.latest.get(stepId);
    const stored = this.document.step(stepId);
    const before = previous?.parameters ?? stored?.proposedParameters ?? stored?.parameters;
    const revision = this.drafts.offer(stepId, parameters, note?.field);
    const intents = previous?.intents ?? new Map<number, ParameterIntent>();
    intents.set(revision, fieldIntent(before, parameters));
    this.latest.set(stepId, { parameters, intents });
    const made = Date.now();
    return this.track(this.document.enqueue(() => {
      const accepted = this.document.step(stepId);
      let next = accepted?.proposedParameters ?? accepted?.parameters;
      // Earlier failures remain part of this edit. Successful predecessors
      // retire their intent before this turn, so their returned values win.
      for (const [ticket, compose] of intents) if (ticket <= revision) next = compose(next);
      return this.sendEdit(stepId, { parameters: next ?? parameters, owner, revision, made, step });
    }, "edit", step));
  }

  edit = (stepId: string, parameters: Record<string, unknown>, note?: EditNote): Promise<EditOutcome> => this.editWith(stepId, parameters, null, note);

  add = (input: AddInput): Promise<EditOutcome> => this.track(this.document.enqueue(() => this.addNow(input, null)));

  private addNow = async (input: AddInput, owner: (() => void) | null): Promise<EditOutcome> => {
    const recovered = this.recoveredAdditions.get(input);
    if (recovered) {
      this.recoveredAdditions.delete(input);
      this.publish({ kind: "saved" });
      this.ports().onAccepted();
      return { kind: "accepted", step: recovered };
    }
    this.publish({ kind: "saving" });
    const recover = additionRecovery(this.document, input);
    const result = await call(`/api/recipes/${this.id}/steps`, { method: "POST", body: JSON.stringify(input) }, "add the node", (path, init) => this.document.send(String(path), init ?? {}));
    if (result.ok) {
      this.publish({ kind: "saved" });
      this.ports().onAccepted();
      return { kind: "accepted", step: (result.body as { step: WorkflowStep }).step };
    }
    if ("failed" in result) {
      const step = await recover();
      // A caller-owned Retry may re-enter add instead of inspecting the
      // recipe. Give it the confirmed node without submitting a second add.
      if (step) this.recoveredAdditions.set(input, step);
    }
    return this.settle(result, owner ?? this.retry(() => void this.add(input)));
  };

  discard = (stepId: string): Promise<EditOutcome> => this.track(this.document.enqueue(() => this.discardNow(stepId, null)));

  private discardNow = async (stepId: string, owner: (() => void) | null): Promise<EditOutcome> => {
    this.publish({ kind: "saving" });
    const result = await call(`/api/recipes/${this.id}/steps/${stepId}/proposal`, { method: "DELETE" }, "discard the edit", (path, init) => this.document.send(String(path), init ?? {}));
    if (result.ok) {
      this.drafts.accept(stepId);
      this.latest.delete(stepId);
      this.publish({ kind: "saved" });
      this.ports().onAccepted();
      return { kind: "accepted", step: (result.body as { step: WorkflowStep }).step };
    }
    if ("refused" in result && result.refused.code === "no_pending_edit") {
      // A run that ended since the last read has made the change count. There
      // is nothing left to discard or to send again: what stands is read, and
      // whoever asked says why. It is no refused save, so it holds back
      // neither a run nor a press of Undo.
      this.drafts.accept(stepId);
      this.latest.delete(stepId);
      this.publish({ kind: "saved" });
      this.ports().onAccepted();
      return { kind: "refused", ...result.refused };
    }
    return this.settle(result, owner ?? this.retry(() => void this.discard(stepId)));
  };

  reorder = (stepId: string, ordinal: number): Promise<EditOutcome> => this.track(this.document.enqueue(() => this.reorderNow(stepId, ordinal, null)));

  private reorderNow = async (stepId: string, ordinal: number, owner: (() => void) | null): Promise<EditOutcome> => {
    // A structural change waits for the node's edits to land.
    this.publish({ kind: "saving" });
    const result = await call(`/api/recipes/${this.id}/steps/${stepId}/move`, { method: "POST", body: JSON.stringify({ ordinal }) }, "move the node", (path, init) => this.document.send(String(path), init ?? {}));
    if (result.ok) {
      this.publish({ kind: "saved" });
      this.ports().onAccepted();
      return { kind: "accepted", step: null };
    }
    return this.settle(result, owner ?? this.retry(() => void this.reorder(stepId, ordinal)));
  };

  /** The calls, each carrying this continuation: the view a caller that
   * owns its Retry makes its calls on. Nothing is held between calls. */
  owned = (retry: () => void, step?: Direction): RecipeEdits => {
    const turn = <T extends Outcome>(work: () => Promise<T>) => this.track(this.document.enqueue(work, "edit", step));
    return {
      document: this.document,
      drafts: this.drafts,
      add: (input) => turn(() => this.addNow(input, retry)),
      edit: (stepId, parameters, note) => this.editWith(stepId, parameters, retry, note, step),
      discard: (stepId) => turn(() => this.discardNow(stepId, retry)),
      remove: (stepId) => turn(() => this.removeNow(stepId, retry)),
      restore: (stepId) => turn(() => this.restoreNow(stepId, retry)),
      reorder: (stepId, ordinal) => turn(() => this.reorderNow(stepId, ordinal, retry)),
      idle: this.idle,
      settled: this.settled,
    };
  };

  idle = async (): Promise<void> => {
    await this.document.idle();
  };

  settled = async ({ besidesHeldBack = false }: { besidesHeldBack?: boolean } = {}): Promise<EditOutcome | null> => {
    const window = { rejected: null as EditRejection | null };
    this.windows.add(window);
    try {
      // Mutations can queue more mutations; wait until nothing is on the wire.
      while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
      await this.idle();
      if (this.document.stale) return { kind: "refused", code: "stale_revision", message: this.document.haltMessage };
      return this.drafts.rejected(window.rejected, besidesHeldBack);
    } finally {
      this.windows.delete(window);
    }
  };

  remove = (stepId: string): Promise<RemovalOutcome> => this.track(this.document.enqueue(() => this.removeNow(stepId, null)));

  private removeNow = async (stepId: string, owner: (() => void) | null): Promise<RemovalOutcome> => {
    // A structural change waits for the node's edits to land.
    this.publish({ kind: "saving" });
    const result = await call(`/api/recipes/${this.id}/steps/${stepId}`, { method: "DELETE" }, "remove the node", (path, init) => this.document.send(String(path), init ?? {}));
    if (result.ok) {
      this.drafts.accept(stepId);
      this.latest.delete(stepId);
      this.publish({ kind: "saved" });
      this.ports().onAccepted();
      return { kind: "accepted", answer: result.body as RemovalAnswer };
    }
    return this.settle(result, owner ?? this.retry(() => void this.remove(stepId))) as RemovalOutcome;
  };

  restore = (stepId: string): Promise<RestorationOutcome> => this.track(this.document.enqueue(() => this.restoreNow(stepId, null)));

  private restoreNow = async (stepId: string, owner: (() => void) | null): Promise<RestorationOutcome> => {
    this.publish({ kind: "saving" });
    const result = await call(`/api/recipes/${this.id}/steps/${stepId}/restore`, { method: "POST" }, "bring the node back", (path, init) => this.document.send(String(path), init ?? {}));
    if (result.ok) {
      this.publish({ kind: "saved" });
      this.ports().onAccepted();
      this.ports().onBroughtBack?.();
      return { kind: "accepted", ...(result.body as { step: WorkflowStep; restored: RestorationAnswer }) };
    }
    if ("refused" in result && result.refused.code === NO_RECORD) {
      // Whoever asked adds the step from what the page knows: no refused save.
      this.publish({ kind: "saved" });
      this.ports().onBroughtBack?.();
      return { kind: "refused", ...result.refused };
    }
    return this.settle(result, owner ?? this.retry(() => void this.restore(stepId))) as RestorationOutcome;
  };
}

export function useRecipeEdits({ id, onState, onAccepted, onBroughtBack, document }: { id: string; document?: WorkflowDocument } & Ports): RecipeCoordinator {
  // Made once per workflow; the screen's callbacks follow through an effect.
  // The canvas binds the live seat in its first effect. Until then the
  // editor fails closed instead of giving a Retry an open road.
  const editor = useMemo(() => new RecipeEditor(id, { onState, onAccepted, onBroughtBack }, UNBOUND_RETRY_PORTS, document), [id, document]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    editor.setPorts({ onState, onAccepted, onBroughtBack });
  }, [editor, onAccepted, onBroughtBack, onState]);
  return editor;
}

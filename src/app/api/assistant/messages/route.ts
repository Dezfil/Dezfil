import { accountScope, type AccountScope } from "@/lib/auth/scope";
import { authFailure, privateResponse, requireRequestAuth } from "@/lib/auth/http";
import { requireCurrentActor } from "@/lib/auth/credentials";
import { instanceFetch } from "@/lib/auth/instance-fetch";
import { executionControl, type ExecutionControl } from "@/lib/assistant/execution-control";
import { readSubmission } from "@/lib/assistant/recovery-data";
import { AssistantRevisions } from "@/lib/assistant/edit-revisions";
import { loadGrounding } from "@/lib/assistant/grounding";
import { ApiError, EvaluationCancelled } from "@/lib/api/errors";
import { assistantRuns } from "@/lib/assistant/runs";
import { runStream } from "@/lib/assistant/run-stream";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { currentAssistantChoices, ownKeyChoices } from "@/lib/assistant/catalogue-choices";
import { chooseForRequest } from "@/lib/assistant/choice";
import { createOwnKeyProvider, createProvider } from "@/lib/assistant/factory";
import { resolvePayer } from "@/lib/assistant/keys/resolve";
import {
  resumeAssistant,
  runAssistant,
} from "@/lib/assistant/loop";
import { pendingActions } from "@/lib/assistant/pending";
import type { HistoryTurn } from "@/lib/assistant/provider";
import { parseAssistantContext } from "@/lib/assistant/context";
import { policyFor } from "@/lib/assistant/policy";
import { selfBaseUrl } from "@/lib/self-url";

/**
 * The conversational exchange. Streams the assistant's actions as
 * newline-delimited JSON events so the builder shows tool calls, results,
 * and confirmation prompts as they happen. Confirmation gating is enforced
 * in the loop, server-side — a UI that hides the prompt cannot bypass it.
 *
 * Two request forms share this endpoint: a message starts a run, and a
 * resolution resumes the run parked at a confirmation, bound to the
 * server-issued pending-action id the confirm_required event carried. A
 * message may also name a pending action it supersedes — the implicit
 * decline when the user moves on instead of answering.
 */

interface RequestBody {
  runId?: unknown;
  context?: unknown;
  message?: unknown;
  history?: unknown;
  supersedes?: unknown;
  resolution?: unknown;
  choice?: unknown;
}

function parseHistory(raw: unknown): HistoryTurn[] {
  if (!Array.isArray(raw)) return [];
  const out: HistoryTurn[] = [];
  for (const item of raw) {
    const turn = item as { role?: unknown; text?: unknown };
    if (
      (turn.role === "user" || turn.role === "assistant") &&
      typeof turn.text === "string"
    ) {
      out.push({ role: turn.role, text: turn.text });
    }
  }
  return out;
}

function parseResolution(raw: unknown): { pending: string; approved: boolean } {
  const r = raw as { pending?: unknown; approved?: unknown };
  if (typeof r?.pending !== "string" || typeof r?.approved !== "boolean") {
    throw new ApiError(
      "invalid_request",
      'A resolution must carry a "pending" id and an "approved" boolean.',
      400,
    );
  }
  return { pending: r.pending, approved: r.approved };
}

export async function POST(request: Request) {
  let scope: AccountScope | undefined;
  let claimedRun: string | undefined;
  let control: ExecutionControl | undefined;
  try {
    const actor = requireRequestAuth(request);
    scope = accountScope(actor);
    const baseUrl = selfBaseUrl(request);
    const fetchImpl = instanceFetch(baseUrl, actor);
    const revisions = new AssistantRevisions();
    const observeRevision = (path: string, value: unknown) => revisions.observe(path, value);

    const body: RequestBody = await readSubmission(request);
    requireCurrentActor(actor);

    if (body.resolution !== undefined) {
      if (body.message !== undefined) {
        throw new ApiError(
          "invalid_request",
          "Send a message or a resolution, not both.",
          400,
        );
      }
      const { pending, approved } = parseResolution(body.resolution);
      const original = pendingActions.peek(scope, pending);
      // The answer is the person's, whatever became of the page it was asked
      // on: a layer or a map deleted meanwhile leaves the model with the facts
      // it already has. The action itself checks the current state when it
      // runs. Only an answer nobody waits for any more is not taken.
      const grounding = original ? await loadGrounding(original.context, baseUrl, fetchImpl, request.signal, observeRevision)
        .catch((error: unknown) => { if (error instanceof ApiError) return undefined; throw error; }) : undefined;
      if (request.signal.aborted) throw new EvaluationCancelled();
      requireCurrentActor(actor);
      const parked = pendingActions.claim(scope,
        pending,
        approved ? "approved" : "declined",
      );
      if (!parked) {
        const how = pendingActions.resolutionOf(scope, pending);
        if (how === "key_changed") throw new ApiError("assistant_key_changed", ERROR_CATALOGUE.assistant_key_changed, 409);
        if (how === "superseded") {
          throw new ApiError(
            "pending_superseded",
            "A newer message superseded this action, declining it.",
            409,
          );
        }
        if (how !== undefined) {
          throw new ApiError(
            "pending_resolved",
            "This action was already resolved; it will not run again.",
            409,
          );
        }
        const nobody = resolvePayer(scope.accountId);
        if (nobody.kind === "none") throw new ApiError("assistant_disabled", nobody.reason, 404);
        throw new ApiError(
          "pending_unknown",
          "No such pending action. It may have expired with the server's working state.",
          404,
        );
      }
      if (parked.runId) {
        // Refused here, it touches no record: a run that ended stays as it ended.
        try { assistantRuns.resume(scope, parked.runId, pending, approved ? "approved" : "declined"); }
        catch (error) { parked.exchange.dispose?.(); throw error; }
        claimedRun = parked.runId;
        control = executionControl(scope, claimedRun, request);
      }
      return privateResponse(runStream(scope,
        resumeAssistant(parked, approved, {
          grounding, revisions,
          runId: claimedRun,
          baseUrl, fetchImpl, scope,
          signal: control?.signal ?? request.signal,
        }),
        claimedRun,
        control,
      ));
    }

    // Who pays for a new message, read once: a turn's whole life rides this.
    const payer = resolvePayer(scope.accountId);
    if (payer.kind === "none") throw new ApiError("assistant_disabled", payer.reason, 404);

    if (typeof body.message !== "string" || body.message.trim() === "") {
      throw new ApiError(
        "invalid_request",
        'The "message" field must be a non-empty string.',
        400,
      );
    }
    if (typeof body.runId !== "string" || !body.runId) {
      throw new ApiError("assistant_reservation_required", ERROR_CATALOGUE.assistant_reservation_required, 400);
    }
    assistantRuns.requireAccount(scope, body.runId);
    const context = parseAssistantContext(body.context);
    // The choice this run will be bound to. Resolved and judged before the
    // run binds, so a refused submission spends nothing and the
    // submission the identity is taken over carries it.
    const current = payer.kind === "own" ? ownKeyChoices(payer.provider) : currentAssistantChoices();
    if (!current.enabled) throw new ApiError("assistant_disabled", current.reason, 404);
    const choice = chooseForRequest(body.choice, current);
    const { runId, ...submission } = body;
    if (!assistantRuns.bind(scope, runId, submission, { mapId: context?.page === "builder" ? context.mapId : null, message: body.message })) {
      return privateResponse(Response.json(assistantRuns.read(scope, runId)));
    }
    claimedRun = runId;
    // What this run asked for, recorded before any provider request
    // exists: a run that fails before an answer still says it.
    assistantRuns.bindChoice(scope, runId, choice);
    control = executionControl(scope, runId, request);
    const grounding = await loadGrounding(context, baseUrl, fetchImpl, control.signal, observeRevision);
    requireCurrentActor(actor);
    // The implicit decline: the client abandons the shown confirmation
    // by naming it. Unknown ids are ignored — abandoning an already-gone
    // action is not an error.
    if (typeof body.supersedes === "string") {
      const abandoned = pendingActions.peek(scope, body.supersedes);
      // The question first: whatever becomes of the record, nobody answers it.
      pendingActions.supersede(scope, body.supersedes);
      if (abandoned?.runId) assistantRuns.release(scope, abandoned.runId);
    }

    const provider = payer.kind === "own"
      ? createOwnKeyProvider(scope.accountId, payer, { model: choice.model, effort: choice.effort })
      : createProvider({ model: choice.model, effort: choice.effort });
    if (!provider) {
      // Unreachable in practice (availability just checked enabled), but keep
      // the loop from ever running without a provider.
      throw new ApiError(
        "assistant_disabled",
        "The assistant is not enabled.",
        404,
      );
    }

    return privateResponse(runStream(scope,
      runAssistant(
        provider,
        { message: body.message, history: parseHistory(body.history), context },
        // The page action policy binds with the context here.
        { baseUrl, fetchImpl, scope, signal: control.signal, grounding, revisions, runId, policy: policyFor(context) },
      ),
      runId,
      control,
    ));
  } catch (error) {
    control?.detach();
    if (claimedRun && assistantRuns.settleInactive(claimedRun)) return authFailure(error);
    if (scope && claimedRun && control?.signal.aborted) { assistantRuns.record(scope, claimedRun, { type: "done", reason: "interrupted" }); assistantRuns.finish(scope, claimedRun); return authFailure(new EvaluationCancelled()); }
    if (scope && claimedRun) assistantRuns.fail(scope, claimedRun, error instanceof ApiError ? error : { code: "internal", message: ERROR_CATALOGUE.internal });
    return authFailure(error);
  }
}

import { requireRequestScope } from "@/lib/auth/scope-http";
import { requireWorkflowRunStart } from "@/lib/workflow-access";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { listReachedCascades } from "@/lib/metadata/owned-cascades";
import { planCascade, readCascade, startCascade } from "@/lib/operations/cascade";
import { cascadePayload, optionalJsonBody } from "@/lib/operations/recipe-api";

type Params = { params: Promise<{ id: string }> };

/** A recipe's own runs, newest first — each one durable, and readable long
 * after it finished, by everyone who reaches the recipe. */
export async function GET(_request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(_request);
    const { id } = await params;
    return NextResponse.json({
      runs: listReachedCascades(scope, id).map((c) => cascadePayload(readCascade(scope, c.id))),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Run a recipe, or a step and everything that reads it.
 *
 * Omit `fromStepId` to run the whole recipe from the beginning; give one to
 * re-run that step and its dependents, in dependency order.
 *
 * **Ask first with `plan`.** The confirmation this operation declares follows
 * the blast radius, and `plan: true` answers what it would carry without
 * starting anything: `wide` is true for a run of the whole recipe and for a
 * re-run that carries dependents, and false for the same request aimed at a
 * step nothing reads. `steps` says of each member whether it runs, whether it
 * runs with a change that waits, and otherwise what is wrong with it.
 *
 * **One step that cannot run does not stop the others.** It enters the run as
 * `not_run` with its reason, and so does what needs its result. When no step
 * can run nothing starts: the refusal names the first one, and the plan
 * carries it as `refusal`.
 *
 * A cascade is **not a job**: it answers **202** with its own resource, which
 * has its own outcome and contains the members' ordinary runs.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    // Planning and starting a run are for whoever may run the workflow; the
    // run is theirs and its outputs their own datasets. A viewer is refused
    // by the permission shape.
    requireWorkflowRunStart(scope, id);
    // **Absent is not the same as malformed here, and conflating them is not a
    // tidiness question.** On this endpoint an absent body means *run the whole
    // recipe*, so treating a truncated payload or a mistyped field as absent
    // would turn a narrow re-run into a run of everything — the exact blast
    // radius this operation's confirmation exists to bound. An empty body
    // selects run-all; anything present and wrong is refused.
    const body = await optionalJsonBody(request);
    if (body.fromStepId !== undefined && typeof body.fromStepId !== "string") {
      throw new ApiError(
        "invalid_request",
        `"fromStepId" must be the id of a step in this recipe.`,
        400,
      );
    }
    const fromStepId =
      typeof body.fromStepId === "string" && body.fromStepId !== ""
        ? body.fromStepId
        : undefined;
    // The confirmed membership: the ids a confirmation listed, in order;
    // the run starts only when the plan at start is that.
    if (
      body.members !== undefined &&
      (!Array.isArray(body.members) || body.members.some((m) => typeof m !== "string" || m === ""))
    ) {
      throw new ApiError("invalid_request", `"members" must be the confirmed step ids, in order.`, 400);
    }
    const members = Array.isArray(body.members) ? (body.members as string[]) : undefined;

    // And those among them the confirmation said do not run.
    if (
      body.stopped !== undefined &&
      (!Array.isArray(body.stopped) || body.stopped.some((id) => typeof id !== "string" || id === ""))
    ) {
      throw new ApiError("invalid_request", `"stopped" must be the ids of the steps the plan said do not run.`, 400);
    }
    const stopped = Array.isArray(body.stopped) ? (body.stopped as string[]) : undefined;

    // Steps the caller has a change for that it could not save. They do not
    // run with the settings from before, and stop only what needs them.
    if (
      body.heldBack !== undefined &&
      (!Array.isArray(body.heldBack) || body.heldBack.some((id) => typeof id !== "string" || id === ""))
    ) {
      throw new ApiError("invalid_request", `"heldBack" must be the ids of the steps that must not run.`, 400);
    }
    const heldBack = Array.isArray(body.heldBack) ? (body.heldBack as string[]) : undefined;

    if (body.plan === true) {
      const plan = await planCascade(scope, {
        recipeId: id,
        ...(fromStepId ? { fromStepId } : {}),
        ...(heldBack ? { heldBack } : {}),
      });
      return NextResponse.json({
        editRevision: plan.editRevision,
        plan: {
          kind: plan.kind,
          wide: plan.wide,
          members: plan.members.map((m) => m.stepId),
          steps: plan.steps,
          refusal: plan.refusal && { code: plan.refusal.code, message: plan.refusal.message },
        },
      });
    }

    const cascade = await startCascade(scope, {
      recipeId: id,
      expectedRevision: request.headers.get("X-Edit-Revision"),
      ...(fromStepId ? { fromStepId } : {}),
      ...(members ? { members } : {}),
      ...(stopped ? { stopped } : {}),
      ...(heldBack ? { heldBack } : {}),
    });
    return NextResponse.json(
      { run: cascadePayload(readCascade(scope, cascade.id)), editRevision: cascade.editRevision },
      {
        status: 202,
        headers: { Location: `/api/recipes/${id}/runs/${cascade.id}` },
      },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

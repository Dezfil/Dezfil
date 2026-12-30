import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api/errors";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { EDIT_REVISION_HEADER } from "@/lib/edit-basis";
import { revisionEnvelope } from "@/lib/metadata/document-results";
import { stepPayload } from "@/lib/operations/recipe-api";
import { readStep } from "@/lib/operations/recipe-view";
import { restoreStep } from "@/lib/operations/step-restore";
import { requireWorkflowEdit } from "@/lib/workflow-access";

type Params = { params: Promise<{ id: string; stepId: string }> };

/**
 * Bring a removed step back.
 *
 * The path names the step that was removed, and the request says nothing
 * else: what the step was, and whose result it had, is the server's own
 * record of the removal. The step returns under a new identity, and the
 * answer says what came back with it.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id, stepId: removedId } = await params;
    requireWorkflowEdit(scope, id);
    const { stepId, restored, added } = await restoreStep(scope, id, removedId,
      { expectedRevision: request.headers.get(EDIT_REVISION_HEADER) }, request.signal);
    return NextResponse.json(
      { ...revisionEnvelope("step", stepPayload(await readStep(scope, id, stepId))), restored },
      { status: added ? 201 : 200, headers: { Location: `/api/recipes/${id}/steps/${stepId}` } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

import { largeJsonValue } from "@/lib/api/json-body";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { transferWorkflow } from "@/lib/metadata/transfers";
import { admitWorkflowHandover, recheckSaved } from "@/lib/save-admission";

type Params = { params: Promise<{ id: string }> };

/** Make someone who already reaches the workflow its owner: the owner's act. */
export async function POST(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    let body: unknown;
    try {
      body = await largeJsonValue(request);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("invalid_request", "Expected a JSON body.", 400);
    }
    const to = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).to : undefined;
    const saved = await admitWorkflowHandover(scope, id, request.signal);
    return NextResponse.json(transferWorkflow(scope, id, to, undefined, {
      expectedRevision: request.headers.get("X-Edit-Revision"),
      admitted: () => recheckSaved(scope, saved),
    }));
  } catch (error) {
    return errorResponse(error);
  }
}

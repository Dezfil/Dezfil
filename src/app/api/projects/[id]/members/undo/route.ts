import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { smallJsonValue } from "@/lib/api/json-body";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { undoRemoval } from "@/lib/metadata/owned-projects";

type Params = { params: Promise<{ id: string }> };

/** Put back what was taken out of the project, by the receipt its removal
 * answered with. */
export async function POST(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    let body: unknown;
    try {
      body = await smallJsonValue(request);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("invalid_request", "Expected a JSON body.", 400);
    }
    const receipt = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).receipt : undefined;
    return NextResponse.json(undoRemoval(scope, id, receipt));
  } catch (error) {
    return errorResponse(error);
  }
}

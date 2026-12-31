import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { largeJsonValue } from "@/lib/api/json-body";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { requireLayer } from "@/lib/layer-service";
import { recolorPaint } from "@/lib/style/paint-colors";
import { paintProblem, type FillPaint } from "@/lib/style/style";

type Params = { params: Promise<{ id: string }> };

/**
 * A data-driven paint in other colors: the caller sends the paint it has and
 * gets it back in another palette, or the same one back to front. Unlike the
 * fill operation it reads no data, so the values a categorical paint lists,
 * and a ramp's boundaries, cannot change with the palette.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    requireLayer(scope, id);
    let body: { paint?: unknown; palette?: unknown; reversed?: unknown };
    try {
      body = (await largeJsonValue(request)) as typeof body;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("invalid_request", "Expected a JSON body.", 400);
    }
    const problem = paintProblem(body?.paint, "paint");
    if (problem) throw new ApiError("invalid_request", problem, 400);
    if (body.palette !== undefined && typeof body.palette !== "string") {
      throw new ApiError("invalid_request", "palette must be a string.", 400);
    }
    if (body.reversed !== undefined && typeof body.reversed !== "boolean") {
      throw new ApiError("invalid_request", "reversed must be a boolean.", 400);
    }
    return NextResponse.json(recolorPaint(body.paint as FillPaint, { palette: body.palette, reversed: body.reversed }));
  } catch (error) {
    return errorResponse(error);
  }
}

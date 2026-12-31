import { largeJsonValue } from "@/lib/api/json-body";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { createSketch, mapSketches } from "@/lib/sketch/store";
import { requireMap } from "@/lib/map-service";

type Params = { params: Promise<{ id: string }> };

/** The caller's own sketch datasets on a map they reach — provenance and
 * per-kind counts. */
export async function GET(_request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(_request);
    const { id } = await params;
    requireMap(scope, id);
    return NextResponse.json(await mapSketches(scope, id, _request.signal));
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * First commit of a draw session: one failure-safe outcome minting the
 * sketch dataset and its owning layer together. The shape is a step of the
 * map's history; the dataset and the layer are not. A shape sent again with
 * the same `featureId` is answered as it was the first time.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    let body: { feature?: unknown; featureId?: unknown };
    try {
      body = (await largeJsonValue(request)) as typeof body;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("invalid_request", "Expected a JSON body.", 400);
    }
    const created = await createSketch(scope, id, body.feature, { expectedRevision: request.headers.get("X-Edit-Revision"), signal: request.signal, featureId: body.featureId });
    return NextResponse.json(
      {
        editRevision: created.editRevision,
        table: created.table.name,
        tableId: created.table.id,
        layerId: created.layerId,
        layerName: created.layerName,
        featureId: created.featureId,
        historyStep: created.historyStep,
        drawing: created.drawing,
      },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

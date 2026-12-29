import { withRouteGate, gateOnly } from "@/lib/auth/route-gate";
import { publishedJsonBody } from "@/lib/publish/published-body";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { linkReader } from "@/lib/publish/link-reader";
import { readerDrawing } from "@/lib/publish/reader-requests";
import { admitPublishedRequest } from "@/lib/publish/source-admission";

type Params = { params: Promise<{ token: string; layerId: string }> };

/**
 * The published settle lane: re-render one computed layer — hexbin, grid,
 * cluster, heatmap — under a reader's ephemeral selections. Read-only under
 * the guarantees: the token must currently resolve, widgets must ship with
 * this map, selections pass stored-filter validation, and the shared viewer
 * rate limit applies.
 */
async function read(request: Request, { params }: Params) {
  try {
    const { token, layerId } = await params;

    admitPublishedRequest(request);

    const render = await readerDrawing(await publishedJsonBody(request), layerId, () => linkReader(token), request.signal);
    if (!render) throw new ApiError("not_found", "This map is not available.", 404);
    return NextResponse.json(render, {
      headers: { "cache-control": "private, no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: Params) { return withRouteGate(request, () => read(request, context)); }
export async function GET(request: Request) { return gateOnly(request); }
export async function HEAD(request: Request) { return gateOnly(request); }
export async function OPTIONS(request: Request) { return gateOnly(request); }
export async function PUT(request: Request) { return gateOnly(request); }
export async function DELETE(request: Request) { return gateOnly(request); }
export async function PATCH(request: Request) { return gateOnly(request); }

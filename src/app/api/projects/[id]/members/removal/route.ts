import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { previewRemoval } from "@/lib/project-removal";

type Params = { params: Promise<{ id: string }> };
const KINDS = ["map", "workflow", "dataset"] as const;

/** What taking something out of the project would do, asked before it is.
 * The request's departure stops the look at the queries. */
export async function GET(request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(request);
    const { id } = await params;
    const query = new URL(request.url).searchParams, item = query.get("item");
    const kind = KINDS.find((one) => one === query.get("kind"));
    if (!kind) throw new ApiError("invalid_request", 'The "kind" parameter accepts "map", "workflow" or "dataset".', 400);
    if (!item) throw new ApiError("invalid_request", 'The "item" parameter names the map, workflow or dataset by its id.', 400);
    return NextResponse.json(await previewRemoval(scope, id, kind, item, { signal: request.signal }));
  } catch (error) {
    return errorResponse(error);
  }
}

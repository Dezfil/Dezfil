import { requireRequestScope } from "@/lib/auth/scope-http";
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api/errors";
import { DRAWING_VERSION_HEADER, EDIT_REVISION_HEADER, HISTORY_STEP_HEADER } from "@/lib/edit-basis";
import { redoChange } from "@/lib/map-service";
import { mapPresence } from "@/lib/reach-presence";

type Params = { params: Promise<{ id: string }> };

/** Re-apply the map's newest undone change — or the whole grouped turn.
 * Returns the refreshed map with fresh history availability. */
export async function POST(_request: Request, { params }: Params) {
  try {
    const scope = requireRequestScope(_request);
    const { id } = await params;
    const meant = { expectedRevision: _request.headers.get(EDIT_REVISION_HEADER), step: _request.headers.get(HISTORY_STEP_HEADER),
      version: _request.headers.get(DRAWING_VERSION_HEADER) };
    return NextResponse.json({ ...(await redoChange(scope, id, meant)), ...mapPresence(scope, id) });
  } catch (error) {
    return errorResponse(error);
  }
}

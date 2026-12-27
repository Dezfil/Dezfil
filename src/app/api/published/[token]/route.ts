import { privateResponse } from "@/lib/auth/http";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { sharedJson } from "@/lib/api/shared-json";
import { holdsOf } from "@/lib/publish/publication-tag";
import { getPublishedAnswer } from "@/lib/publish/publish-service";
import { admitPublishedRequest } from "@/lib/publish/source-admission";

type Params = { params: Promise<{ token: string }> };

/**
 * The read-only published view for a token (spec: Publish). This is the only
 * data path a published page uses; it reads and renders, never mutates. An
 * unknown token yields a clean not-found, never internals.
 *
 * The view goes out under a tag that names everything it was made from
 * (publication-tag.ts). A browser may keep it and asks again on every use:
 * the request is admitted and the link resolved first, as for any read, and
 * a reader who holds the current view gets 304 before anything is drawn. The
 * map as it stands decides that, never a view this instance still holds.
 * Refusals, and a view that may come out otherwise by itself, are never kept.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const { token } = await params;

    admitPublishedRequest(request);

    const answer = await getPublishedAnswer(token, Date.now(), holdsOf(request), request.signal);
    if (!answer) {
      throw new ApiError("not_found", "This map is not available.", 404);
    }
    if (answer.tag === null) return privateResponse(sharedJson(answer.json!));
    // Authorization is the current token row, so a kept view must never
    // bypass origin after unpublish or deletion: it is asked for each time.
    const headers = { etag: answer.tag, "cache-control": "private, no-cache" };
    return answer.json ? sharedJson(answer.json, headers) : new NextResponse(null, { status: 304, headers });
  } catch (error) {
    return privateResponse(errorResponse(error));
  }
}

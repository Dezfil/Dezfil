import { NextResponse } from "next/server";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { resolveBoolean } from "@/lib/settings/resolver";
import { privateResponse } from "./http";
import { publishedFramingPolicy } from "./published-framing";

/** Whether public access is paused: DEZFIL_PAUSE_PUBLIC_ACCESS, set when the
 * server starts and held for the life of the process. */
export function publicAccessPaused(): boolean {
  return resolveBoolean("pausePublicAccess");
}

/** The page every paused page address is served as. */
const PAUSED_PAGE = "/v/paused";
/** All the page is told of the request. The rest stays behind, so that a
 * posted form or action, a stored copy or a cookie cannot make the framework
 * answer in the page's place. */
const PASSED = ["host", "user-agent"];

/** The one answer of a paused address, live, taken down or never issued: an
 * operation's coded refusal, or the paused page under the same status. It
 * reads nothing of the instance but which sites may frame a published page,
 * and nobody keeps it, so a lifted pause shows at the next request. */
export function pausedAnswer(request: Request): Response {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith("/api/")) {
    return privateResponse(errorResponse(new ApiError("public_access_paused", ERROR_CATALOGUE.public_access_paused, 503)));
  }
  const headers = new Headers(PASSED.flatMap(name => request.headers.has(name) ? [[name, request.headers.get(name)!]] : []));
  const init = { status: 503, request: { headers } };
  // The page's own address goes through to it. A server bound to 127.0.0.1
  // takes the rewrite for another origin and sends it back to itself as a
  // request of its own: rewritten again, that one would never end.
  const page = privateResponse(pathname === PAUSED_PAGE ? NextResponse.next(init) : NextResponse.rewrite(new URL(PAUSED_PAGE, request.url), init));
  const policy = publishedFramingPolicy();
  if (policy) page.headers.set("Content-Security-Policy", policy);
  return page;
}

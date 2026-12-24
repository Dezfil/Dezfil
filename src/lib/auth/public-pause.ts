import { NextResponse } from "next/server";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { resolveBoolean } from "@/lib/settings/resolver";
import { privateResponse, rewriteToOwnPage } from "./http";
import { publishedFramingPolicy } from "./published-framing";

/** Whether public access is paused: DEZFIL_PAUSE_PUBLIC_ACCESS, set when the
 * server starts and held for the life of the process. */
export function publicAccessPaused(): boolean {
  return resolveBoolean("pausePublicAccess");
}

/** The coded refusal of a paused operation, at the front and in its own route. */
export function publicAccessPausedError(): ApiError {
  return new ApiError("public_access_paused", ERROR_CATALOGUE.public_access_paused, 503);
}

/** The page every paused page address is served as. */
const PAUSED_PAGE = "/v/paused";
/** All the page is told of the request. The rest stays behind, so that a
 * stored copy, a cookie or a header of the framework's own cannot make it
 * answer in the page's place. */
const PASSED = ["host", "user-agent"];

/** The one answer of a paused address, live, taken down or never issued: an
 * operation's coded refusal, or the paused page under the same status. It
 * reads nothing of the instance but which sites may frame a published page,
 * and nobody keeps it, so a lifted pause shows at the next request. */
export function pausedAnswer(request: Request): Response {
  const { pathname } = new URL(request.url);
  if (/^\/(?:api|_next)\//.test(pathname)) {
    return privateResponse(errorResponse(publicAccessPausedError()));
  }
  // A page is there to be read. Whatever else is asked of its address, a
  // posted form or action among it, gets the status and never reaches it.
  if (request.method !== "GET" && request.method !== "HEAD") return privateResponse(new NextResponse(null, { status: 503 }));
  const headers = new Headers(PASSED.flatMap((name): [string, string][] => request.headers.has(name) ? [[name, request.headers.get(name)!]] : []));
  // The page's own address goes through to it. Where the rewrite comes back
  // to this server as a request of its own, rewritten again it would never end.
  const page = pathname === PAUSED_PAGE ? privateResponse(NextResponse.next({ status: 503, request: { headers } })) : rewriteToOwnPage(PAUSED_PAGE, request, headers, 503);
  const policy = publishedFramingPolicy();
  if (policy) page.headers.set("Content-Security-Policy", policy);
  return page;
}

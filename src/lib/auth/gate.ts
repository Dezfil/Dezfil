import { externalSignIn } from "./external-sign-in/config";
import { requirePasswordSignIn } from "./external-sign-in/refusal";
import { pictureRequestScope, PICTURE_WORK_HEADER } from "@/lib/pictures/credential";
import { admitTablePass } from "@/lib/table-pictures/pass";
import { apiMethodResponse } from "./api-methods";
import { isAnonymousAsset } from "./public-assets";
import { keptLayerAnswer } from "./kept-answers";
import { NextResponse } from "next/server";
import { setupComplete } from "@/lib/metadata/accounts";
import { askedPage, signInAddress } from "./asked-page";
import { AuthError } from "./errors";
import { NO_PAGE } from "./page-presence";
import { pausedAnswer, publicAccessPaused } from "./public-pause";
import { isAdminRequest, isAnonymousOperation, isEntryRequest, isPausedRequest, isPublishedPage } from "./request-policy";
import { publishedFramingPolicy } from "./published-framing";
import { requireAdmin } from "./admin";
import { metadataDb } from "@/lib/metadata/db";
import { assertRequestOrigin, authFailure, privateResponse, requestAuth, requestIngress, requireRequestAuth, sessionCookie, sessionSecret } from "./http";

/** The signed-in answers the browser may keep. Each of these but the last is
 * kept under an entity tag and asked for again on every use (no-cache), so
 * the serving check decides each time and a reader who lost access is
 * refused, not shown what they hold:
 *  - a map picture, a table's picture and a person's picture;
 *  - a layer's inline drawing, the largest answer there is. Its tag names all
 *    it was drawn from, so an unchanged layer is neither drawn nor sent again.
 *    What the map shows of its data then lies in the browser's own store on
 *    the reader's device, as its picture does, and stays there past signing
 *    out until the browser lets it go;
 *  - a tile of a layer too large for that, under its archive's tag;
 *  - what a template shows, which is published open data and never changes
 *    under its version: its picture.
 * The route sets its own caching; its refusals stay unkept. Every other
 * signed-in answer is never kept. */
function revalidatedRead(pathname: string, method: string): boolean {
  return keptLayerAnswer(pathname, method) || ((method === "GET" || method === "HEAD") &&
    (/^\/api\/maps\/[^/]+\/thumbnail$/.test(pathname) || /^\/api\/tables\/[^/]+\/picture$/.test(pathname) || /^\/api\/accounts\/[^/]+\/picture$/.test(pathname) ||
      /^\/api\/templates\/[^/]+\/picture$/.test(pathname)));
}

/** A file that a person saves. It goes out as it is, never compressed on the
 * way by this server or by a proxy in front of it: compressed, it has no length,
 * and a browser cannot say how much of it is still to come. */
function savedFile(pathname: string, method: string): boolean {
  return method === "GET" && /^\/api\/(?:(?:tables|projects)\/[^/]+\/export|layers\/[^/]+\/export\/[^/]+|query\/export)$/.test(pathname);
}

/** Where a visit without a session goes on to: the sign-in page, which is told
 * the page that was asked for and opens it afterwards. A sign-in service
 * brings people back in its own way, and only a visit asks for a page. */
function wayIn(request: Request, origin: string): string {
  if (externalSignIn().enabled) return "/sign-in";
  if (!setupComplete()) return "/setup";
  const { pathname, search } = new URL(request.url);
  return request.method === "GET" || request.method === "HEAD" ? signInAddress(pathname + search, origin) : "/sign-in";
}

/** Early refusal only. Handlers needing identity reauthenticate the credential. */
export function gateRequest(request: Request): Response {
  const { pathname, search } = new URL(request.url);
  // Before any credential is examined and anything is looked up: a pause is
  // about the address, not about who asks.
  if (publicAccessPaused() && isPausedRequest(pathname, request.method)) return pausedAnswer(request);
  if (request.headers.has(PICTURE_WORK_HEADER)) {
    try {
      requestIngress(request);
      if (!admitTablePass(request)) pictureRequestScope(request);
      return privateResponse(apiMethodResponse(pathname, request.method) ?? NextResponse.next());
    } catch (error) { return authFailure(error); }
  }
  if (isAnonymousAsset(pathname, request.method, process.env.NODE_ENV === "development") ||
      (isAnonymousOperation(pathname, request.method) && !isEntryRequest(pathname, request.method))) {
    const response = NextResponse.next();
    // A published page says which other sites may frame it, read afresh
    // for each answer; the published API responses carry no such policy.
    if (isPublishedPage(pathname)) {
      const policy = publishedFramingPolicy();
      if (policy) response.headers.set("Content-Security-Policy", policy);
    }
    return response;
  }
  try {
    if (pathname === "/setup" || (request.method === "POST" &&
      (["/api/auth/setup", "/api/auth/sign-in", "/api/auth/redeem", "/api/auth/link", "/api/account/password"].includes(pathname) ||
        /^\/api\/users\/[^/]+\/sign-in-link$/.test(pathname)))) requirePasswordSignIn();
    const ingress = requestIngress(request);
    const redirect = (destination: string) => privateResponse(NextResponse.redirect(new URL(destination, ingress.origin)));
    if (isEntryRequest(pathname, request.method)) {
      if (pathname === "/setup") requirePasswordSignIn();
      assertRequestOrigin(request);
      if (pathname === "/setup" || pathname === "/sign-in") {
        const setupRequired = !externalSignIn().enabled && !setupComplete();
        if (setupRequired && pathname !== "/setup") return redirect("/setup");
        if (!setupRequired) {
          const context = requestAuth(request);
          // Signed in by now, in another window perhaps.
          if (context) return redirect((!externalSignIn().enabled && askedPage(search, ingress.origin)) || "/");
          if (pathname === "/setup") return redirect("/sign-in");
        }
      }
      return privateResponse(NextResponse.next());
    }
    const context = requireRequestAuth(request);
    if (isAdminRequest(pathname)) requireAdmin(context, metadataDb(), Date.now());
    const refusal = apiMethodResponse(pathname, request.method);
    const response = refusal || !revalidatedRead(pathname, request.method) ? privateResponse(refusal ?? NextResponse.next()) : NextResponse.next();
    if (!refusal && savedFile(pathname, request.method)) response.headers.set("cache-control", "private, no-store, no-transform");
    // A page nobody has is asked for by this server alone, for an address whose
    // own answer carries the cookie.
    if (!request.headers.has("authorization") && context.credential.kind === "session" && pathname !== "/api/auth/sign-out" && pathname !== NO_PAGE) {
      sessionCookie(response, sessionSecret(request)!, ingress);
    }
    return response;
  } catch (error) {
    if (error instanceof AuthError && error.code === "authentication_required" && pathname !== "/api" && !pathname.startsWith("/api/")) {
      const { origin } = requestIngress(request);
      return privateResponse(NextResponse.redirect(new URL(wayIn(request, origin), origin)));
    }
    return authFailure(error);
  }
}

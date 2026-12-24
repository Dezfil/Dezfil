import { HTTP_METHODS } from "@/lib/api/http-methods";

const ENTRY_METHODS: Readonly<Record<string, readonly string[]>> = {
  "/api/auth/entry": ["GET", "HEAD"], "/api/auth/setup": ["POST"],
  "/api/auth/sign-in": ["POST"], "/api/auth/redeem": ["POST"],
  "/api/auth/external/start": ["POST"], "/api/auth/external/arrive": ["POST"],
  "/arrive": ["GET", "HEAD"],
  "/setup": ["GET", "HEAD"], "/sign-in": ["GET", "HEAD"], "/accept": ["GET", "HEAD"],
};
export function isEntryRequest(pathname: string, method: string): boolean {
  return ENTRY_METHODS[pathname]?.includes(method) ?? false;
}
const isHealthRequest = (pathname: string, method: string) =>
  pathname === "/api/health" && (method === "GET" || method === "HEAD");
/** What stays open while public access is paused: the way in and the health
 * check, and beside them only the data-free files of public-assets. */
function staysOpenWhilePaused(pathname: string, method: string): boolean {
  return isEntryRequest(pathname, method) || isHealthRequest(pathname, method);
}
/** The address behind the framework's own spelling of one,
 * `/_next/data/<build><address>.json`. The router answers such a request as
 * the address itself, and a route the front check skips still reads the
 * spelling. */
export function spelledAddress(pathname: string): string {
  return /^\/_next\/data\/[^/]+(\/.*)\.json$/.exec(pathname)?.[1] ?? pathname;
}
/** Whether a pause of public access answers this request. Everything the
 * instance answers without a sign-in is paused unless the list above keeps
 * it open, so an address made public later is paused without a word here.
 * It goes by the address: once some method needs no sign-in there, every
 * request to it is paused. */
export function isPausedRequest(spelling: string, method: string): boolean {
  const pathname = spelledAddress(spelling);
  if (staysOpenWhilePaused(pathname, method)) return false;
  return [...HTTP_METHODS].map(candidate => candidate.toUpperCase())
    .some(candidate => isAnonymousOperation(pathname, candidate) && !staysOpenWhilePaused(pathname, candidate));
}
/** A page address under the published root: a published view or its not-found page. */
export function isPublishedPage(pathname: string): boolean {
  return /^\/v(?:\/.*)?$/.test(pathname);
}
/** Exact anonymous operation shapes also govern the OpenAPI security declarations. */
export function isAnonymousOperation(pathname: string, method: string): boolean {
  if (isEntryRequest(pathname, method)) return true;
  if (isHealthRequest(pathname, method)) return true;
  // Every page address under the published root is public: the root serves a
  // published view or its not-found page, and reads nothing private.
  if (isPublishedPage(pathname)) return method === "GET" || method === "HEAD";
  if (/^\/api\/published\/[^/]+$/.test(pathname)) return method === "GET" || method === "HEAD";
  if (/^\/api\/published\/[^/]+\/(?:extent|render)\/[^/]+$/.test(pathname) ||
      /^\/api\/published\/[^/]+\/widget-values$/.test(pathname)) return method === "POST";
  if (/^\/api\/published\/[^/]+\/tiles\/[^/]+\/[^/]+\/[^/]+\/[^/]+$/.test(pathname)) return method === "GET" || method === "HEAD";
  // A published page's satellite style and its tiles, under the token.
  if (/^\/api\/published\/[^/]+\/basemaps\/satellite(?:\/tiles\/[^/]+\/[^/]+\/[^/]+)?$/.test(pathname)) return method === "GET" || method === "HEAD";
  return false;
}

export function isAdminRequest(pathname: string): boolean {
  return pathname === "/users" || pathname === "/api/users" || pathname.startsWith("/api/users/") || pathname.startsWith("/api/instance/");
}

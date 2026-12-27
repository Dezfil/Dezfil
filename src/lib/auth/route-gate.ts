import { gateRequest } from "./gate";
import { authFailure, privateResponse } from "./http";

/** Excluded paths must gate before touching their body or resource. Carry the
 * gate's rolling cookie onto the final answer, including resource refusals.
 * An answer is never kept, but where the route says that it `keeps` some: its
 * work then sets the caching of every answer, refusals included. */
export async function withRouteGate(request: Request, work: () => Promise<Response>, { keeps = false } = {}): Promise<Response> {
  const gate = gateRequest(request);
  if (gate.headers.get("x-middleware-next") !== "1") return gate;
  let response: Response;
  try { response = await work(); }
  catch (error) { response = authFailure(error); keeps = false; }
  if (!keeps) privateResponse(response);
  for (const cookie of gate.headers.getSetCookie()) response.headers.append("set-cookie", cookie);
  return response;
}

/** Only transport/refusal exports may use this: no resource callback exists. */
export async function gateOnly(request: Request): Promise<Response> {
  return withRouteGate(request, async () => { throw new Error("A resource method needs its own handler"); });
}

/** Explicit HEAD retains GET admission and headers without a response body. */
export async function gateHead<C = undefined>(request: Request, get: (request: Request, context: C) => Promise<Response>, context?: C): Promise<Response> {
  const response = await get(request, context as C);
  await response.body?.cancel();
  return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers });
}

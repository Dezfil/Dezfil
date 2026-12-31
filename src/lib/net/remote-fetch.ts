import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import type { IncomingMessage } from "node:http";
import { ApiError } from "@/lib/api/errors";
import { egressBlockedError, isAddressAllowed, validatingLookup } from "./egress";
import { unreachedWords } from "./unreached";

/**
 * The outbound HTTP engine for user-directed fetches. Redirects are
 * followed manually so every hop re-enters the egress policy before it is
 * contacted; hostname admission happens inside the connect path (the
 * validating lookup), and IP literals — which Node connects to without a
 * lookup — are checked here before a request is issued.
 */

const MAX_REDIRECTS = 5;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

export interface RemoteResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  /** Live stream — consume it or destroy it. */
  body: IncomingMessage;
  finalUrl: string;
}

export interface OpenRemoteOptions {
  method?: "GET" | "HEAD" | "POST";
  /** What a POST sends (a query, say), with its length. A 307 or 308 keeps
   * the method and sends it again to the next hop; a 301, 302 or 303 asks
   * the next hop with a GET and no body, as browsers do. Every hop re-enters
   * the egress policy before anything is sent. */
  body?: string | Buffer;
  /** Overall deadline for the whole exchange — redirects and body included. */
  timeoutMs?: number;
  timeoutError?: () => ApiError;
  /** Extra request headers (an identifying User-Agent, an Accept
   * override). Sent on every hop — redirects stay within the same
   * trust decision the caller made. */
  headers?: Record<string, string>;
  /**
   * Abandon the exchange when this fires.
   *
   * **The deadline is not a substitute.** Without this, a caller who no longer
   * wants an answer — a cancelled batch, a superseded search — waits out the
   * whole timeout with a socket open and the provider's quota already spent.
   * The engine had no way to be told, which is what records; a batch geocode
   * cancelled halfway would otherwise keep asking.
   */
  signal?: AbortSignal;
  /** Told of each redirect answer before it is followed: its status and
   * headers, its body closed unread. For a caller that must know who
   * answered first, when what it is handed is the last hop's answer. */
  onRedirect?: (hop: { statusCode: number; headers: http.IncomingHttpHeaders }) => void;
}

/** The exchange stopped because its caller stopped wanting it. Coded rather
 * than a bare abort, so a caller can tell it from a transport failure and not
 * report a provider as broken when it was never given a chance to answer. */
export function abandonedError(): ApiError {
  return new ApiError(
    "remote_fetch_abandoned",
    "The request was abandoned before it finished.",
    499,
  );
}

function fetchFailed(message: string, cause?: unknown): ApiError {
  const error = new ApiError("remote_fetch_failed", message, 502);
  // The transport's own error, for a caller that must not repeat this
  // message (it names the host) but may name the failure's code.
  if (cause !== undefined) error.cause = cause;
  return error;
}

/** The transport's error code behind a failed exchange (ECONNREFUSED,
 * ENOTFOUND), or null: what a caller that names no address may say. */
export function transportCode(error: unknown): string | null {
  return codeOf((error as { cause?: unknown } | null)?.cause);
}

const codeOf = (error: unknown): string | null => {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" && /^[A-Z][A-Z_]+$/.test(code) ? code : null;
};

const sentAstray = (host: string) => `${host} sent the request on to something that is not a web address.`;

/** URL.hostname keeps brackets on IPv6 literals; strip for isIP/policy. */
function bareHost(parsed: URL): string {
  return parsed.hostname.replace(/^\[|\]$/g, "");
}

/**
 * Open a remote URL under the egress policy. Rejects with the uniform
 * `egress_blocked` error before contacting a blocked destination — on the
 * first hop or any redirect hop — and with `remote_fetch_failed` for
 * network-level failures. The optional deadline covers the whole exchange:
 * when it fires mid-body, the returned stream errors with the timeout error.
 */
export async function openRemote(
  url: string,
  options: OpenRemoteOptions = {},
): Promise<RemoteResponse> {
  let method = options.method ?? "GET";
  let body = method === "POST" ? options.body : undefined;
  let current = url;
  /** The host that was asked last: it is the one that a failure is about,
   * wherever the first address led. */
  let asked = "The address";
  const state: {
    error: ApiError | null;
    active: { destroy: (error?: Error) => void } | null;
  } = { error: null, active: null };
  let timer: NodeJS.Timeout | null = null;
  if (options.timeoutMs && options.timeoutMs > 0) {
    timer = setTimeout(() => {
      state.error =
        options.timeoutError?.() ??
        fetchFailed(`${asked} took too long to answer. Try again later.`);
      state.active?.destroy(state.error);
    }, options.timeoutMs);
    timer.unref();
  }
  // The caller's abandonment is the same event as the deadline's — the
  // exchange stops and the reason is coded — so it destroys the same
  // connection through the same handle, and a signal already aborted takes
  // effect before any socket opens.
  const onAbort = () => {
    state.error = state.error ?? abandonedError();
    state.active?.destroy(state.error);
  };
  if (options.signal) {
    if (options.signal.aborted) state.error = abandonedError();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }
  const clearDeadline = () => {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  };

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let parsed: URL;
      try {
        parsed = new URL(current);
      } catch {
        throw fetchFailed("This is not a complete web address.");
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw fetchFailed(hop === 0 ? "A web address begins with https:// or http://." : sentAstray(asked));
      }
      const host = bareHost(parsed);
      asked = parsed.host;
      // Node skips `lookup` for IP literals, so literals are checked here —
      // before any request exists.
      if (isIP(host) && !isAddressAllowed(host, host)) {
        throw egressBlockedError();
      }

      let response: IncomingMessage;
      try {
        response = await new Promise<IncomingMessage>((resolve, reject) => {
          if (state.error) {
            reject(state.error);
            return;
          }
          const engine = parsed.protocol === "https:" ? https : http;
          const headers: Record<string, string> = { accept: "*/*", ...options.headers };
          if (body === undefined) {
            // A hop asked without the body carries nothing that describes it.
            for (const name of Object.keys(headers)) if (/^content-(type|length)$/i.test(name)) delete headers[name];
          } else {
            headers["content-length"] = String(Buffer.byteLength(body));
          }
          const req = engine.request(
            parsed,
            {
              method,
              // Hostnames are admitted inside the connect path itself: a
              // name that only resolves into blocked space never opens a
              // socket, and the connected address is a validated one.
              ...(isIP(host) ? {} : { lookup: validatingLookup(host) }),
              headers,
            },
            resolve,
          );
          state.active = req;
          req.on("error", (error) => reject(state.error ?? error));
          req.end(body);
        });
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw fetchFailed(unreachedWords(asked, codeOf(error)), error);
      }
      state.active = response;
      // A destroy-with-error must never crash the process for want of a
      // listener; real consumers attach their own handlers on top.
      response.on("error", () => {});

      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (REDIRECT_STATUS.has(status) && location) {
        options.onRedirect?.({ statusCode: status, headers: response.headers });
        // A redirect may stream forever. Close it before replacing the
        // exchange's active handle; draining would leave it without an owner.
        await new Promise<void>((resolve) => {
          if (response.closed) resolve();
          else response.once("close", resolve);
          response.destroy();
        });
        if (state.error) throw state.error;
        try {
          current = new URL(location, parsed).toString();
        } catch {
          throw fetchFailed(sentAstray(asked));
        }
        // Only a 307 or a 308 keeps a POST and its body.
        if (method === "POST" && status !== 307 && status !== 308) {
          method = "GET";
          body = undefined;
        }
        continue;
      }
      // Success: the deadline keeps covering the body until the stream
      // closes — a hung transfer errors out instead of hanging the import.
      response.on("close", clearDeadline);
      return {
        statusCode: status,
        headers: response.headers,
        body: response,
        finalUrl: current,
      };
    }
    throw fetchFailed(`${asked} sent the request on more than ${MAX_REDIRECTS} times.`);
  } catch (error) {
    state.active?.destroy();
    clearDeadline();
    throw error;
  }
}

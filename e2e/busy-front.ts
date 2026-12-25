import { Agent, createServer, request as ask, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** What the stand-in does with a request in the app's place. */
export type Instead =
  /** A plain answer of its own, as a proxy gives it: no JSON, none of the app's words. */
  | { status: number; retryAfter?: number; body?: string }
  /** The connection ends without an answer: a server that is gone. */
  | "gone"
  /** The request waits, and goes to the app once the rule is lifted. */
  | "held"
  /** The app does what was asked, and the answer is lost on its way back. */
  | "lost";

export interface Asked { at: number; method: string; path: string; status: number | null; body: string }

/**
 * A stand-in for a proxy in front of the app, since a proxy's own answers
 * (busy, come back later) never come from the app itself. It passes every
 * request on as it came, until a test gives it a rule for some of them.
 */
export async function startFront(app: string) {
  const { hostname, port } = new URL(app);
  const agent = new Agent({ keepAlive: true });
  const seen: Asked[] = [];
  let rule: ((asked: { method: string; path: string; body: string }) => Instead | null) | null = null;
  let held: (() => void)[] = [];

  const pass = (req: IncomingMessage, res: ServerResponse, body: Buffer, line: Asked, lose = false) => {
    const on = ask({ hostname, port, method: req.method, path: req.url, headers: req.headers, agent }, (answer) => {
      line.status = answer.statusCode ?? null;
      if (lose) { answer.resume(); answer.on("end", () => req.socket.destroy()); return; }
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    on.on("error", () => res.destroy());
    res.on("close", () => { if (!res.writableFinished) on.destroy(); });
    on.end(body);
  };

  const server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (part: Buffer) => parts.push(part));
    req.on("end", () => {
      const body = Buffer.concat(parts);
      const line: Asked = { at: Date.now(), method: req.method ?? "GET", path: req.url ?? "/", status: null, body: body.subarray(0, 4000).toString("utf8") };
      seen.push(line);
      const instead = rule?.({ method: line.method, path: line.path, body: line.body }) ?? null;
      if (instead === null) return pass(req, res, body, line);
      if (instead === "gone") { req.socket.destroy(); return; }
      if (instead === "lost") return pass(req, res, body, line, true);
      if (instead === "held") { held.push(() => pass(req, res, body, line)); return; }
      line.status = instead.status;
      res.writeHead(instead.status, {
        "content-type": "text/plain; charset=utf-8", "cache-control": "no-store",
        ...(instead.retryAfter === undefined ? {} : { "retry-after": String(instead.retryAfter) }),
      });
      res.end(instead.body ?? "Come back later.");
    });
  });
  server.keepAliveTimeout = 60_000;
  await new Promise<void>((resolve) => { server.listen(0, hostname, resolve); });

  return {
    /** The same host as the app's, so its cookies hold here too. */
    url: `http://${hostname}:${(server.address() as AddressInfo).port}`,
    /** Every request that came, oldest first. */
    seen,
    /** From now on: what to do instead of passing a request on, or null to pass all. */
    answer(next: typeof rule) {
      rule = next;
      const waiting = held;
      held = [];
      for (const go of waiting) go();
    },
    async close() {
      agent.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    },
  };
}
export type Front = Awaited<ReturnType<typeof startFront>>;

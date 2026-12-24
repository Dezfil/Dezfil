import type { Database } from "better-sqlite3";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { mintPictureCredential } from "@/lib/pictures/credential";
import { rateLimit, rateLimitEntryCount, resetRateLimits } from "@/lib/publish/rate-limit";
import { mcpResult } from "@/lib/mcp/result";
import { SETTING_CATALOGUE } from "@/lib/settings/catalogue";
import { activateSettingsStore } from "@/lib/settings/store";
import { executeTool } from "@/lib/tools/execute";
import { buildTools } from "@/lib/tools/tools";
import { PATCH } from "@/app/api/instance/settings/route";
import * as extent from "@/app/api/published/[token]/extent/[layerId]/route";
import * as render from "@/app/api/published/[token]/render/[layerId]/route";
import * as widgets from "@/app/api/published/[token]/widget-values/route";
import { config, proxy } from "@/proxy";
import nextConfig from "../../../next.config";
import { instanceSettingsFixture } from "../../../test-support/instance-settings";
import { routerMatches } from "../../../test-support/router-match";
import { accountingSource } from "./source-group";

/**
 * The paused answer of the published side: one answer for a kind of
 * address, whoever asks and whatever for, given before anything is looked
 * up. Each request goes the way the router sends it, through the front
 * check, or to the operation's own route where the front skips it.
 */

const VARIABLE = "DEZFIL_PAUSE_PUBLIC_ACCESS";
const ORIGIN = "http://instance.test";
const LIVE = "live-publication-token", DEAD = "dead-publication-token", NEVER = "never-issued-token";
let f: ReturnType<typeof instanceSettingsFixture>;
let mapId: string;
beforeEach(() => {
  f = instanceSettingsFixture();
  resetRateLimits();
  mapId = "paused-map";
  const now = new Date().toISOString();
  f.db.prepare(`INSERT INTO maps (id, name, owner_id, created_at, updated_at) VALUES (?, 'Paused', 'admin', ?, ?)`).run(mapId, now, now);
  f.db.prepare("INSERT INTO map_pictures (map_id, digest, drawing_changed_at, requested_at, next_attempt_at) VALUES (?, 'digest', 0, 0, 0)").run(mapId);
});
afterEach(() => { resetRateLimits(); f.close(); });

type Handlers = Record<string, (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>>;
const SKIPPED: [RegExp, Handlers][] = [
  [/\/extent\/[^/]+$/, extent as unknown as Handlers], [/\/render\/[^/]+$/, render as unknown as Handlers], [/\/widget-values$/, widgets as unknown as Handlers],
];
/** One request, answered where the router sends it. */
async function ask(pathname: string, init: RequestInit = {}, stamped = true): Promise<Response> {
  const plain = new Request(ORIGIN + pathname, init);
  const request = stamped ? socketRequest(plain) : plain;
  if (routerMatches({ config, nextConfig, url: pathname })) return proxy(new NextRequest(request));
  const handlers = SKIPPED.find(([pattern]) => pattern.test(new URL(request.url).pathname))![1];
  return handlers[request.method](request, { params: Promise.resolve({ token: pathname.split("/")[3], layerId: "layer" }) });
}

const OPERATIONS: [string[], (token: string) => string][] = [
  [["GET", "HEAD"], token => `/api/published/${token}`],
  [["POST"], token => `/api/published/${token}/extent/layer`],
  [["POST"], token => `/api/published/${token}/widget-values`],
  [["POST"], token => `/api/published/${token}/render/layer`],
  [["GET", "HEAD"], token => `/api/published/${token}/tiles/layer/0/0/0`],
  [["GET", "HEAD"], token => `/api/published/${token}/basemaps/satellite`],
  [["GET", "HEAD"], token => `/api/published/${token}/basemaps/satellite/tiles/0/0/0`],
];
const PAGES = (token: string) => [`/v/${token}`, `/v/${token}?embed=1`, "/v", `/v/${token}/deeper`, `/v/${token}/deeper/still`, "/v/paused"];

async function expectPausedOperation(response: Response, label: string, method = "GET") {
  expect.soft(response.status, label).toBe(503);
  expect.soft(response.headers.get("cache-control"), label).toBe("private, no-store");
  expect.soft(response.headers.get("retry-after"), label).toBeNull();
  expect.soft(response.headers.get("set-cookie"), label).toBeNull();
  expect.soft(response.headers.get("etag"), label).toBeNull();
  expect.soft(response.headers.get("x-middleware-next"), label).toBeNull();
  if (method !== "HEAD") expect.soft(await response.json(), label).toEqual({ error: { code: "public_access_paused", message: "Public access to this instance is paused." } });
}
function expectPausedPage(response: Response, label: string, policy: string | null = null) {
  // The page's own address is let through to it, never sent on to itself.
  const own = /(?:^| )\/v\/paused$/.test(label);
  expect.soft(response.status, label).toBe(503);
  expect.soft(response.headers.get("x-middleware-rewrite"), label).toBe(own ? null : `${ORIGIN}/v/paused`);
  expect.soft(response.headers.get("x-middleware-next"), label).toBe(own ? "1" : null);
  expect.soft(response.headers.get("cache-control"), label).toBe("private, no-store");
  expect.soft(response.headers.get("content-security-policy"), label).toBe(policy);
  expect.soft(response.headers.get("set-cookie"), label).toBeNull();
}

/** The store, refusing every statement but the one read a page may make. */
function closedStore(db: Database) {
  const allowed = "SELECT key, value FROM workspace_settings";
  const reads: string[] = [], prepare = db.prepare.bind(db);
  vi.spyOn(db, "prepare").mockImplementation(((sql: string) => {
    if (sql !== allowed) throw new Error(`A paused answer read the store: ${sql}`);
    reads.push(sql);
    return prepare(sql);
  }) as Database["prepare"]);
  return reads;
}

describe("while public access is paused", () => {
  beforeEach(() => { vi.stubEnv(VARIABLE, "1"); });

  it("gives every published operation the paused answer, by each method it takes and any other", async () => {
    const reads = closedStore(f.db);
    for (const token of [LIVE, DEAD, NEVER]) for (const [admitted, address] of OPERATIONS) {
      for (const method of new Set([...admitted, "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])) {
        await expectPausedOperation(await ask(address(token), { method }), `${method} ${address(token)}`, method);
      }
    }
    expect(reads).toEqual([]);
  });

  it("gives every address of the published page the paused page, never the not-found page, by any method", async () => {
    const reads = closedStore(f.db);
    for (const token of [LIVE, DEAD, NEVER]) for (const pathname of PAGES(token)) for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE"]) {
      expectPausedPage(await ask(pathname, { method }), `${method} ${pathname}`);
    }
    // The embedding rule alone, once for each page.
    expect(new Set(reads)).toEqual(new Set(["SELECT key, value FROM workspace_settings"]));
  });

  it("asks nothing of the caller: a session, a token, the picture work's credential, a stored entity tag, any body", async () => {
    const picture = mintPictureCredential(mapId, Date.now() + 60_000, f.db);
    const session = { cookie: `dezfil_session=${f.admin.secret}`, origin: ORIGIN };
    const callers: Record<string, string>[] = [
      session, { ...session, origin: "https://elsewhere.test" }, { authorization: `Bearer ${f.token.secret}` }, { authorization: "Bearer invalid" },
      { "x-dezfil-picture-work": picture }, { "x-dezfil-picture-work": "invalid" }, { "if-none-match": "*" },
    ];
    const reads = closedStore(f.db);
    for (const headers of callers) for (const token of [LIVE, NEVER]) {
      const label = `${Object.keys(headers)} ${token}`;
      for (const [[method], address] of OPERATIONS) {
        for (const body of method === "POST" ? ["{}", "{", "", '{"selections":7}'] : [undefined]) {
          await expectPausedOperation(await ask(address(token), { method, headers, body }), `${label} ${method} ${address(token)} ${body}`);
        }
      }
      for (const method of ["GET", "POST"]) for (const pathname of PAGES(token)) {
        expectPausedPage(await ask(pathname, { method, headers }), `${label} ${method} ${pathname}`);
      }
    }
    expect(new Set(reads)).toEqual(new Set(["SELECT key, value FROM workspace_settings"]));
  });

  it("comes before the published side's own refusals and charges no budget", async () => {
    vi.stubEnv("DEZFIL_PUBLIC_RATE_LIMIT", "1");
    vi.stubEnv("DEZFIL_PUBLIC_TILE_RATE_LIMIT", "1");
    const buckets = ["pub", "tile"].map(bucket => `${bucket}:${accountingSource("127.0.0.1")}`);
    for (const bucket of buckets) { expect(rateLimit(bucket, Date.now(), 1)).toBe(true); expect(rateLimit(bucket, Date.now(), 1)).toBe(false); }
    for (const [[method], address] of OPERATIONS) {
      await expectPausedOperation(await ask(address(LIVE), { method }), `spent ${address(LIVE)}`);
      // No socket behind this one: the instance cannot tell where it came from.
      await expectPausedOperation(await ask(address(LIVE), { method }, false), `unknown source ${address(LIVE)}`);
    }
    for (const pathname of PAGES(LIVE)) expectPausedPage(await ask(pathname, {}, false), `unknown source ${pathname}`);
    expect(rateLimitEntryCount()).toBe(buckets.length);
    resetRateLimits();
    for (const [[method], address] of OPERATIONS) await ask(address(LIVE), { method });
    expect(rateLimitEntryCount()).toBe(0);
  });

  it("tells the page nothing of the request that could make something else answer in its place", async () => {
    const response = await ask(`/v/${LIVE}`, { method: "POST", headers: { "user-agent": "reader", cookie: `dezfil_session=${f.admin.secret}`,
      "next-action": "0".repeat(42), "content-type": "multipart/form-data; boundary=x", "if-none-match": "*", range: "bytes=0-1" } });
    expectPausedPage(response, "posted form");
    expect(response.headers.get("x-middleware-override-headers")!.split(",").sort()).toEqual(["host", "user-agent"]);
  });

  it("frames the paused page as the embedding rule frames the published one", async () => {
    activateSettingsStore(f.db);
    for (const [embedding, policy] of [["any", null], ["off", "frame-ancestors 'none'"], ["listed", "frame-ancestors https://www.stadtwerke.example"]] as const) {
      const saved = await PATCH(socketRequest(new Request(`${ORIGIN}/api/instance/settings`, { method: "PATCH",
        headers: { cookie: `dezfil_session=${f.admin.secret}`, origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ "publishing.embedding": embedding, "publishing.embedSites": ["https://www.stadtwerke.example"] }) })));
      expect(saved.status).toBe(200);
      for (const pathname of PAGES(LIVE)) expectPausedPage(await ask(pathname), `${embedding} ${pathname}`, policy);
    }
  });

  it("reaches an agent as its own code through the two tools that read the published side, over MCP too", async () => {
    const tools = buildTools().filter(tool => tool.path.startsWith("/api/published/"));
    expect(tools.map(tool => tool.name).sort()).toEqual(["published_layer_extent", "view_published_map"]);
    for (const tool of tools) for (const token of [LIVE, NEVER]) {
      const result = await executeTool(tool, { token, layerId: "layer" }, ORIGIN, (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        return ask(url.pathname + url.search, init);
      }) as typeof fetch, { authorization: `Bearer ${f.token.secret}` });
      expect.soft(result, `${tool.name} ${token}`).toMatchObject({ ok: false, status: 503, body: { error: { code: "public_access_paused" } } });
      const wire = mcpResult(tool, result, null);
      expect.soft(wire.isError, tool.name).toBe(true);
      expect.soft(JSON.stringify(wire.content), tool.name).toContain("public_access_paused");
    }
  });

  it("leaves the way in, the health check and the data-free files as they are", async () => {
    const open = ["/setup", "/sign-in", "/accept", "/api/auth/entry", "/api/health", "/icon.svg", "/maki/marker.svg", "/entry/river-delta.webp", "/_next/static/chunks/app.js"];
    const answers = async () => Promise.all(open.map(async pathname => {
      const response = await ask(pathname);
      return [pathname, response.status, [...response.headers]];
    }));
    const paused = await answers();
    vi.stubEnv(VARIABLE, undefined);
    expect(await answers()).toEqual(paused);
    expect(paused.filter(([, status]) => status === 200).map(([pathname]) => pathname)).toEqual(expect.arrayContaining(open.slice(2)));
  });

  it("leaves signed-in work and its refusals as they are", async () => {
    const cookie = `dezfil_session=${f.admin.secret}`;
    for (const pathname of ["/maps", "/api/config", "/api/maps", "/render/fixture"]) {
      expect.soft((await ask(pathname, { headers: { cookie, origin: ORIGIN } })).headers.get("x-middleware-next"), pathname).toBe("1");
      expect.soft((await ask(pathname)).status, pathname).toBe(pathname.startsWith("/api/") ? 401 : 307);
    }
    const picture = { "x-dezfil-picture-work": mintPictureCredential(mapId, Date.now() + 60_000, f.db) };
    for (const pathname of [`/render/${mapId}`, `/api/maps/${mapId}`]) expect.soft((await ask(pathname, { headers: picture })).headers.get("x-middleware-next"), pathname).toBe("1");
  });
});

describe("the values of the variable", () => {
  it.each([undefined, "", "0", "false", "off", "FALSE", " off "])("leaves every public address as it is for %j", async raw => {
    vi.stubEnv(VARIABLE, raw);
    for (const pathname of [...PAGES(NEVER), `/api/published/${NEVER}`, `/api/published/${NEVER}/tiles/layer/0/0/0`, `/api/published/${NEVER}/basemaps/satellite`]) {
      const response = await ask(pathname);
      expect.soft(response.headers.get("x-middleware-next"), pathname).toBe("1");
      expect.soft(response.status, pathname).toBe(200);
    }
    for (const suffix of ["/extent/layer", "/widget-values", "/render/layer"]) {
      expect.soft((await ask(`/api/published/${NEVER}${suffix}`, { method: "POST", body: "{}" })).status, suffix).toBe(404);
    }
  });
  it.each(["no", "flase", "1", "true", "yes", "  "])("pauses for %j", async raw => {
    vi.stubEnv(VARIABLE, raw);
    await expectPausedOperation(await ask(`/api/published/${NEVER}`), JSON.stringify(raw));
    await expectPausedOperation(await ask(`/api/published/${NEVER}/widget-values`, { method: "POST" }), JSON.stringify(raw));
    expectPausedPage(await ask(`/v/${NEVER}`), JSON.stringify(raw));
  });
});

it("is a variable alone: the catalogue lets nothing store it", () => {
  const definition = SETTING_CATALOGUE.find(entry => entry.environment === VARIABLE)!;
  expect(definition).toMatchObject({ key: "pausePublicAccess", kind: "boolean", editable: false, changedBy: "deployment", defaultValue: false });
  expect(definition.write).toBeUndefined();
});

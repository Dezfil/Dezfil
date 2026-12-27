import type { Database } from "better-sqlite3";
import { NextRequest, NextResponse } from "next/server";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { mintPictureCredential } from "@/lib/pictures/credential";
import { rateLimit, rateLimitEntryCount, resetRateLimits } from "@/lib/publish/rate-limit";
import { createMap } from "@/lib/map-service";
import { mcpResult } from "@/lib/mcp/result";
import { documentFacts } from "@/lib/metadata/document-facts";
import { publishMap, unpublishMap } from "@/lib/publish/publication-state";
import { SETTING_CATALOGUE } from "@/lib/settings/catalogue";
import { activateSettingsStore } from "@/lib/settings/store";
import { executeTool } from "@/lib/tools/execute";
import { buildTools } from "@/lib/tools/tools";
import { PATCH } from "@/app/api/instance/settings/route";
import PublishedPage from "@/app/v/[token]/page";
import * as pausedPage from "@/app/v/paused/page";
import * as view from "@/app/api/published/[token]/route";
import * as satellite from "@/app/api/published/[token]/basemaps/satellite/route";
import * as satelliteTile from "@/app/api/published/[token]/basemaps/satellite/tiles/[z]/[x]/[y]/route";
import * as extent from "@/app/api/published/[token]/extent/[layerId]/route";
import * as render from "@/app/api/published/[token]/render/[layerId]/route";
import * as tile from "@/app/api/published/[token]/tiles/[layerId]/[z]/[x]/[y]/route";
import * as widgets from "@/app/api/published/[token]/widget-values/route";
import { config, proxy } from "@/proxy";
import nextConfig from "../../../next.config";
import { instanceSettingsFixture } from "../../../test-support/instance-settings";
import { routerMatches } from "../../../test-support/router-match";
import * as gate from "./gate";
import { accountScope } from "./scope";
import { accountingSource } from "./source-group";

/**
 * The paused answer of the published side: one answer for a kind of
 * address, whoever asks and whatever for, given before anything is looked
 * up. Each request goes the way the router sends it, through the front
 * check, or to the operation's own route where the front skips it.
 */

vi.mock("@/components/viewer/PublishedView", () => ({ PublishedView: () => null }));

const VARIABLE = "DEZFIL_PAUSE_PUBLIC_ACCESS";
const ORIGIN = "http://instance.test";
const NEVER = "never-issued-token";
/** The framework's own spellings of an address. The router reads the address
 * behind each, and a route the front skips still sees the spelling. */
const spellings = (pathname: string) => [pathname, `/_next/data/build${pathname}.json`, `/_next/data/build/index${pathname}.json`];
const behind = (pathname: string) => pathname.replace(/^\/_next\/data\/build(?:\/index)?(.*)\.json$/, "$1");
let f: ReturnType<typeof instanceSettingsFixture>;
/** A published map's link, and one whose map was taken down since. */
let LIVE: string, DEAD: string, mapId: string;
beforeEach(() => {
  f = instanceSettingsFixture();
  resetRateLimits();
  const scope = accountScope(f.context), [published, withdrawn] = ["Paused", "Withdrawn"].map(name => createMap(scope, name).id);
  const read = (id: string) => ({ expectedRevision: documentFacts({ kind: "map", id }).editRevision });
  [LIVE, DEAD] = [published, withdrawn].map(id => publishMap(scope, id, {}, read(id)).token);
  unpublishMap(scope, withdrawn, read(withdrawn));
  mapId = published;
  f.db.prepare("INSERT INTO map_pictures (map_id, digest, drawing_changed_at, requested_at, next_attempt_at) VALUES (?, 'digest', 0, 0, 0)").run(mapId);
});
afterEach(() => { resetRateLimits(); f.close(); });

type Handlers = Record<string, (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>>;
const SKIPPED: [RegExp, Handlers][] = [
  [/\/extent\/[^/]+$/, extent as unknown as Handlers], [/\/render\/[^/]+$/, render as unknown as Handlers], [/\/widget-values$/, widgets as unknown as Handlers],
];
/** One request, answered where the router sends it. */
async function ask(pathname: string, init: RequestInit = {}, stamped = true, origin = ORIGIN): Promise<Response> {
  const address = behind(pathname), front = routerMatches({ config, nextConfig, url: address });
  const plain = new Request(origin + (front ? address : pathname), init);
  const request = stamped ? socketRequest(plain) : plain;
  if (front) return proxy(new NextRequest(request));
  const handlers = SKIPPED.find(([pattern]) => pattern.test(new URL(plain.url, origin).pathname.replace(/\.json$/, "")))![1];
  return handlers[request.method](request, { params: Promise.resolve({ token: address.split("/")[3], layerId: "layer" }) });
}

const OPERATIONS: [string[], (token: string) => string][] = [
  [["GET", "HEAD"], token => `/api/published/${token}`],
  [["POST"], token => `/api/published/${token}/extent/layer`],
  [["GET", "HEAD", "POST"], token => `/api/published/${token}/widget-values`],
  [["POST"], token => `/api/published/${token}/render/layer`],
  [["GET", "HEAD"], token => `/api/published/${token}/tiles/layer/0/0/0`],
  [["GET", "HEAD"], token => `/api/published/${token}/basemaps/satellite`],
  [["GET", "HEAD"], token => `/api/published/${token}/basemaps/satellite/tiles/0/0/0`],
];
/** The published side's own handlers, each by the method it takes, in the order above. */
const HANDLERS = [view, extent, widgets, render, tile, satellite, satelliteTile] as unknown as Handlers[];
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
/** The paused page, or for a method that reads no page the status alone. */
function expectPausedPage(response: Response, pathname: string, label = pathname, { method = "GET", policy = null as string | null, served = `${ORIGIN}/v/paused` } = {}) {
  const reads = method === "GET" || method === "HEAD";
  // The page's own address is let through to it, never sent on to itself.
  const own = pathname === "/v/paused";
  expect.soft(response.status, label).toBe(503);
  expect.soft(response.body, label).toBeNull();
  expect.soft(response.headers.get("x-middleware-rewrite"), label).toBe(reads && !own ? served : null);
  expect.soft(response.headers.get("x-middleware-next"), label).toBe(reads && own ? "1" : null);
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
        for (const pathname of spellings(address(token))) await expectPausedOperation(await ask(pathname, { method }), `${method} ${pathname}`, method);
      }
    }
    expect(reads).toEqual([]);
  });

  it("gives every address of the published page the paused page, never the not-found page, by any method", async () => {
    const reads = closedStore(f.db);
    for (const token of [LIVE, DEAD, NEVER]) for (const pathname of PAGES(token)) for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      expectPausedPage(await ask(pathname, { method }), pathname, `${method} ${pathname}`, { method });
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
    for (const headers of callers) for (const token of [LIVE, DEAD, NEVER]) {
      const label = `${Object.keys(headers)} ${token}`;
      for (const [[method], address] of OPERATIONS) {
        for (const body of method === "POST" ? ["{}", "{", "", '{"selections":7}'] : [undefined]) {
          for (const pathname of spellings(address(token))) {
            await expectPausedOperation(await ask(pathname, { method, headers, body }), `${label} ${method} ${pathname} ${body}`);
          }
        }
      }
      for (const method of ["GET", "POST"]) for (const pathname of PAGES(token)) {
        expectPausedPage(await ask(pathname, { method, headers }), pathname, `${label} ${method} ${pathname}`, { method });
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
    for (const pathname of PAGES(LIVE)) expectPausedPage(await ask(pathname, {}, false), pathname, `unknown source ${pathname}`);
    expect(rateLimitEntryCount()).toBe(buckets.length);
    resetRateLimits();
    for (const [[method], address] of OPERATIONS) await ask(address(LIVE), { method });
    expect(rateLimitEntryCount()).toBe(0);
  });

  it("is asked by each published operation itself, before its source, its budget and any lookup", async () => {
    // As if the front had let every request through.
    vi.spyOn(gate, "gateRequest").mockImplementation(() => NextResponse.next());
    vi.spyOn(console, "error").mockImplementation(() => {}); // An operation that reads the closed store answers 500, and says so here alone.
    const reads = closedStore(f.db);
    for (const token of [LIVE, DEAD, NEVER]) for (const [index, [[method], address]] of OPERATIONS.entries()) for (const stamped of [true, false]) {
      const plain = new Request(ORIGIN + address(token), { method, headers: { "if-none-match": "*" } });
      const response = await HANDLERS[index][method](stamped ? socketRequest(plain) : plain,
        { params: Promise.resolve({ token, layerId: "layer", z: "0", x: "0", y: "0" }) });
      await expectPausedOperation(response, `${method} ${address(token)}${stamped ? "" : " from an unknown source"}`);
    }
    expect(reads).toEqual([]);
    expect(rateLimitEntryCount()).toBe(0);
  });

  it("is asked by the published page itself, which shows the paused page's words in place of any map", async () => {
    const page = async (token: string, embed?: string) => renderToStaticMarkup(await PublishedPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({ embed }) }) as ReactElement);
    vi.stubEnv(VARIABLE, undefined);
    expect(await page(LIVE)).not.toContain("Map unavailable");
    for (const token of [DEAD, NEVER]) await expect(page(token)).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    vi.stubEnv(VARIABLE, "1");
    const reads = closedStore(f.db), paused = renderToStaticMarkup(pausedPage.default());
    expect(paused).toContain("Map unavailable");
    for (const token of [LIVE, DEAD, NEVER]) for (const embed of [undefined, "1"]) expect.soft(await page(token, embed), `${token} ${embed}`).toBe(paused);
    expect(reads).toEqual([]);
  });

  it("tells the page nothing of the request that could make something else answer in its place", async () => {
    const headers = { "user-agent": "reader", cookie: `dezfil_session=${f.admin.secret}`, "if-none-match": "*", range: "bytes=0-1", rsc: "1", "next-action": "0".repeat(42) };
    // Sent on to the page, and at the page's own address let through to it.
    for (const pathname of [`/v/${LIVE}`, "/v/paused"]) {
      const response = await ask(pathname, { headers });
      expectPausedPage(response, pathname);
      expect.soft(response.headers.get("x-middleware-override-headers")?.split(",").sort(), pathname).toEqual(["host", "user-agent"]);
    }
  });

  it("asks for the page without TLS where the framework asks this server for it", async () => {
    // Bound to 127.0.0.1 behind a proxy that ends TLS, the framework hands
    // the check this origin and takes any rewrite to it for another server's.
    const served = "http://localhost:3000/v/paused";
    for (const pathname of PAGES(LIVE)) for (const origin of ["https://localhost:3000", "http://localhost:3000"]) {
      expectPausedPage(await ask(pathname, {}, true, origin), pathname, `${origin}${pathname}`, { served });
    }
    // Any other name keeps the rewrite inside, as the framework compares it.
    expectPausedPage(await ask(`/v/${LIVE}`, {}, true, "https://instance.test"), `/v/${LIVE}`, "another name", { served: "https://instance.test/v/paused" });
  });

  it("draws the page at each request, so no answer of the build stands in for it", () => {
    expect(pausedPage.dynamic).toBe("force-dynamic");
    expect(renderToStaticMarkup(pausedPage.default())).toContain("Map unavailable");
    vi.stubEnv(VARIABLE, undefined);
    expect(() => pausedPage.default()).toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
  });

  it("frames the paused page as the embedding rule frames the published one", async () => {
    activateSettingsStore(f.db);
    for (const [embedding, policy] of [["any", null], ["off", "frame-ancestors 'none'"], ["listed", "frame-ancestors https://www.stadtwerke.example"]] as const) {
      const saved = await PATCH(socketRequest(new Request(`${ORIGIN}/api/instance/settings`, { method: "PATCH",
        headers: { cookie: `dezfil_session=${f.admin.secret}`, origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ "publishing.embedding": embedding, "publishing.embedSites": ["https://www.stadtwerke.example"] }) })));
      expect(saved.status).toBe(200);
      for (const pathname of PAGES(LIVE)) expectPausedPage(await ask(pathname), pathname, `${embedding} ${pathname}`, { policy });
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
    // The three kinds of link are three: only the pause makes them one.
    const statuses = [LIVE, DEAD, NEVER].map(async token => (await ask(`/api/published/${token}/widget-values`, { method: "POST", body: "{}" })).status);
    expect(await Promise.all(statuses)).toEqual([200, 404, 404]);
  });
  it.each(["no", "flase", "1", "true", "yes", "  "])("pauses for %j", async raw => {
    vi.stubEnv(VARIABLE, raw);
    await expectPausedOperation(await ask(`/api/published/${NEVER}`), JSON.stringify(raw));
    await expectPausedOperation(await ask(`/api/published/${NEVER}/widget-values`, { method: "POST" }), JSON.stringify(raw));
    expectPausedPage(await ask(`/v/${NEVER}`), `/v/${NEVER}`, JSON.stringify(raw));
  });
});

it("is a variable alone: the catalogue lets nothing store it", () => {
  const definition = SETTING_CATALOGUE.find(entry => entry.environment === VARIABLE)!;
  expect(definition).toMatchObject({ key: "pausePublicAccess", kind: "boolean", editable: false, changedBy: "deployment", defaultValue: false });
  expect(definition.write).toBeUndefined();
});

import type { Database } from "better-sqlite3";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { MAKI_GLYPHS } from "@/lib/maki";
import * as metadata from "@/lib/metadata/db";
import * as admission from "@/lib/publish/source-admission";
import { config, proxy } from "@/proxy";
import nextConfig from "../../../next.config";
import { appAddresses, type AppAddress } from "../../../test-support/app-addresses";
import { routerMatches } from "../../../test-support/router-match";
import * as gate from "./gate";
import * as pause from "./public-pause";
import { isAnonymousOperation } from "./request-policy";

/**
 * Every address the app's own tree answers, asked while public access is
 * paused and without a credential, the way the router delivers it: through
 * the front check where the router runs it, through the route itself where
 * it does not. Each gives the paused answer or the sign-in refusal, or it is
 * on the list below. An address made public later is paused from the day it
 * ships; one that is to stay open is added here on purpose.
 *
 * What it does not see: every parameter is the word "fixture", so an address
 * admitted for one shape of a parameter alone reads as the sign-in refusal
 * here; and a file is asked for only if public/ holds it as this runs, so a
 * rule of public-assets that admits a file made later is neither walked nor
 * paused.
 */

/** What stays open during a pause, whole. A GET stands for its HEAD too. */
const STAYS_OPEN = new Set([
  // The way in.
  "GET /setup", "GET /sign-in", "GET /accept", "GET /arrive", "GET /api/auth/entry",
  "POST /api/auth/setup", "POST /api/auth/sign-in", "POST /api/auth/redeem", "POST /api/auth/link",
  "POST /api/auth/external/start", "POST /api/auth/external/arrive",
  // The router hands the arrival page every method; it holds nothing of the instance.
  ...["OPTIONS", "POST", "PUT", "PATCH", "DELETE"].map(method => `${method} /arrive`),
  // The health check, which says that the pause is on.
  "GET /api/health",
  // The app's own files, which hold no data.
  "GET /icon.svg", "GET /shell-sheet-light.svg", "GET /shell-sheet-dark.svg", "GET /entry/river-delta.webp",
  "GET /basemaps/thumbs/light.webp", "GET /basemaps/thumbs/dark.webp", "GET /basemaps/thumbs/streets.webp", "GET /basemaps/thumbs/satellite.webp",
  "GET /workers/maplibre-gl-6.22.0/maplibre-gl-worker.mjs", "GET /workers/maplibre-gl-6.22.0/maplibre-gl-shared.mjs",
  "GET /workers/loaders.gl-mvt-worker-4.5.4.js",
  ...MAKI_GLYPHS.map(name => `GET /maki/${name}.svg`),
  // The old address of the API reference, sent on before anything else is asked.
  "GET /docs",
]);

const ORIGIN = "http://instance.test";
const METHODS = { operation: ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"], page: ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"], file: ["GET", "HEAD"], redirect: ["GET"] };
type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** The two places the paused refusal is made, for an answer that cannot say
 * itself what it is: a route's own HEAD has no body. */
let refusals: { mock: { calls: unknown[] }; mockClear: () => unknown }[];
let db: Database;
beforeEach(() => {
  refusals = [vi.spyOn(pause, "pausedAnswer"), vi.spyOn(pause, "publicAccessPausedError")];
  db = metadata.open(":memory:");
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "1");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); db.close(); });

const asked = ({ pathname }: AppAddress, method: string) => socketRequest(new Request(ORIGIN + pathname, { method, ...(method === "POST" ? { body: "{}" } : {}) }));

/** The answer as the router delivers it, or why nothing could be asked. */
async function answer(address: AppAddress, method: string): Promise<Response | string> {
  if (address.kind === "redirect") return "the configuration answers it before any check";
  if (routerMatches({ config, nextConfig, url: address.pathname })) return proxy(new NextRequest(asked(address, method)));
  if (address.kind !== "operation" || !address.file) return "the front skips it, and nothing else asks for a sign-in";
  return await routeAnswer(address, method) ?? "the front skips it, and its route leaves this method to the framework";
}

/** The answer of the operation's own route, if it takes the method. */
async function routeAnswer(address: AppAddress & { kind: "operation" }, method: string): Promise<Response | undefined> {
  const handlers = await import(/* @vite-ignore */ address.file!) as Record<string, Handler | undefined>;
  const handler = handlers[method] ?? (method === "HEAD" ? handlers.GET : undefined);
  refusals.forEach((made) => made.mockClear());
  return handler?.(asked(address, method), { params: Promise.resolve({ token: "fixture", layerId: "fixture", z: "0", x: "0", y: "0" }) });
}

/** The paused answer, the sign-in refusal, or what it was instead. */
async function reading(answered: Response | string, method: string, { kind, pathname }: AppAddress): Promise<string> {
  if (typeof answered === "string") return answered;
  const { status, headers } = answered;
  // Whatever is asked of a page but to read it gets the status alone.
  if (status === 503 && kind === "page" && method !== "GET" && method !== "HEAD" && !answered.body) return "paused";
  // The paused page's own address is let through to it, under its status.
  if (status === 503 && pathname === "/v/paused" && headers.get("x-middleware-next") === "1") return "paused";
  if (headers.get("x-middleware-next") === "1") return "the front lets it through";
  if (status === 503 && headers.get("x-middleware-rewrite") === `${ORIGIN}/v/paused`) return "paused";
  if (status === 307 && [`${ORIGIN}/setup`, `${ORIGIN}/sign-in`].includes(headers.get("location")!)) return "sign-in";
  const code = await answered.json().then(body => body?.error?.code, () => null);
  if (status === 503 && (code === "public_access_paused" || (method === "HEAD" && !answered.body && refusals.some((made) => made.mock.calls.length)))) return "paused";
  if (status === 401 && (code === "authentication_required" || method === "HEAD")) return "sign-in";
  return `it answers ${status} ${code ?? ""}`.trim();
}

it("pauses every address the app answers without a sign-in, but for the list of what stays open", async () => {
  const addresses = await appAddresses(), problems: string[] = [], met = new Set<string>();
  const kinds = Object.groupBy(addresses, address => address.kind);
  expect(kinds.operation!.length).toBeGreaterThan(100);
  expect(kinds.page!.length).toBeGreaterThan(20);
  expect(kinds.file!.length).toBeGreaterThan(MAKI_GLYPHS.length);
  expect(kinds.redirect!.length).toBeGreaterThan(0);
  let paused = 0;
  for (const address of addresses) for (const method of METHODS[address.kind]) {
    const name = `${method} ${address.pathname}`, entry = `${method === "HEAD" ? "GET" : method} ${address.pathname}`;
    const read = await reading(await answer(address, method), method, address);
    if (read === "paused") paused += 1;
    if (STAYS_OPEN.has(entry)) {
      met.add(entry);
      if (read === "paused") problems.push(`${name}: stays open by the list, and the pause closes it`);
    } else if (read !== "paused" && read !== "sign-in") problems.push(`${name}: ${read}`);
  }
  expect(problems).toEqual([]);
  expect([...STAYS_OPEN].filter(entry => !met.has(entry)), "entries that name no address of the app").toEqual([]);
  expect(paused).toBeGreaterThan(0);
});

it("holds every operation the pause closes to the published side's one admission, which asks the pause itself", async () => {
  // As if the front had let every request through.
  vi.spyOn(gate, "gateRequest").mockImplementation(() => NextResponse.next());
  const admit = vi.spyOn(admission, "admitPublishedRequest");
  const problems: string[] = [], met = new Set<string>();
  for (const address of await appAddresses()) for (const method of METHODS.operation) {
    if (address.kind !== "operation" || !isAnonymousOperation(address.pathname, method) || STAYS_OPEN.has(`${method === "HEAD" ? "GET" : method} ${address.pathname}`)) continue;
    const name = `${method} ${address.pathname}`;
    met.add(address.pathname);
    admit.mockClear();
    const answered = address.file ? await routeAnswer(address, method) : undefined;
    const read = answered ? await reading(answered, method, address) : "no route of the app takes it";
    if (read !== "paused") problems.push(`${name}: ${read}`);
    if (admit.mock.calls.length !== 1) problems.push(`${name}: admitted ${admit.mock.calls.length} times`);
  }
  expect(problems).toEqual([]);
  expect(met.size).toBeGreaterThanOrEqual(7);
});

it.each([
  ["rewrites", { rewrites: async () => [] }], ["a base path", { basePath: "/maps" }], ["locales", { i18n: { locales: ["en", "de"], defaultLocale: "en" } }],
])("walks no configuration whose addresses are not the tree's own: %s", async (_name, setting) => {
  const configuration = nextConfig as Record<string, unknown>;
  Object.assign(configuration, setting);
  try { await expect(appAddresses()).rejects.toThrow("which this walk does not know"); }
  finally { for (const key of Object.keys(setting)) delete configuration[key]; }
});

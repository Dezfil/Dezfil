import { afterEach, expect, it, vi } from "vitest";
import { wire } from "../workflow-canvas/fetch-wire";
import { publishedEndpoints } from "./published-endpoints";
import { fetchPublishedExtent } from "./published-extent";
import { linkAddresses, previewAddresses } from "./view-addresses";

/** How a published page asks for the numbers on its cards. */
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const chosen = [{ widgetId: "w", kind: "exclude" as const, values: ["a"] }];
const window = { min: "2024-01-04T00:00:00.000", max: null };

it.each([
  ["as the map opens", [], undefined, "GET", null],
  ["with a choice on a card", chosen, undefined, "POST", { selections: chosen }],
  ["with the timeline moved", [], window, "POST", { selections: [], timeline: window }],
])("%s", async (_, selections, timeline, method, body) => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const answer = publishedEndpoints(linkAddresses("tok"), timeline).values(selections, new AbortController().signal);
  expect(w.calls.map((c) => [c.method, c.path, c.body])).toEqual([[method, "/api/published/tok/widget-values", body]]);
  w.calls[0].ok({ widgets: [], layers: [] });
  expect(await answer).toEqual({ ok: true, data: { widgets: [], layers: [] } });
});

it("comes back for the numbers the map opens with, once the server says it has the time", async () => {
  vi.useFakeTimers();
  const answers = [new Response('{"error":{"code":"published_maps_busy","message":"Busy."}}', { status: 503, headers: { "content-type": "application/json", "retry-after": "5" } }), Response.json({ widgets: [], layers: [] })];
  const fetcher = vi.fn(async () => answers.shift()!); vi.stubGlobal("fetch", fetcher);
  const answer = publishedEndpoints(linkAddresses("tok"), undefined).values([], new AbortController().signal);
  await vi.advanceTimersByTimeAsync(4_999);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1_501);
  expect(await answer).toEqual({ ok: true, data: { widgets: [], layers: [] } });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("asks no more for them once nobody waits for the answer", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn(async () => new Response(null, { status: 503, headers: { "retry-after": "5" } })); vi.stubGlobal("fetch", fetcher);
  const stop = new AbortController(), answer = publishedEndpoints(linkAddresses("tok"), undefined).values([], stop.signal);
  await vi.advanceTimersByTimeAsync(1_000);
  stop.abort();
  await vi.advanceTimersByTimeAsync(100_000);
  expect(await answer).toMatchObject({ ok: false });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each<[string, () => Promise<Response>, string]>([
  ["the app's own refusal", async () => Response.json({ error: { code: "query_timeout", message: "No." } }, { status: 422 }), "query_timeout"],
  ["a proxy that is busy", async () => new Response("<h1>Busy</h1>", { status: 503 }), "busy"],
  ["a proxy that waited in vain", async () => new Response("<h1>Gateway</h1>", { status: 504 }), "slow"],
  ["a page in place of an answer", async () => new Response("<h1>Oops</h1>", { status: 500 }), "other"],
  ["no answer", () => Promise.reject(new TypeError("Failed to fetch")), "network"],
])("tells %s from the others", async (_, fetcher, code) => {
  vi.stubGlobal("fetch", vi.fn(fetcher));
  const ask = publishedEndpoints(linkAddresses("tok"), undefined);
  expect(await ask.settle("L", [])).toMatchObject({ ok: false, error: { code } });
  expect(await ask.values(chosen, new AbortController().signal)).toMatchObject({ ok: false, error: { code } });
});

/** A preview asks the operations of somebody signed in, and says so each time. */
const ON = { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: true };
const preview = previewAddresses("m 1", "light", ON);
const named = (controls: object) => Object.fromEntries(Object.entries(controls).map(([name, on]) => [`viewerControls[${name}]`, String(on)]));

it.each([
  ["every control on", "light" as const, ON, { theme: "light", ...named(ON) }],
  ["some of them off", "dark" as const, { ...ON, tilt: false, coords: false }, { theme: "dark", ...named({ ...ON, tilt: false, coords: false }) }],
])("asks for a draft as publishing it now would make it, with %s", (_, theme, controls, asked) => {
  const [path, query] = previewAddresses("m 1", theme, controls).view.split("?");
  expect([path, Object.fromEntries(new URLSearchParams(query))]).toEqual(["/api/maps/m%201/preview", asked]);
});

it.each([
  ["as the map opens", [], undefined, { preview: true }],
  ["with a choice on a card", chosen, undefined, { selections: chosen, preview: true }],
  ["with the timeline moved", [], window, { selections: [], timeline: window, preview: true }],
])("asks for a preview's numbers %s, by the map's own id", async (_, selections, timeline, body) => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const answer = publishedEndpoints(preview, timeline).values(selections, new AbortController().signal);
  expect(w.calls.map((c) => [c.method, c.path, c.body])).toEqual([["POST", "/api/maps/m%201/widget-values", body]]);
  w.calls[0].ok({ widgets: [], layers: [] });
  expect(await answer).toEqual({ ok: true, data: { widgets: [], layers: [] } });
});

it.each([
  ["a published page", linkAddresses("tok"), "/api/published/tok/render/L", "/api/published/tok/extent/L", {}],
  ["a preview", preview, "/api/layers/L/render", "/api/layers/L/extent", { preview: true }],
])("asks for a layer under a choice, and for its extent, as %s", async (_, addresses, drawing, extent, says) => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const filters = [{ field: "kind", kind: "values" as const, values: ["a"] }];
  void publishedEndpoints(addresses, undefined).settle("L", filters);
  void fetchPublishedExtent(addresses, "L", { selections: chosen, timeline: window });
  expect(w.calls.map((c) => [c.method, c.path, c.body])).toEqual([
    ["POST", drawing, { selections: filters, ...says }],
    ["POST", extent, { selections: chosen, timeline: window, ...says }],
  ]);
});

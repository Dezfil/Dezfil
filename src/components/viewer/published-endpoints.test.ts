import { afterEach, expect, it, vi } from "vitest";
import { wire } from "../workflow-canvas/fetch-wire";
import { publishedEndpoints } from "./published-endpoints";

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
  const answer = publishedEndpoints("tok", timeline).values(selections, new AbortController().signal);
  expect(w.calls.map((c) => [c.method, c.path, c.body])).toEqual([[method, "/api/published/tok/widget-values", body]]);
  w.calls[0].ok({ widgets: [], layers: [] });
  expect(await answer).toEqual({ ok: true, data: { widgets: [], layers: [] } });
});

it("comes back for the numbers the map opens with, once the server says it has the time", async () => {
  vi.useFakeTimers();
  const answers = [new Response('{"error":{"code":"published_maps_busy","message":"Busy."}}', { status: 503, headers: { "content-type": "application/json", "retry-after": "5" } }), Response.json({ widgets: [], layers: [] })];
  const fetcher = vi.fn(async () => answers.shift()!); vi.stubGlobal("fetch", fetcher);
  const answer = publishedEndpoints("tok", undefined).values([], new AbortController().signal);
  await vi.advanceTimersByTimeAsync(4_999);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1_501);
  expect(await answer).toEqual({ ok: true, data: { widgets: [], layers: [] } });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("asks no more for them once nobody waits for the answer", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn(async () => new Response(null, { status: 503, headers: { "retry-after": "5" } })); vi.stubGlobal("fetch", fetcher);
  const stop = new AbortController(), answer = publishedEndpoints("tok", undefined).values([], stop.signal);
  await vi.advanceTimersByTimeAsync(1_000);
  stop.abort();
  await vi.advanceTimersByTimeAsync(100_000);
  expect(await answer).toMatchObject({ ok: false });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

import { afterEach, expect, it, vi } from "vitest";
import { wire } from "../workflow-canvas/fetch-wire";
import { publishedEndpoints } from "./published-endpoints";

/** How a published page asks for the numbers on its cards. */
afterEach(() => { vi.unstubAllGlobals(); });

const chosen = [{ widgetId: "w", kind: "exclude" as const, values: ["a"] }];
const window = { min: "2024-01-04T00:00:00.000", max: null };

it.each([
  ["as the map opens", [], undefined, "GET", null],
  ["with a choice on a card", chosen, undefined, "POST", { selections: chosen }],
  ["with the timeline moved", [], window, "POST", { selections: [], timeline: window }],
])("%s", async (_, selections, timeline, method, body) => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const answer = publishedEndpoints("tok", timeline).values(selections);
  expect(w.calls.map((c) => [c.method, c.path, c.body])).toEqual([[method, "/api/published/tok/widget-values", body]]);
  w.calls[0].ok({ widgets: [], layers: [] });
  expect(await answer).toEqual({ ok: true, data: { widgets: [], layers: [] } });
});

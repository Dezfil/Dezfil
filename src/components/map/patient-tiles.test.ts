import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadPatiently } from "./patient-tiles";

beforeEach(() => { vi.useFakeTimers({ now: 0 }); vi.spyOn(Math, "random").mockReturnValue(0); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
/** As the tile loader reports an answer that is not a tile. */
const refused = (status: number, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`Failed to fetch resource (${status})`), { response: new Response("Come back later.", { status, headers }) });

/** Fails with each of these, then loads. */
const loader = (...failures: unknown[]) => {
  const at: number[] = [];
  return { at, load: async () => { at.push(Date.now()); if (failures.length) throw failures.shift(); return "tile"; } };
};

it("asks for a tile again, later each time and never sooner than the server says", async () => {
  const { at, load } = loader(refused(503), refused(429, { "retry-after": "5" }), new TypeError("Failed to fetch"));
  const tile = loadPatiently(load);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await tile).toBe("tile");
  expect(at).toEqual([0, 1_000, 6_000, 10_000]);
});

it("asks once a minute at the most while the server stays busy", async () => {
  const { at, load } = loader(...Array.from({ length: 50 }, () => refused(503)));
  const stop = new AbortController();
  const tile = loadPatiently(load, stop.signal).catch(() => "given up");
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(at.slice(0, 7)).toEqual([0, 1_000, 3_000, 7_000, 15_000, 31_000, 63_000]);
  expect(at.length).toBeLessThanOrEqual(16);
  stop.abort();
  expect(await tile).toBe("given up");
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  ["a tile that is not there", refused(404)],
  ["a failure of the server", refused(500)],
  ["public access that is paused", Object.assign(new Error("503"), { response: Response.json({ error: { code: "public_access_paused", message: "Paused." } }, { status: 503 }) })],
  ["a tile that cannot be parsed", new Error("Unimplemented type: 3")],
])("does not ask again for %s", async (_what, failure) => {
  const { at, load } = loader(failure);
  await expect(loadPatiently(load)).rejects.toBe(failure);
  expect(at).toEqual([0]);
});

it("gives a tile up that left the view", async () => {
  const failure = refused(503);
  const { at, load } = loader(failure);
  const stop = new AbortController();
  const tile = loadPatiently(load, stop.signal).catch((cause: unknown) => cause);
  await vi.advanceTimersByTimeAsync(300);
  stop.abort();
  expect(await tile).toBe(failure);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(at).toEqual([0]);
});

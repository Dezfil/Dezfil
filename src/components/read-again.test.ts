import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readAgain } from "./read-again";

beforeEach(() => { vi.useFakeTimers({ now: 0 }); vi.spyOn(Math, "random").mockReturnValue(0); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const later = (status: number, after?: string) => new Response("Come back later.", { status, headers: after ? { "retry-after": after } : {} });
/** Answers each read with the next of these, and then with the last for good. */
const answers = (...next: (() => Response)[]) => {
  const at: number[] = [];
  const fetcher = vi.fn(async () => { at.push(Date.now()); return (next.length > 1 ? next.shift()! : next[0])(); });
  return { fetcher: fetcher as unknown as typeof fetch, at };
};
const lost = (): Response => { throw new TypeError("Failed to fetch"); };

it("reads again, later each time, until the server has time", async () => {
  const { fetcher, at } = answers(() => later(503), () => later(429), () => later(504, "10"), () => Response.json({ name: "map" }));
  const read = readAgain("/m", {}, fetcher);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await (await read).json()).toEqual({ name: "map" });
  expect(at).toEqual([0, 1_000, 3_000, 13_000]);
});

it.each([
  ["an answer", () => Response.json({}, { status: 200 })],
  ["a refusal", () => Response.json({}, { status: 404 })],
  ["a failure", () => Response.json({}, { status: 500 })],
  ["a state that lasts, told in the app's own words", () => Response.json({ error: { code: "public_access_paused", message: "Paused." } }, { status: 503 })],
])("hands on %s at once", async (_what, answer) => {
  const { fetcher, at } = answers(answer);
  await readAgain("/m", {}, fetcher);
  expect(at).toEqual([0]);
});

it("asks again after the app's own too many requests", async () => {
  const { fetcher, at } = answers(() => Response.json({ error: { code: "rate_limited", message: "Too many requests. Please slow down." } }, { status: 429 }), () => Response.json({}));
  const read = readAgain("/m", {}, fetcher);
  await vi.advanceTimersByTimeAsync(1_000);
  expect((await read).status).toBe(200);
  expect(at).toEqual([0, 1_000]);
});

it("hands the last answer on once a busy server stays busy", async () => {
  const { fetcher, at } = answers(() => later(503));
  const read = readAgain("/m", {}, fetcher);
  await vi.advanceTimersByTimeAsync(120_000);
  expect((await read).status).toBe(503);
  expect(at).toEqual([0, 1_000, 3_000, 7_000, 15_000, 31_000, 63_000]);
});

it("says sooner that a server cannot be reached at all", async () => {
  const { fetcher, at } = answers(lost);
  const read = readAgain("/m", {}, fetcher).catch((cause: unknown) => cause);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await read).toBeInstanceOf(TypeError);
  expect(at).toEqual([0, 1_000, 3_000, 7_000]);
});

it("stops with its signal", async () => {
  const { fetcher, at } = answers(() => later(503));
  const stop = new AbortController();
  const read = readAgain("/m", { signal: stop.signal }, fetcher).catch((cause: unknown) => (cause as Error).name);
  await vi.advanceTimersByTimeAsync(500);
  stop.abort();
  expect(await read).toBe("AbortError");
  expect(at).toEqual([0]);
  expect(vi.getTimerCount()).toBe(0);
});

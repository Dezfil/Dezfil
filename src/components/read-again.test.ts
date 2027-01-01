import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAgain, readUntilAnswered } from "./read-again";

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

describe("asked until there is an answer", () => {
  let view: EventTarget, page: EventTarget & { visibilityState: string };
  beforeEach(() => {
    view = new EventTarget(); page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("window", view); vi.stubGlobal("document", page);
  });
  afterEach(() => vi.unstubAllGlobals());
  const ask = (...next: (() => Response)[]) => {
    const { fetcher, at } = answers(...next), told: (number | null)[] = [], stop = new AbortController();
    const read = readUntilAnswered(() => fetcher("/m"), { signal: stop.signal, take: async (answer) => [answer.status, await answer.json()], unanswered: (answer) => { told.push(answer?.status ?? null); } });
    read.catch(() => {});
    return { read, at, told, stop };
  };

  it("says at once that there was none, and asks less and less often, also for longer than a read", async () => {
    const { at, told } = ask(lost);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(at).toEqual([0, 1_000, 3_000, 7_000, 15_000, 31_000, 63_000, 123_000, 183_000]);
    expect(told).toEqual(at.map(() => null));
  });

  it("asks as soon as the browser has its connection back", async () => {
    let gone = true;
    const { read, at } = ask(() => (gone ? lost() : Response.json("here")));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(at).toHaveLength(5);
    gone = false;
    view.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await read).toEqual([200, "here"]);
    expect(at.at(-1)).toBe(20_000);
  });

  it("takes a refusal for an answer, and a busy server for none yet", async () => {
    const refused = ask(() => Response.json({}, { status: 400 }));
    expect(await refused.read).toEqual([400, {}]);
    expect([refused.at.length, refused.told]).toEqual([1, []]);
    const busy = ask(() => later(503, "4"), () => Response.json({}));
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await busy.read).toEqual([200, {}]);
    expect(busy.told).toEqual([503]);
  });

  it("asks again where the answer broke off on its way", async () => {
    const cut = () => new Response(new ReadableStream({ start: (body) => body.error(new TypeError("network error")) }));
    const { read, told } = ask(cut, () => Response.json("whole"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await read).toEqual([200, "whole"]);
    expect(told).toEqual([null]);
  });

  it("asks nothing while nobody looks at the page, nor once it is over", async () => {
    const { at, read, stop } = ask(lost);
    page.visibilityState = "hidden";
    await vi.advanceTimersByTimeAsync(100_000);
    expect(at).toEqual([0]);
    page.visibilityState = "visible"; page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(at).toHaveLength(2);
    stop.abort();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(at).toHaveLength(2);
    await expect(read).rejects.toThrow();
  });
});

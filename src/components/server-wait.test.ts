import { afterEach, expect, it, vi } from "vitest";
import { isLater, passesSoon, pause, retryAfterMs, waitAfter, whenShown, whenShownAgain } from "./server-wait";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const none = () => 0, most = () => 1;
const asks = (value?: string) => new Headers(value === undefined ? {} : { "retry-after": value });

it("takes the answers of a busy or missing server for later, and every other for an answer", () => {
  expect([429, 502, 503, 504].every(isLater)).toBe(true);
  expect([200, 304, 400, 401, 403, 404, 409, 422, 500].some(isLater)).toBe(false);
});

it("reads seconds and a date from Retry-After, and nothing from what is neither", () => {
  const now = Date.parse("2030-01-01T00:00:00Z");
  expect(retryAfterMs(asks("30"), now)).toBe(30_000);
  expect(retryAfterMs(asks("Tue, 01 Jan 2030 00:00:20 GMT"), now)).toBe(20_000);
  expect(retryAfterMs(asks("Mon, 31 Dec 2029 23:59:00 GMT"), now)).toBe(0);
  for (const value of [undefined, "", "soon", "-5"]) expect(retryAfterMs(asks(value), now)).toBe(0);
});

it("waits twice as long each time, up to a minute", () => {
  expect([1, 2, 3, 4, 5, 6, 7, 8, 400].map((tries) => waitAfter(tries, 0, none)))
    .toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000]);
});

it("never waits less than the server asked for, and spreads every wait", () => {
  expect(waitAfter(1, 30_000, none)).toBe(30_000);
  expect(waitAfter(1, 30_000, most)).toBe(39_000);
  expect(waitAfter(3, 0, most)).toBe(5_200);
  // A longer wait than a timer can count would end at once.
  expect(waitAfter(1, 1e12, most)).toBe(2 ** 31 - 1);
});

it("stops waiting as soon as nobody waits any more", async () => {
  vi.useFakeTimers();
  const page = new AbortController();
  const over = vi.fn();
  void pause(60_000, page.signal).then(over);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(over).not.toHaveBeenCalled();
  page.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect(over).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("takes too many requests and a proxy's plain answer for a moment, the app's own words for a state", () => {
  const own = (status: number, headers = {}) => Response.json({ error: { code: "x", message: "Words." } }, { status, headers });
  expect(passesSoon(new Response("Come back later.", { status: 503 }))).toBe(true);
  expect(passesSoon(new Response("<h1>Bad gateway</h1>", { status: 502 }))).toBe(true);
  expect(passesSoon(own(429))).toBe(true);
  expect(passesSoon(own(503, { "retry-after": "1" }))).toBe(true);
  expect(passesSoon(own(503))).toBe(false);
  expect(passesSoon(new Response("", { status: 500 }))).toBe(false);
});

it("waits while nobody looks at the page, and not once the work is over", async () => {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", page);
  expect(await whenShown()).toBe(false);
  page.visibilityState = "hidden";
  const shown = vi.fn(), over = vi.fn(), stop = new AbortController();
  void whenShown().then(shown); void whenShown(stop.signal).then(over);
  page.dispatchEvent(new Event("visibilitychange")); await Promise.resolve();
  expect(shown).not.toHaveBeenCalled();
  stop.abort(); await Promise.resolve();
  expect(over).toHaveBeenCalledOnce(); expect(shown).not.toHaveBeenCalled();
  page.visibilityState = "visible"; page.dispatchEvent(new Event("visibilitychange")); await Promise.resolve();
  expect(shown).toHaveBeenCalledOnce();
  expect(await whenShown(stop.signal)).toBe(false);
});

it("waits until the page was left and is looked at again, or the work is over", async () => {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", page);
  const look = async (visibilityState: string) => { page.visibilityState = visibilityState; page.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); };
  const again = vi.fn();
  void whenShownAgain().then(again);
  await Promise.resolve();
  expect(again).not.toHaveBeenCalled();
  await look("hidden");
  expect(again).not.toHaveBeenCalled();
  await look("visible");
  await vi.waitFor(() => expect(again).toHaveBeenCalledOnce());
  const work = new AbortController(), over = vi.fn();
  void whenShownAgain(work.signal).then(over);
  work.abort();
  await vi.waitFor(() => expect(over).toHaveBeenCalledOnce());
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SaveWatch } from "./save-again";
import { sendUntilTaken } from "./send-again";

beforeEach(() => { vi.useFakeTimers({ now: 0 }); vi.spyOn(Math, "random").mockReturnValue(0); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const busy = (status: number, after?: string) => new Response("Busy, try again.", { status, headers: after ? { "retry-after": after } : {} });
function sender(...answers: (Response | Error)[]) {
  const at: number[] = [];
  return { at, send: async () => {
    at.push(Date.now());
    const answer = answers.length > 1 ? answers.shift()! : answers[0];
    if (answer instanceof Error) throw answer;
    return answer;
  } };
}

it("sends again while a proxy hands nothing on, and says meanwhile that nothing is stored", async () => {
  const { at, send } = sender(busy(503, "5"), busy(429), Response.json({ id: "shape" }));
  const saves = new SaveWatch(), waits = vi.fn();
  const sent = sendUntilTaken(send, { saves, waits });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(saves.snapshot()).toEqual({ out: true, since: 0, late: false });
  expect(waits).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await (await sent).json()).toEqual({ id: "shape" });
  expect(at).toEqual([0, 5_000, 7_000]);
  expect(saves.snapshot()).toEqual({ out: false, since: null, late: true });
});

it.each([
  ["the app's own words", Response.json({ error: { code: "rate_limited", message: "Wait." } }, { status: 429 })],
  ["a server that may have done it", busy(504)],
  ["a server that may have done it", busy(502)],
  ["a failure", busy(500)],
])("never sends twice after %s", async (_what, answer) => {
  const { at, send } = sender(answer);
  expect(await sendUntilTaken(send)).toBe(answer);
  expect(at).toEqual([0]);
});

it("never sends twice after a lost connection", async () => {
  const lost = new TypeError("Failed to fetch"), { at, send } = sender(lost), saves = new SaveWatch();
  await expect(sendUntilTaken(send, { saves })).rejects.toBe(lost);
  expect(at).toEqual([0]);
  expect(saves.snapshot().out).toBe(false);
});

it("hands the last answer on when it may wait no longer, and when it is stopped", async () => {
  const { at, send } = sender(busy(503));
  const sent = sendUntilTaken(send, { longest: 10_000 });
  await vi.advanceTimersByTimeAsync(20_000);
  expect((await sent).status).toBe(503);
  expect(at).toEqual([0, 1_000, 3_000, 7_000]);
  const stop = new AbortController(), stopped = sendUntilTaken(send, { signal: stop.signal });
  await vi.advanceTimersByTimeAsync(100);
  stop.abort();
  expect((await stopped).status).toBe(503);
  expect(vi.getTimerCount()).toBe(0);
});

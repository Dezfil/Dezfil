import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PollAbandoned, pollUntilTerminal } from "./poll";

class Lost extends Error {}
const patience = { forMs: 60_000, lost: (cause: unknown) => cause instanceof Lost };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Answers "running" until `endsAt`, and nothing at all while the line is cut. */
const run = (cut: [from: number, to: number][], endsAt: number) => {
  const began = Date.now();
  const read = vi.fn(async () => {
    const at = Date.now() - began;
    if (cut.some(([from, to]) => at >= from && at < to)) throw new Lost(`cut at ${at}`);
    return at >= endsAt ? "done" : "running";
  });
  return { read, at: () => Date.now() - began };
};
const settled = async (poll: Promise<unknown>) => {
  const end = poll.then((value) => ({ value }), (error: unknown) => ({ error }));
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  return end;
};
const poll = (read: () => Promise<string>, more: Partial<Parameters<typeof pollUntilTerminal<string>>[0]> = {}) =>
  pollUntilTerminal<string>({ read, done: (value) => value === "done", patience, ...more });

describe("a run whose answers stop", () => {
  it("is asked about on, and followed to its end when the line is back after ten seconds", async () => {
    const { read } = run([[2_000, 12_000]], 20_000);
    expect(await settled(poll(read))).toEqual({ value: "done" });
  });

  it("is given up after a minute without an answer, with the last failure", async () => {
    const { read, at } = run([[2_000, Infinity]], 20_000);
    let gaveUpAt = 0;
    const watched = poll(read).catch((error: unknown) => { gaveUpAt = at(); throw error; });
    expect(await settled(watched)).toEqual({ error: expect.any(Lost) });
    expect(gaveUpAt).toBeGreaterThanOrEqual(62_000);
    expect(gaveUpAt).toBeLessThan(66_000);
  });

  it("has the whole minute again after each answer", async () => {
    const { read } = run([[1_000, 50_000], [55_000, 110_000]], 120_000);
    expect(await settled(poll(read))).toEqual({ value: "done" });
  });

  it("ends at once over a failure that is no lost answer, and over every failure without patience", async () => {
    const refused = vi.fn(async () => { throw new Error("Sign in to continue."); });
    expect(await settled(poll(refused))).toEqual({ error: new Error("Sign in to continue.") });
    expect(refused).toHaveBeenCalledTimes(1);
    const { read } = run([[0, Infinity]], 0);
    expect(await settled(poll(read, { patience: undefined }))).toEqual({ error: expect.any(Lost) });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("is not asked about any more once its reader has gone", async () => {
    const life = new AbortController();
    const { read } = run([[0, Infinity]], 0);
    const watched = settled(poll(read, { signal: life.signal }));
    life.abort();
    expect(await watched).toEqual({ error: expect.objectContaining({ name: "AbortError" }) });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("is still left alone after its time when it answers and does not end", async () => {
    const { read } = run([], Infinity);
    expect(await settled(poll(read, { timeoutMs: 30_000 }))).toEqual({ error: expect.any(PollAbandoned) });
  });
});

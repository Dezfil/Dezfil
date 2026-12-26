import { describe, expect, it, vi } from "vitest";
import type { DuckDBConnection } from "@duckdb/node-api";
import { createStatementPlaces } from "./statement-places";

const conn = () => ({}) as DuckDBConnection;
const settled = () => new Promise<void>((done) => setImmediate(done));

describe("places for statements", () => {
  it("runs four at once in the order asked, and passes a place on whichever way a call ends", async () => {
    const places = createStatementPlaces(), order: number[] = [];
    const calls = Array.from({ length: 7 }, () => Promise.withResolvers<string>());
    const answers = calls.map((call, i) => places.run(conn(), () => { order.push(i); return call.promise; }));
    void Promise.allSettled(answers);
    expect(order).toEqual([0, 1, 2, 3]);
    expect(places.state()).toEqual({ running: 4, waiting: 3 });
    calls[2].resolve("third"); calls[0].reject(new Error("refused"));
    await expect(answers[2]).resolves.toBe("third");
    await expect(answers[0]).rejects.toThrow("refused");
    expect(order).toEqual([0, 1, 2, 3, 4, 5]);
    calls.forEach((call) => call.resolve("late"));
    await Promise.allSettled(answers);
    expect(places.state()).toEqual({ running: 0, waiting: 0 });
  });

  it("a call that throws at once gives its place back", async () => {
    const places = createStatementPlaces(1);
    await expect(places.run(conn(), () => { throw new Error("at once"); })).rejects.toThrow("at once");
    await expect(places.run(conn(), async () => "next")).resolves.toBe("next");
  });

  it("an interrupted call that waits never starts", async () => {
    const places = createStatementPlaces(1), held = Promise.withResolvers<void>(), waits = conn(), call = vi.fn(async () => {});
    const first = places.run(conn(), () => held.promise), second = places.run(waits, call);
    places.leave(waits);
    await expect(second).rejects.toThrow(/interrupted/i);
    held.resolve(); await first; await settled();
    expect(call).not.toHaveBeenCalled();
  });

  it("says how long a connection's call has run, and nothing of one that waits", async () => {
    const places = createStatementPlaces(1), held = Promise.withResolvers<void>(), runs = conn(), waits = conn();
    const first = places.run(runs, () => held.promise), second = places.run(waits, async () => {});
    await new Promise((done) => setTimeout(done, 20));
    expect(places.running(runs)).toBeGreaterThan(10);
    expect(places.running(waits)).toBeNull();
    held.resolve(); await first; await second;
    expect(places.running(runs)).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pbkdf2 } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import path from "node:path";
import { DuckDBConnection } from "@duckdb/node-api";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { workerPoolSize } from "@/lib/postgis/source-slots";
import { queryEngineAnswers } from "@/lib/system/engine-readiness";
import { testAccountScope } from "@/lib/test-support/accounts";
import { boundedEvaluation } from "./bounded";
import { createStatementPlaces, statementWorkers, type StatementPlaces } from "./statement-places";

const conn = () => ({}) as DuckDBConnection;
const settled = () => new Promise<void>((done) => setImmediate(done));

describe("places for statements", () => {
  it("leaves workers of every pool for the rest of the server", () => {
    expect([1, 2, 4, 7, 8, 16].map((size) => statementWorkers(size))).toEqual([1, 1, 3, 6, 4, 8]);
  });

  it("runs four at once in the order asked, and passes a place on whichever way a call ends", async () => {
    const places = createStatementPlaces(8), order: number[] = [];
    const calls = Array.from({ length: 7 }, () => Promise.withResolvers<string>());
    const answers = calls.map((call, i) => places.run(conn(), () => { order.push(i); return call.promise; }));
    void Promise.allSettled(answers);
    expect(order).toEqual([0, 1, 2, 3]);
    expect(places.state()).toEqual({ running: 4, overdue: 0, waiting: 3 });
    calls[2].resolve("third"); calls[0].reject(new Error("refused"));
    await expect(answers[2]).resolves.toBe("third");
    await expect(answers[0]).rejects.toThrow("refused");
    expect(order).toEqual([0, 1, 2, 3, 4, 5]);
    calls.forEach((call) => call.resolve("late"));
    await Promise.allSettled(answers);
    expect(places.state()).toEqual({ running: 0, overdue: 0, waiting: 0 });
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

  it("a statement past its limit passes its place on but still counts against the workers", async () => {
    const places = createStatementPlaces(5), held = Promise.withResolvers<void>(), stuck = conn();
    const runs = Array.from({ length: 4 }, () => places.run(stuck, () => held.promise));
    const later = [1, 2].map(() => places.run(conn(), () => held.promise));
    expect(places.state()).toEqual({ running: 4, overdue: 0, waiting: 2 });
    places.overdue(stuck);
    // Four hold their workers, so of the five there is one for the two that wait.
    expect(places.state()).toEqual({ running: 1, overdue: 4, waiting: 1 });
    expect(places.exhausted()).toBe(false);
    held.resolve(); await Promise.all([...runs, ...later]);
  });
});

describe("queries that go on past their limit", () => {
  const key = Symbol.for("dezfil.query-statement-places");
  const host = process as typeof process & { [key]?: StatementPlaces };
  const HELD = "SELECT 'held'";
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(process.env.DEZFIL_DATA_DIR!, "places-"));
    vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
    closeMetadataDb(); resetQueryInstance(); delete host[key];
    await boundedEvaluation(async () => undefined, { scope: testAccountScope() });
  });
  afterEach(async () => {
    vi.restoreAllMocks(); vi.unstubAllEnvs(); closeMetadataDb(); resetQueryInstance(); delete host[key];
    await rm(dir, { recursive: true, force: true });
  });
  /** The statement HELD answers as `held` does, whatever interrupts it. */
  function hold(held: () => Promise<void>) {
    const run = DuckDBConnection.prototype.run;
    vi.spyOn(DuckDBConnection.prototype, "run").mockImplementation(function (this: DuckDBConnection, sql, ...rest) {
      return sql === HELD ? held().then(() => run.call(this, "SELECT 1")) : run.call(this, sql, ...rest);
    });
  }
  const ask = (sql: string) => boundedEvaluation(async (c) => (await c.runAndReadAll(sql)).getRows(), { scope: testAccountScope() });

  it("a file is read while as many statements are asked as there are workers", async () => {
    // Each one keeps a worker of the real pool busy, as a long engine call does.
    let ended = 0, begun = 0;
    hold(() => new Promise((done) => { begun++; pbkdf2("", "", 6_000_000, 64, "sha512", () => { ended++; done(); }); }));
    const size = workerPoolSize(), asked = Array.from({ length: size }, () => ask(HELD));
    await vi.waitFor(() => expect(begun).toBe(statementWorkers(size)));
    await stat(dir);
    expect(ended).toBe(0);
    await Promise.all(asked);
  });

  it("other queries are answered beside four of them, and health says when there is room for none", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", "1");
    host[key] = createStatementPlaces(5);
    const held = Promise.withResolvers<void>();
    hold(() => held.promise);
    const asked = Array.from({ length: 4 }, () => ask(HELD));
    void Promise.allSettled(asked);
    await vi.waitFor(() => expect(host[key]!.state().overdue).toBe(4), 10_000);
    expect(await ask("SELECT 2")).toEqual([[2]]);
    expect(await queryEngineAnswers()).toBe(true);
    asked.push(ask(HELD));
    void asked[4].catch(() => {});
    await vi.waitFor(() => expect(host[key]!.exhausted()).toBe(true), 10_000);
    expect(await queryEngineAnswers()).toBe(false);
    held.resolve();
    for (const one of asked) await expect(one).rejects.toMatchObject({ code: "query_timeout", status: 408 });
    expect(await queryEngineAnswers()).toBe(true);
    expect(await ask("SELECT 3")).toEqual([[3]]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { closeMetadataDb } from "@/lib/metadata/db";
import { connectQueryInstance, queryEngineStanding, resetQueryInstance } from "@/lib/duckdb";
import { EngineEnded, RemoteInstance, type RemoteConnection } from "@/lib/engine/remote";
import { queryEngineAnswers } from "@/lib/system/engine-readiness";
import { testAccountScope } from "@/lib/test-support/accounts";
import { boundedEvaluation, EvaluationCancelled, type EvaluationOptions } from "./bounded";
import { statementPlaces } from "./statement-places";

/** Runs for minutes, and stops at once when it is interrupted. */
const SLOW = "SELECT count(*) FROM range(3000000) a, range(3000000) b WHERE (a.range * b.range) % 7 = 3";
const ENDED = { code: "query_engine_ended", status: 500 };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(process.env.DEZFIL_DATA_DIR!, "ended-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  closeMetadataDb(); resetQueryInstance();
  // Started here, so that no test's short limit pays for the start.
  await ask("SELECT 1");
});
afterEach(async () => {
  vi.restoreAllMocks(); vi.unstubAllEnvs(); closeMetadataDb(); resetQueryInstance();
  await rm(dir, { recursive: true, force: true });
});

type Work<T> = (conn: DuckDBConnection) => Promise<T>;
const evaluate = <T>(work: Work<T>, options: Partial<EvaluationOptions> = {}) => boundedEvaluation(work, { scope: testAccountScope(), ...options });
const rowsOf = (sql: string): Work<unknown[]> => async (conn) => (await conn.runAndReadAll(sql)).getRows();
const ask = (sql: string) => evaluate(rowsOf(sql));
const signal = (conn: DuckDBConnection, name: "SIGKILL" | "SIGSTOP") => process.kill((conn as RemoteConnection).instance.pid!, name);
/** Resolves once this many statements are under way in the engine. */
const underWay = (count: number) => vi.waitFor(() => expect(statementPlaces().state().running).toBe(count));
/** A statement during which its engine is killed. */
const killing: Work<unknown[]> = async (conn) => { const slow = conn.runAndReadAll(SLOW); setTimeout(() => signal(conn, "SIGKILL"), 50); return (await slow).getRows(); };
/** A statement that nothing stops but the end of its process. */
const hanging: Work<unknown[]> = async (conn) => { const slow = conn.runAndReadAll(SLOW); setTimeout(() => signal(conn, "SIGSTOP"), 50); return (await slow).getRows(); };

describe("an engine that ends during a query", () => {
  it("ends that query with a plain sentence, and the next one is answered", async () => {
    const runs = vi.fn(killing);
    await expect(evaluate(runs, { again: true })).rejects.toMatchObject({ ...ENDED, message: expect.stringMatching(/^The query engine stopped while it ran this query\./) });
    // It was alone at it, so it is not asked a second time.
    expect(runs).toHaveBeenCalledTimes(1);
    expect(queryEngineStanding()).toBe("none");
    const begun = performance.now();
    expect(await ask("SELECT 2")).toEqual([[2]]);
    expect(performance.now() - begun).toBeLessThan(2_000);
  });

  it("answers those beside it once more, and the one at fault with the sentence", async () => {
    const guilty = vi.fn(killing), innocent = vi.fn<Work<unknown[]>>(async (conn) => {
      // Under way beside the other the first time, quick once it is asked again.
      if (innocent.mock.calls.length === 1) await conn.run(SLOW);
      return rowsOf("SELECT 'right'")(conn);
    });
    const beside = evaluate(innocent, { again: true });
    await underWay(1);
    const at = evaluate(guilty, { again: true });
    void at.catch(() => {});
    expect(await beside).toEqual([["right"]]);
    await expect(at).rejects.toMatchObject(ENDED);
    expect(innocent.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(guilty).toHaveBeenCalledTimes(2);
  });

  it("never runs work a second time that did not say it may be", async () => {
    const writes = vi.fn<Work<unknown[]>>(rowsOf(SLOW)), beside = evaluate(writes);
    void beside.catch(() => {});
    await underWay(1);
    await expect(evaluate(killing)).rejects.toMatchObject(ENDED);
    await expect(beside).rejects.toMatchObject(ENDED);
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("takes no answer from work that carried on without its engine", async () => {
    const careless: Work<string> = async (conn) => { await killing(conn).catch(() => {}); return "nothing found"; };
    await expect(evaluate(careless, { again: true })).rejects.toMatchObject(ENDED);
  });

  it("tells work that catches its own failures that this one is not its own", async () => {
    let told: boolean | undefined;
    await boundedEvaluation(async (conn, bounds) => { await killing(conn).catch(() => {}); told = bounds.interrupted(); }, { scope: testAccountScope() }).catch(() => {});
    expect(told).toBe(true);
  });

  it("an engine that ends before it is ready is started once more, and the log says why it ended", async () => {
    resetQueryInstance();
    const create = vi.spyOn(RemoteInstance, "create").mockRejectedValue(new EngineEnded("exit code 1"));
    await expect(evaluate(rowsOf("SELECT 1"), { again: true })).rejects.toMatchObject(ENDED);
    expect(create).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/^\[query engine\] its process ended \(exit code 1\) before it was ready/));
    create.mockRestore();
    expect(await ask("SELECT 1")).toEqual([[1]]);
  });

  it("a connection of an engine that ended says so and closes without harm", async () => {
    const conn = await connectQueryInstance();
    signal(conn, "SIGKILL");
    await conn.instance.whenEnded;
    await expect(conn.run("SELECT 1")).rejects.toThrow("SIGKILL");
    conn.interrupt(); conn.disconnectSync();
    expect(await ask("SELECT 3")).toEqual([[3]]);
  });
});

describe("a statement that does not stop at its limit", () => {
  it("is ended with its engine within the grace, and the next query is answered", async () => {
    const begun = performance.now();
    await expect(evaluate(hanging, { budgetMs: 1_000 })).rejects.toMatchObject({ code: "query_timeout", status: 408 });
    expect(performance.now() - begun).toBeLessThan(5_000);
    expect(await ask("SELECT 4")).toEqual([[4]]);
  });

  it("is ended when it hangs before the work begins, while the datasets are mounted", async () => {
    const conn = await connectQueryInstance(), engine = conn.instance;
    signal(conn, "SIGSTOP");
    await expect(evaluate(rowsOf("SELECT 1"), { budgetMs: 1_000 })).rejects.toMatchObject({ code: "query_timeout" });
    conn.disconnectSync();
    // No statement of its own was under way, so the limit alone ends nothing.
    expect(engine.ended).toBeNull();
    engine.end("the test is over");
  });

  it("answers a query beside it once more", async () => {
    const innocent = vi.fn<Work<unknown[]>>(async (conn) => {
      if (innocent.mock.calls.length === 1) await conn.run(SLOW);
      return rowsOf("SELECT 'right'")(conn);
    });
    const beside = evaluate(innocent, { again: true });
    await underWay(1);
    await expect(evaluate(hanging, { budgetMs: 1_000, again: true })).rejects.toMatchObject({ code: "query_timeout" });
    expect(await beside).toEqual([["right"]]);
    expect(innocent).toHaveBeenCalledTimes(2);
  });

  it("does not hold up files or the health answer while it hangs", async () => {
    const asked = [evaluate(hanging, { budgetMs: 1_500 }), ...Array.from({ length: 5 }, () => evaluate(rowsOf(SLOW), { budgetMs: 1_500 }))];
    void Promise.allSettled(asked);
    await underWay(4);
    await new Promise((done) => setTimeout(done, 100));
    await stat(dir);
    expect(await queryEngineAnswers()).toBe(true);
    for (const one of asked) await expect(one).rejects.toMatchObject({ code: "query_timeout" });
    expect(await ask("SELECT 5")).toEqual([[5]]);
  });

  it("leaves the engine alone when a statement only waited for its turn", async () => {
    const conn = await connectQueryInstance(), engine = conn.instance;
    const busy = Array.from({ length: 4 }, () => evaluate(rowsOf(SLOW), { budgetMs: 4_500 }));
    void Promise.allSettled(busy);
    await underWay(4);
    await expect(evaluate(rowsOf("SELECT 6"), { budgetMs: 500 })).rejects.toMatchObject({ code: "query_timeout" });
    for (const one of busy) await expect(one).rejects.toMatchObject({ code: "query_timeout" });
    expect(engine.ended).toBeNull();
    conn.disconnectSync();
  });
});

describe("those that may have ended an engine", () => {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  /** The one that kills comes to the line after the other. */
  const killingLate: Work<unknown[]> = async (conn) => { try { return await killing(conn); } catch (error) { await wait(100); throw error; } };
  /** Two at work when the engine ends, so that neither is known to be the cause. */
  const both = async (first: Work<unknown[]>, second: Work<unknown[]>, options: Partial<EvaluationOptions> = {}) => {
    const one = evaluate(first, { again: true }); void one.catch(() => {});
    await underWay(1);
    const two = evaluate(second, { again: true, ...options }); void two.catch(() => {});
    return [one, two] as const;
  };

  it("are asked again one at a time", async () => {
    let at = 0, most = 0;
    const work = (first: Work<unknown[]>): Work<unknown[]> => {
      let asked = 0;
      return async (conn) => {
        if (asked++ === 0) return first(conn);
        most = Math.max(most, ++at);
        await wait(50);
        at--;
        return rowsOf("SELECT 'again'")(conn);
      };
    };
    const [one, two] = await both(work(rowsOf(SLOW)), work(killing));
    expect(await Promise.all([one, two])).toEqual([[["again"]], [["again"]]]);
    expect(most).toBe(1);
  });

  it("do not wait for their turn without end", async () => {
    let asked = 0;
    // Its second run holds the line for longer than the other may wait.
    const slowAgain: Work<unknown[]> = async (conn) => { if (asked++ === 0) return rowsOf(SLOW)(conn); await wait(2_500); return []; };
    const second = vi.fn(killingLate);
    const [one, two] = await both(slowAgain, second, { budgetMs: 1_000 });
    await expect(two).rejects.toMatchObject(ENDED);
    expect(second).toHaveBeenCalledTimes(1);
    expect(await one).toEqual([]);
  });

  it("leave the line when their caller has left", async () => {
    let asked = 0;
    const slowAgain: Work<unknown[]> = async (conn) => { if (asked++ === 0) return rowsOf(SLOW)(conn); await wait(1_500); return []; };
    const second = vi.fn(killingLate), left = new AbortController();
    const [one, two] = await both(slowAgain, second, { signal: left.signal });
    await vi.waitFor(() => expect(asked).toBe(2), 3_000);
    await wait(200);
    left.abort();
    let ended = false;
    void one.then(() => { ended = true; });
    await expect(two).rejects.toBeInstanceOf(EvaluationCancelled);
    // At once, not when its turn would have come.
    expect(ended).toBe(false);
    expect(second).toHaveBeenCalledTimes(1);
    expect(await one).toEqual([]);
  });
});

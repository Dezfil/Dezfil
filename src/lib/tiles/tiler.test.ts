import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { knownTilerVersion, probeTilerVersion, runTiler, tilerAvailable, tilerFound, tilerVersion, tippecanoePath } from "./tiler";

/**
 * Tiler capability probe. The dev/CI environment has tippecanoe installed —
 * the real binary answers the probe; a broken path degrades to unavailable
 * instead of throwing.
 */

/** Every program this file's code started, by its path. */
const runs = vi.hoisted(() => ({ programs: [] as string[] }));
vi.mock("node:child_process", async importOriginal => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return { ...real, execFile: ((file: string, ...rest: unknown[]) => {
    runs.programs.push(file);
    return (real.execFile as (...args: unknown[]) => unknown)(file, ...rest);
  }) as typeof real.execFile };
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "dezfil-tiler-"));
  runs.programs = [];
});
afterEach(() => {
  vi.useRealTimers();
  // A program a failing test left running is ended by its own id.
  for (const file of pidFiles) {
    const pid = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
    if (Number.isInteger(pid) && pid > 1 && alive(pid)) process.kill(pid, "SIGKILL");
  }
  pidFiles = [];
  delete process.env.DEZFIL_TIPPECANOE;
  rmSync(dir, { recursive: true, force: true });
});

/** Where this test's stubborn programs note their process ids. */
let pidFiles: string[] = [];

/** Whether a process is still there. */
function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** A program that ignores the polite stop and would run on for a while.
 * Its process id is noted, whole, once the stop is already ignored. */
function stubborn(): { file: string; pid: () => number } {
  const pidFile = path.join(dir, `stubborn-${pidFiles.length}.pid`);
  pidFiles.push(pidFile);
  const file = path.join(dir, `stubborn-${pidFiles.length}`);
  writeFileSync(file, `#!/bin/sh\ntrap '' TERM\necho $$ > '${pidFile}.tmp' && mv '${pidFile}.tmp' '${pidFile}'\nexec sleep 20\n`, { mode: 0o755 });
  return { file, pid: () => (existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0) };
}

/** A program that starts a helper holding its output pipes for `seconds`
 * and exits at once, its version banner written first when asked. The
 * helper's id is noted, whole, before the program exits, and the program
 * holds off the polite stop until then: a stop landing first on a loaded
 * machine would end it before the note, leaving no helper to find.
 *
 * It is launched once before it is handed over, doing nothing: the first
 * launch of a newly written program pays the system's check of it, which
 * has taken longer than the cases' 300 ms on this platform, and would end
 * the timed run before the program reached its note. */
function leavesHelper(seconds: number): { file: string; helper: () => number } {
  const pidFile = path.join(dir, `helper-${pidFiles.length}.pid`);
  pidFiles.push(pidFile);
  const file = path.join(dir, `leaves-helper-${pidFiles.length}`);
  writeFileSync(file, [
    "#!/bin/sh",
    'if [ "$1" = "--prime" ]; then exit 0; fi',
    "trap '' TERM",
    'if [ "$1" = "--version" ]; then echo "tippecanoe v0.0-helper" >&2; fi',
    `sleep ${seconds} &`,
    `echo $! > '${pidFile}.tmp' && mv '${pidFile}.tmp' '${pidFile}'`,
    "exit 0",
  ].join("\n") + "\n", { mode: 0o755 });
  spawnSync(file, ["--prime"]);
  return { file, helper: () => (existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0) };
}

/** A stand-in tiler: answers its version, then runs `body` for a build. */
function program(name: string, body: string, mode = 0o755): string {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "tippecanoe v0.0-${name}" >&2; exit 0; fi\n${body}\n`, { mode });
  return file;
}

describe("tiler capability", () => {
  it("finds the real tippecanoe and reports its version", async () => {
    expect(await tilerAvailable()).toBe(true);
    expect(await tilerVersion()).toMatch(/tippecanoe/);
  });

  it("degrades to unavailable when the binary cannot run", async () => {
    process.env.DEZFIL_TIPPECANOE = "/nonexistent/tippecanoe";
    expect(tippecanoePath()).toBe("/nonexistent/tippecanoe");
    expect(await tilerAvailable()).toBe(false);
    expect(await tilerVersion()).toBeNull();
  });

  it("re-probes when the configured binary changes back", async () => {
    process.env.DEZFIL_TIPPECANOE = "/nonexistent/tippecanoe";
    expect(await tilerAvailable()).toBe(false);
    delete process.env.DEZFIL_TIPPECANOE;
    expect(await tilerAvailable()).toBe(true);
  });
});

describe("what is known without running the tiler", () => {
  it("finds the configured binary by a file check, on the search path for a bare name, running nothing", () => {
    expect(tilerFound()).toBe(true);
    process.env.DEZFIL_TIPPECANOE = program("present", "exit 0");
    expect(tilerFound()).toBe(true);
    for (const missing of ["/nonexistent/tippecanoe", "no-such-tiler-on-the-search-path", dir, program("unrunnable", "exit 0", 0o644)]) {
      process.env.DEZFIL_TIPPECANOE = missing;
      expect(tilerFound(), missing).toBe(false);
    }
    expect(runs.programs).toEqual([]);
  });

  it("knows the version only once a probe of the configured binary has answered, and reading it runs nothing", async () => {
    process.env.DEZFIL_TIPPECANOE = program("first", "exit 0");
    expect(knownTilerVersion()).toBeNull();
    expect(runs.programs).toEqual([]);
    expect(await tilerVersion()).toBe("tippecanoe v0.0-first");
    expect(knownTilerVersion()).toBe("tippecanoe v0.0-first");
    // Another binary: nothing known of it yet.
    process.env.DEZFIL_TIPPECANOE = program("second", "exit 0");
    expect(knownTilerVersion()).toBeNull();
    expect(runs.programs).toHaveLength(1);
  });

  it("a fresh probe reads the binary as it is now, and every later read sees it", async () => {
    const file = program("before", "exit 0");
    process.env.DEZFIL_TIPPECANOE = file;
    expect(await tilerVersion()).toBe("tippecanoe v0.0-before");
    writeFileSync(file, `#!/bin/sh\necho "tippecanoe v0.0-after" >&2\n`, { mode: 0o755 });
    // The memo still answers the first probe until one is asked afresh.
    expect(await tilerVersion()).toBe("tippecanoe v0.0-before");
    expect(await probeTilerVersion()).toBe("tippecanoe v0.0-after");
    expect(knownTilerVersion()).toBe("tippecanoe v0.0-after");
    expect(await tilerVersion()).toBe("tippecanoe v0.0-after");
  });
});

describe("one bounded run of the tiler", () => {
  const points = () => {
    const input = path.join(dir, "points.geojsonl");
    // Two places: the tiler guesses its zooms from the spread between them.
    writeFileSync(input, [[13.4, 52.52], [13.41, 52.53]]
      .map(coordinates => JSON.stringify({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates } })).join("\n") + "\n");
    return { input, output: path.join(dir, "points.pmtiles") };
  };

  it("builds an archive with the real tiler", async () => {
    const { input, output } = points();
    expect(await runTiler(input, output, 30_000)).toEqual({ ok: true });
    expect(statSync(output).size).toBeGreaterThan(0);
  });

  it("puts its temporary files beside its output, and says which process it is", async () => {
    const { input, output } = points(), told = path.join(dir, "told"), program = path.join(dir, "telling");
    writeFileSync(program, `#!/bin/sh\necho "$$ $@" > '${told}'\n`, { mode: 0o755 });
    process.env.DEZFIL_TIPPECANOE = program;
    const started: number[] = [];
    expect(await runTiler(input, output, 30_000, undefined, (pid) => started.push(pid))).toEqual({ ok: true });
    const [pid, ...given] = readFileSync(told, "utf8").trim().split(" ");
    expect(started).toEqual([Number(pid)]);
    expect(given[given.indexOf("-t") + 1]).toBe(path.dirname(output));
  });

  it("ends a program that ignores the stop once its time is up, and returns only once it is gone", async () => {
    const { input, output } = points();
    const program = stubborn();
    process.env.DEZFIL_TIPPECANOE = program.file;
    const started = Date.now();
    const run = await Promise.race([runTiler(input, output, 1_500), sleep(10_000).then(() => "still running" as const)]);
    expect(program.pid()).toBeGreaterThan(1);
    expect(run).toMatchObject({ ok: false, reason: "timed_out" });
    expect(alive(program.pid()), "the stopped program is still running").toBe(false);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("ends a program that ignores the stop once its signal aborts, and returns only once it is gone", async () => {
    const { input, output } = points();
    const program = stubborn();
    process.env.DEZFIL_TIPPECANOE = program.file;
    const controller = new AbortController();
    const running = runTiler(input, output, 30_000, controller.signal);
    await vi.waitFor(() => expect(program.pid()).toBeGreaterThan(1), { timeout: 5_000 });
    controller.abort();
    const run = await Promise.race([running, sleep(10_000).then(() => "still running" as const)]);
    expect(run).toMatchObject({ ok: false, reason: "timed_out" });
    expect(alive(program.pid()), "the stopped program is still running").toBe(false);
  });

  it("ends a version probe that ignores the stop once its time is up, answering unknown once it is gone", async () => {
    const program = stubborn();
    process.env.DEZFIL_TIPPECANOE = program.file;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const probing = probeTilerVersion();
    for (let i = 0; i < 500 && program.pid() <= 1; i += 1) await sleep(10);
    expect(program.pid()).toBeGreaterThan(1);
    // Well past the probe's own limit and any grace after it.
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    expect(await Promise.race([probing, sleep(5_000).then(() => "still running" as const)])).toBeNull();
    expect(alive(program.pid()), "the stopped probe is still running").toBe(false);
    expect(knownTilerVersion()).toBeNull();
  });

  it("returns at its time though the program has exited and a helper still holds its pipes, letting the pipes go", async () => {
    const { input, output } = points();
    const helped = leavesHelper(4);
    process.env.DEZFIL_TIPPECANOE = helped.file;
    const started = Date.now();
    const run = await runTiler(input, output, 300);
    const took = Date.now() - started;
    await vi.waitFor(() => expect(helped.helper()).toBeGreaterThan(1), { timeout: 5_000 });
    expect(took, "the run waited on the helper past its time").toBeLessThan(300 + 1_000);
    expect(run).toMatchObject({ ok: false, reason: "timed_out" });
  });

  it("returns at its time while a helper holds the program's pipes for good", async () => {
    const { input, output } = points();
    const helped = leavesHelper(120);
    process.env.DEZFIL_TIPPECANOE = helped.file;
    const run = await Promise.race([runTiler(input, output, 300), sleep(5_000).then(() => "still running" as const)]);
    await vi.waitFor(() => expect(helped.helper()).toBeGreaterThan(1), { timeout: 5_000 });
    expect(run).toMatchObject({ ok: false, reason: "timed_out" });
  });

  it("returns once its signal aborts though the program has exited and a helper still holds its pipes", async () => {
    const { input, output } = points();
    const helped = leavesHelper(120);
    process.env.DEZFIL_TIPPECANOE = helped.file;
    const controller = new AbortController();
    const running = runTiler(input, output, 30_000, controller.signal);
    await vi.waitFor(() => expect(helped.helper()).toBeGreaterThan(1), { timeout: 5_000 });
    // The program itself is gone by now; only the helper holds the pipes.
    await sleep(200);
    controller.abort();
    const run = await Promise.race([running, sleep(5_000).then(() => "still running" as const)]);
    expect(run).toMatchObject({ ok: false, reason: "timed_out" });
  });

  it("answers a version probe unknown at its limit while a helper holds the program's pipes", async () => {
    const helped = leavesHelper(120);
    process.env.DEZFIL_TIPPECANOE = helped.file;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const probing = probeTilerVersion();
    for (let i = 0; i < 500 && helped.helper() <= 1; i += 1) await sleep(10);
    expect(helped.helper()).toBeGreaterThan(1);
    await sleep(200);
    // Past the probe's own limit and any grace after it.
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    expect(await Promise.race([probing, sleep(5_000).then(() => "still running" as const)])).toBeNull();
    expect(knownTilerVersion()).toBeNull();
  });

  it("names a missing program, a failure with its last words, and a run stopped past its time or by its signal", async () => {
    const { input, output } = points();
    process.env.DEZFIL_TIPPECANOE = "/nonexistent/tippecanoe";
    expect(await runTiler(input, output, 5_000)).toEqual({ ok: false, reason: "not_found", detail: "" });
    process.env.DEZFIL_TIPPECANOE = program("crashing", 'echo "boom: one" >&2\necho "boom: two" >&2\nexit 3');
    expect(await runTiler(input, output, 5_000)).toEqual({ ok: false, reason: "failed", detail: "boom: one boom: two" });
    process.env.DEZFIL_TIPPECANOE = program("hanging", "exec sleep 30");
    const started = Date.now();
    expect(await runTiler(input, output, 300)).toMatchObject({ ok: false, reason: "timed_out" });
    const controller = new AbortController();
    const stopped = runTiler(input, output, 30_000, controller.signal);
    setTimeout(() => controller.abort(), 100);
    expect(await stopped).toMatchObject({ ok: false, reason: "timed_out" });
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

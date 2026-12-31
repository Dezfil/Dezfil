#!/usr/bin/env node
// Runs one part of the browser suite: for each of its setups it starts a
// server on an empty data folder, runs the specs against it and stops it.
//
//   node run.mjs --app <built checkout> --part shared-3-of-12 --out <folder> --minutes 40
//
// Into the folder go one result file per setup, which summary.mjs reads, and
// under traces/ what is needed to read a failure: Playwright's trace and
// picture of each failed try and the server's log. A failed test does not fail
// this script; a setup that could not run is written down as a problem.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, createWriteStream, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { COMMON, PORT, notShared, setupsOf } from "./setups.mjs";

const { values: args } = parseArgs({ options: {
  app: { type: "string" }, part: { type: "string" }, out: { type: "string" }, minutes: { type: "string", default: "40" },
} });
const app = path.resolve(args.app), out = path.resolve(args.out);
const deadline = Date.now() + Number(args.minutes) * 60_000;
const reporter = fileURLToPath(new URL("./reporter.mjs", import.meta.url));
const scratch = path.join(app, ".claude", "browser-suite");
mkdirSync(scratch, { recursive: true });
mkdirSync(path.join(out, "logs"), { recursive: true });

/** This process's environment without what would reach the app's settings. */
const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(DEZFIL_|OPENAI_|ANTHROPIC_|NODE_OPTIONS$|PORT$)/.test(name)));
const merged = (...parts) => Object.fromEntries(Object.entries(Object.assign({}, ...parts)).filter(([, value]) => value !== null));

/** The browser the server draws pictures with: Playwright's headless shell. */
function renderer() {
  const home = process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(process.env.HOME, ".cache/ms-playwright");
  const found = globSync(path.join(home, "chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell"));
  if (found.length === 0) throw new Error(`No headless shell under ${home}: run "npx playwright install chromium"`);
  return found.sort().at(-1);
}

/** Maps need WebGL. Asked before the specs run: without it a few hundred
 * cases would fail one by one, each with a reason of its own. */
async function checkWebGL(name) {
  const browser = await createRequire(path.join(app, "package.json"))("@playwright/test")[name].launch();
  try {
    const page = await browser.newPage();
    const answer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) return null;
      gl.clearColor(0, 0.6, 0.4, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const pixel = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      return { pixel: [...pixel], name: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) };
    });
    if (answer?.pixel.join() !== "0,153,102,255") throw new Error(`WebGL does not draw in ${name} here: ${JSON.stringify(answer)}`);
    console.log(`WebGL draws in ${name}, through ${answer.name}`);
  } finally { await browser.close(); }
}

/** The checkout's own Playwright configuration, with one thing added: by
 * default headless Chromium on Linux rounds every letter to whole pixels, so
 * a line of text comes out several pixels wider or narrower than on a
 * person's screen, and the cases that measure text fail for that alone. */
function configuration(name) {
  const file = path.join(app, "playwright.hosted.config.ts");
  writeFileSync(file, `import config from "./${path.basename(name, ".ts")}";
const drawn = (use: any = {}) => ({ ...use, launchOptions: { ...use.launchOptions, args: [...(use.launchOptions?.args ?? []), "--font-render-hinting=none"] } });
export default config.projects
  ? { ...config, projects: config.projects.map((each) => each.name === "chromium" ? { ...each, use: drawn(each.use) } : each) }
  : { ...config, use: drawn(config.use) };
`);
  return file;
}

const running = [];
/** Start a program in a process group of its own, its output into a file. */
function start(name, command, params, options = {}) {
  const log = createWriteStream(path.join(out, "logs", `${name}.log`));
  const child = spawn(command, params, { cwd: app, detached: true, stdio: ["ignore", "pipe", "pipe"], ...options });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.once("error", (error) => log.write(`${error}\n`));
  const entry = { name, child, stop: () => stopGroup(child) };
  running.push(entry);
  return entry;
}
async function stopGroup(child) {
  if (!child.pid) return;
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    try { process.kill(-child.pid, signal); } catch { return; }
    for (let i = 0; i < 40 && child.exitCode === null && child.signalCode === null; i += 1) await wait(250);
  }
}
async function answers(url, what, child, seconds = 90) {
  for (let i = 0; i < seconds * 2; i += 1) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) throw new Error(`${what} ended while it started; its log says why`);
    if (await fetch(url).then((answer) => answer.ok, () => false)) return;
    await wait(500);
  }
  throw new Error(`${what} did not answer within ${seconds} s at ${url}`);
}
function must(command, params, options = {}) {
  const done = spawnSync(command, params, { encoding: "utf8", ...options });
  if (done.status !== 0) throw new Error(`${command} ${params[0]}: ${done.stderr || done.error}`.trim());
  return done.stdout.trim();
}

/** What a setup needs beside its server. Each answers with what it adds to
 * the environment of the server and of the test process. */
const fixtures = {
  async isochrone(setup) {
    const { child } = start(`${setup}-fixture`, process.execPath, ["scripts/isochrone-fixture.mjs", "3199"]);
    await wait(1000);
    if (child.exitCode !== null) throw new Error("The travel time fixture did not start");
  },
  async basemap(setup) {
    const { child } = start(`${setup}-fixture`, process.execPath, ["scripts/loopback-basemap-serve.mjs", "3582"]);
    await answers("http://127.0.0.1:3582/style.json", "The basemap fixture", child);
  },
  /** A released catalogue as a folder: the journey wants nine templates or
   * more, and the server reads none of them from the network. */
  async templates() {
    const folder = path.join(scratch, "templates");
    mkdirSync(folder, { recursive: true });
    const release = "https://github.com/Dezfil/templates/releases/download/2026-10-25/";
    const fetched = async (name) => {
      const answer = await fetch(release + name);
      if (!answer.ok) throw new Error(`${name} of the template release answered ${answer.status}`);
      writeFileSync(path.join(folder, name), Buffer.from(await answer.arrayBuffer()));
    };
    await fetched("index.json");
    const { templates } = JSON.parse(readFileSync(path.join(folder, "index.json"), "utf8"));
    for (const each of templates) await Promise.all([each.archive, each.pictures.light, each.pictures.dark].map(fetched));
    return { DEZFIL_TEMPLATES_CATALOGUE: folder };
  },
  async postgis() {
    const id = must("docker", ["run", "--rm", "-d", "-p", "54329:5432", "-e", "POSTGRES_PASSWORD=test", "postgis/postgis:16-3.4"]);
    running.push({ name: "postgis", stop: async () => void spawnSync("docker", ["stop", id]) });
    // The image restarts its server once after the first set-up, so ready
    // means that it answers over the network, not on its own socket.
    for (let i = 0; i < 90; i += 1) {
      if (spawnSync("docker", ["exec", id, "psql", "-h", "127.0.0.1", "-U", "postgres", "-c", "select postgis_version()"],
        { env: { ...process.env, PGPASSWORD: "test" } }).status === 0) return;
      await wait(1000);
    }
    throw new Error("PostGIS did not get ready within 90 s");
  },
};

async function startServer(setup, { port, data, extra = {}, name }) {
  const imports = ["./scripts/ingress-preload.mjs", ...(setup.imports ?? [])].map((file) => `--import=${file}`);
  const { child } = start(name, process.execPath,
    [...imports, "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)],
    { env: merged(clean, COMMON, {
      PORT: String(port), DEZFIL_DATA_DIR: data, DEZFIL_CHROMIUM_PATH: renderer(),
      DEZFIL_E2E_LISTEN_PORT: String(port),
      NODE_OPTIONS: `--require ${path.join(app, setup.preload ?? "e2e/assistant-self-port.cjs")}`,
    }, setup.env, extra) });
  await answers(`http://127.0.0.1:${port}/api/health`, "The server", child);
}

async function runSetup(setup) {
  const result = path.join(out, `${setup.name}.json`);
  const note = (more) => {
    let found = {};
    try { found = JSON.parse(readFileSync(result, "utf8")); } catch { /* nothing was written */ }
    writeFileSync(result, JSON.stringify({ setup: setup.name, part: args.part, ...found, ...more }));
  };
  const files = (setup.files ?? []).filter((file) => globSync(path.join(app, "e2e", `${file}.spec.ts`)).length > 0);
  if (setup.files && files.length === 0) { note({ status: "absent", tests: [] }); return; }

  const minutes = (deadline - Date.now()) / 60_000;
  if (minutes < 1) { note({ problem: "No time was left for it" }); return; }
  console.log(`\n=== ${setup.name}: ${files.join(", ") || "the shared specs"} (at most ${Math.round(minutes)} minutes)`);
  try {
    for (const browser of setup.projects ?? ["chromium"]) await checkWebGL(browser);
    const data = mkdtempSync(path.join(scratch, setup.folder ?? "data-"));
    const test = { DEZFIL_DATA_DIR: data };
    let extra = {};
    if (setup.controlFolder) extra = { DEZFIL_PROOF_CONTROL_DIR: path.join(scratch, "control") };
    for (const fixture of setup.fixtures ?? []) Object.assign(extra, await fixtures[fixture](setup.name));
    Object.assign(test, extra);
    const port = setup.port ?? PORT;
    if (setup.server !== false) {
      await startServer(setup, { port, data, extra, name: `${setup.name}-server` });
      test.DEZFIL_BASE_URL = `http://127.0.0.1:${port}`;
    }
    if (setup.second) {
      await startServer({ ...setup, env: { ...setup.env, ...setup.second.env }, imports: [] },
        { port: setup.second.port, data: mkdtempSync(path.join(scratch, "second-")), name: `${setup.name}-second-server` });
      test.DEZFIL_NO_RENDERER_URL = `http://127.0.0.1:${setup.second.port}`;
    }
    // The sign-in of the setup before belongs to a server that is gone.
    rmSync(path.join(app, ".claude/browser-auth.json"), { force: true });

    const params = ["node_modules/@playwright/test/cli.js", "test", ...files.map((file) => `e2e/${file}.spec.ts`),
      `--config=${configuration(setup.config ?? "playwright.config.ts")}`,
      "--workers=1", `--retries=${setup.retries ?? 1}`, "--pass-with-no-tests",
      // The stored pictures are cut on macOS. On another system the letters
      // alone differ, so the case runs and the comparison is left out.
      "--ignore-snapshots",
      `--reporter=list,${reporter}`, `--output=${path.join(out, "traces", setup.name)}`,
      `--global-timeout=${Math.floor(deadline - Date.now())}`];
    if (!setup.config) for (const project of setup.projects ?? ["chromium"]) params.push(`--project=${project}`);
    if (setup.grep) params.push(`--grep=${setup.grep}`);
    if (setup.shard) params.push(`--shard=${setup.shard}`, `--grep-invert=(^|[ /])(${notShared.join("|")})\\.spec\\.ts`);
    const child = spawn(process.execPath, params, { cwd: app, stdio: "inherit",
      env: { ...clean, ...test, ...setup.test, BROWSER_SUITE_RESULT: result } });
    await new Promise((resolve) => child.once("exit", resolve));
    note({});
    if (!JSON.parse(readFileSync(result, "utf8")).tests) note({ problem: "The run ended without a result; the job's log says why" });
  } catch (error) {
    console.error(error);
    note({ problem: error.message });
  } finally {
    for (const each of running.splice(0).reverse()) await each.stop();
  }
  // What the servers wrote goes with the traces, and only with them.
  const { problem, tests = [] } = JSON.parse(readFileSync(result, "utf8"));
  if (!problem && !tests.some((test) => test.outcome === "failed" || test.outcome === "flaky")) return;
  const traces = path.join(out, "traces", setup.name);
  mkdirSync(traces, { recursive: true });
  for (const log of globSync(path.join(out, "logs", `${setup.name}-{server,second-server,fixture}.log`))) copyFileSync(log, path.join(traces, path.basename(log)));
}

for (const setup of setupsOf(args.part)) await runSetup(setup);

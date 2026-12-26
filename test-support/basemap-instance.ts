import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { assertBuiltCheckout, freePort } from "../scripts/docs-pictures-instance.mjs";
import { provisionJourney } from "../scripts/journey-auth.mjs";
import { journeyApi } from "../scripts/journey-http.mjs";
import { captureBasis } from "../scripts/revision-fixtures.mjs";
import { pictureBasemap } from "./picture-basemap";
import { pointStyle } from "./picture-pixels";

/**
 * Servers of this checkout's build for the proofs of where the built-in
 * basemaps come from. The same workspace is served under many deployments
 * (no variable, a host of the operator's own, one that refuses, a value the
 * server cannot use), some of them one after the other on one data folder,
 * so a proof starts its own servers rather than drive one that runs.
 *
 * Each server has a port of its own, a scratch data folder, an environment
 * that inherits nothing but the path and the home folder, loopback on its
 * egress allow list, and no way off this machine: no outside name resolves
 * for it, and the names it looked up are kept
 * (closed-network-preload.mjs).
 */

/** The host the built-in basemaps come from while no variable is set. */
export const DEFAULT_HOST = "tiles.openfreemap.org";

const root = process.cwd();
const preload = pathToFileURL(path.join(root, "test-support/closed-network-preload.mjs")).href;

/** A scratch folder for one proof, under DEZFIL_DATA_DIR, which names the
 * run's own; `remove` deletes it. */
export async function scratchFolder(name: string): Promise<{ folder: string; remove(): Promise<void> }> {
  const parent = process.env.DEZFIL_DATA_DIR;
  if (!parent) throw new Error("Name a scratch folder for this run in DEZFIL_DATA_DIR.");
  await mkdir(parent, { recursive: true });
  const folder = await mkdtemp(path.join(parent, `${name}-`));
  return { folder, remove: () => rm(folder, { recursive: true, force: true }) };
}

export interface BuiltInstance {
  readonly base: string;
  readonly port: number;
  /** What the server wrote to its output so far. */
  output(): string;
  /** Every outside name this server looked up, in order. */
  names(): string[];
  /** Ends the server and waits until its port refuses. */
  stop(): Promise<void>;
}

/** Whether something listens on the port. */
const listening = (port: number) => new Promise<boolean>((resolve) => {
  const socket = connect(port, "127.0.0.1");
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
});

/**
 * Start the build in this checkout over `data`, with `environment` on top
 * of the harness's own. A renderer is named only where a proof asks for
 * one, so a journey's own browser is the only one that loads a basemap.
 */
export async function startInstance({ data, environment = {}, readyWithin = 60_000 }: {
  data: string; environment?: Record<string, string>; readyWithin?: number;
}): Promise<BuiltInstance> {
  assertBuiltCheckout(root);
  await mkdir(data, { recursive: true });
  const port = await freePort();
  if (port === 3000) throw new Error("Port 3000 is a developer's own server.");
  const names = path.join(data, "..", `${path.basename(data)}-${port}.names`);
  const child = spawn(process.execPath, ["--import=./scripts/ingress-preload.mjs", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: root, stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", TZ: "UTC", NEXT_TELEMETRY_DISABLED: "1", PORT: String(port),
      NODE_OPTIONS: `--import=${preload}`, DEZFIL_TEST_NAMES_LOG: names,
      DEZFIL_DATA_DIR: data, DEZFIL_EGRESS_ALLOWLIST: "127.0.0.1", DEZFIL_CHROMIUM_PATH: path.join(data, "no-browser"),
      // A port nothing listens on: the area pickers read no real source.
      DEZFIL_OVERTURE_S3_ENDPOINT: "127.0.0.1:9", DEZFIL_OVERPASS_URL: "http://127.0.0.1:9/",
      ...environment,
    },
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
  const gone = () => child.exitCode !== null || child.signalCode !== null;
  const stop = async () => {
    if (!gone()) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    if (await listening(port)) throw new Error(`Port ${port} still answers after its server ended.`);
  };
  const base = `http://127.0.0.1:${port}`;
  try {
    const deadline = Date.now() + readyWithin;
    for (;;) {
      if (gone()) throw new Error(`The instance stopped while starting:\n${output}`);
      try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not listening yet */ }
      if (Date.now() >= deadline) throw new Error(`The instance did not answer /api/health within ${readyWithin / 1000} s:\n${output}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!existsSync(names)) throw new Error("The closed network did not load into the server.");
  } catch (error) {
    await stop();
    throw error;
  }
  return { base, port, output: () => output, names: () => readFileSync(names, "utf8").split("\n").filter(Boolean), stop };
}

/** The two people of the proofs: an admin who owns everything, and one who
 * may only view what the admin shares. */
export const OWNER = { name: "Lena Ortiz", email: "lena@example.test", password: "tide tables at noon" };
export const VIEWER = { name: "Jonas Berg", email: "jonas@example.test", password: "lantern maps at dusk" };

type Api = ReturnType<typeof journeyApi>;
export interface Seeded {
  readonly api: Api;
  /** The `name=value` of each person's browser session. */
  readonly owner: { cookie: string };
  readonly viewer: { cookie: string };
  readonly project: string;
}

/** Signs a person into a store that knows them, or makes the first account. */
export async function signIn(base: string, person: typeof OWNER): Promise<{ api: Api; cookie: string }> {
  const { token, cookie } = await provisionJourney(base, person);
  return { api: journeyApi(base, { token }), cookie: cookie! };
}

/** The answer's body, or a failure that names the step and what came back. */
export function expectAnswer(answer: { status: number; json: unknown }, status: number, step: string) {
  if (answer.status !== status) throw new Error(`${step}: ${answer.status} ${JSON.stringify(answer.json)}`);
  // The fixtures read the documented answers by name; the API's own tests hold their shape.
  return answer.json as Record<string, never> & { id: string };
}

/** A fresh store's people: the admin, the second account invited and signed
 * in, and a project the admin shares with it as Viewer. */
export async function seedPeople(base: string): Promise<Seeded> {
  const owner = await signIn(base, OWNER);
  const invited = expectAnswer(await owner.api("POST", "/api/users", { body: { name: VIEWER.name, email: VIEWER.email } }), 201, "invite the second account") as unknown as { signInUrl: string };
  const secret = new URLSearchParams(new URL(invited.signInUrl).hash.slice(1)).get("secret");
  const redeemed = await fetch(`${base}/api/auth/redeem`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify({ secret, password: VIEWER.password }) });
  if (redeemed.status !== 200) throw new Error(`The second account sets its password: ${redeemed.status}`);
  await redeemed.body?.cancel();
  const viewer = await signIn(base, VIEWER);
  const { account } = expectAnswer(await viewer.api("GET", "/api/account"), 200, "read the second account") as unknown as { account: { sqlName: string } };
  const project = expectAnswer(await owner.api("POST", "/api/projects", { body: { name: "Shared survey" } }), 201, "create the project").id;
  expectAnswer(await owner.api("PUT", `/api/projects/${project}/people/${account.sqlName}`, { body: { role: "viewer" } }), 200, "share the project");
  return { api: owner.api, owner: { cookie: owner.cookie }, viewer: { cookie: viewer.cookie }, project };
}

/** The one layer the proofs' maps draw: four points round Null Island, far
 * enough apart to frame, in a colour no basemap here has. */
export const LAYER_COLOUR = [233, 90, 45] as const;
export const LAYER = {
  name: "Stations", sql: "SELECT i AS id, ST_Point(i % 2, i // 2) AS geom FROM range(4) t(i)", style: pointStyle(LAYER_COLOUR, 10),
};

/** A map in the shared project with that layer, on the basemap `patch` names. */
export async function seedMap({ api, project }: Pick<Seeded, "api" | "project">, name: string, patch: Record<string, unknown>): Promise<string> {
  const map = expectAnswer(await api("POST", "/api/maps", { body: { name, projectId: project } }), 201, `create ${name}`);
  expectAnswer(await api("POST", `/api/maps/${map.id}/layers`, { basis: captureBasis(map), body: LAYER }), 201, `add ${name}'s layer`);
  const basis = captureBasis(expectAnswer(await api("GET", `/api/maps/${map.id}`), 200, `read ${name}`));
  expectAnswer(await api("PATCH", `/api/maps/${map.id}`, { basis, body: { viewport: { lng: 0.5, lat: 0.5, zoom: 5 }, ...patch } }), 200, `set ${name}`);
  return map.id;
}

/** Publishes a map, and answers its link's token. */
export async function publish({ api }: Pick<Seeded, "api">, map: string): Promise<string> {
  const basis = captureBasis(expectAnswer(await api("GET", `/api/maps/${map}`), 200, "read the map to publish"));
  return (expectAnswer(await api("POST", `/api/maps/${map}/publish`, { basis }), 201, "publish the map") as unknown as { token: string }).token;
}

/** What the stand-in's Dark is drawn on: no colour of the stub host's, so a
 * picture says which of the two it was drawn from. */
export const STAND_IN_DARK = [96, 24, 32] as const;

/**
 * A stand-in for the default host on this machine: the three styles over
 * https at the default host's own name, with every request recorded, for
 * the server's renderer, whose browser no proof can watch. `environment` is
 * what an instance is started with to reach it: the name answers this
 * machine for that server alone, and its renderer is `browser` told to take
 * the stand-in's certificate, which no authority signed.
 */
export async function defaultHostStandIn(folder: string, browser: string) {
  const [key, cert] = [path.join(folder, "stand-in.key"), path.join(folder, "stand-in.pem")];
  await promisify(execFile)("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2",
    "-subj", `/CN=${DEFAULT_HOST}`, "-addext", `subjectAltName=DNS:${DEFAULT_HOST}`, "-keyout", key, "-out", cert]);
  const host = await pictureBasemap({ origin: `https://${DEFAULT_HOST}`, grounds: { dark: STAND_IN_DARK }, tls: { key: await readFile(key, "utf8"), cert: await readFile(cert, "utf8") } });
  const renderer = path.join(folder, "renderer.sh");
  await writeFile(renderer, `#!/bin/sh\nexec "${browser}" --ignore-certificate-errors "$@"\n`);
  await chmod(renderer, 0o700);
  return { requests: host.requests, close: host.close, environment: { DEZFIL_CHROMIUM_PATH: renderer, DEZFIL_TEST_DEFAULT_HOST_PORT: String(host.port) } };
}

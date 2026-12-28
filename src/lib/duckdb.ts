import { createTrustedInstance } from "./trusted-storage";
import { currentTrustedOperation, isTrustedOperationRefusal } from "./trusted-operation";
import { runTrustedConnection, trustedEngineError } from "./trusted-connection";
import { registerQueryStore } from "./query/retained";
import { placeStatements, STATEMENTS_AT_ONCE } from "./query/statement-places";
import { rowWeight } from "./query/result-budget";
import { isEngineEnded, RemoteInstance, type RemoteConnection } from "./engine/remote";
import type { DatasetScope } from "@/lib/query/access";
import {
  DuckDBInstance,
  type DuckDBConnection,
} from "@duckdb/node-api";
import path from "node:path";
import { rmSync } from "node:fs";
import { dataDir } from "@/lib/config";
import { loadTrustedH3 } from "./trusted-h3";
import { limits } from "@/lib/limits";
import { ensureTileDirs, tileScratchDir } from "@/lib/tiles/paths";

/**
 * Server-side query engine. Two separate in-memory instances: a trusted one
 * in this process for ingest/inspection, and a hardened one for user SQL in a
 * process of its own (see engine/remote), so that a query that ends its
 * engine, or that has to be ended with it, leaves the server alone. The
 * hardened one is fenced — filesystem fenced to the artifact directory, extension loading off,
 * configuration locked. Keeping them apart means hardening user queries can
 * never break trusted operations. All durable data lives in GeoParquet
 * artifacts under the data directory, never inside DuckDB itself.
 *
 * The spatial extension is installed at Docker build time (see
 * scripts/install-duckdb-extensions.mjs); DUCKDB_EXTENSION_DIR points at the
 * baked directory so runtime needs no network. In local dev the default
 * extension directory is used and installs on demand.
 */

// Server bundles share native ownership as well as the trusted memory budget.
// Separate instances would each receive the full allowance and reuse the same
// spill directory while another bundle was still reading it.
interface NativeLifetimes {
  trusted: Promise<DuckDBInstance> | null;
  /** The one hardened engine, whichever server bundle asks. */
  query: QueryEngine | null;
  /** Whether its last start failed, with none succeeding since. */
  queryFailed: boolean;
  /** Identity of its catalog, higher with each that is discarded. */
  queryGeneration: number;
  instances: Set<WeakRef<DuckDBInstance>>;
  creating: Set<Promise<unknown>>;
  leases: Set<ReturnType<typeof Promise.withResolvers<void>>>;
}
/** A start of the hardened engine, and what came of it. */
interface QueryEngine {
  attempt: Promise<RemoteInstance>;
  /** Set once it has started, with the extensions it loaded. */
  started: { instance: RemoteInstance; extensions: readonly EngineExtension[] } | null;
  /** Connections handed out or on their way. */
  users: number;
  /** No longer in place: it ends with its last user. */
  discarded: boolean;
}
const nativeKey = Symbol.for("dezfil.native-engine-lifetimes");
const nativeHost = process as typeof process & { [nativeKey]?: NativeLifetimes };
const nativeState = nativeHost[nativeKey] ??= { trusted: null, query: null, queryFailed: false, queryGeneration: 0, instances: new Set(), creating: new Set(), leases: new Set() };

const nativeInstances = nativeState.instances;
const nativeCreating = nativeState.creating;
const leases = nativeState.leases;
function watchInstance(promise: Promise<DuckDBInstance>): Promise<DuckDBInstance> {
  void watchCreation(promise).then(instance => { nativeInstances.add(new WeakRef(instance)); }, () => {});
  return promise;
}
function watchCreation<T>(promise: Promise<T>): Promise<T> {
  nativeCreating.add(promise);
  void promise.then(() => nativeCreating.delete(promise), () => nativeCreating.delete(promise));
  return promise;
}
function holdConnection(): () => void {
  const lease = Promise.withResolvers<void>(); leases.add(lease);
  return () => { leases.delete(lease); lease.resolve(); };
}
function observeDisconnect(conn: DuckDBConnection, release: () => void): void {
  const close = conn.disconnectSync.bind(conn); let closed = false;
  conn.disconnectSync = () => { if (closed) return; close(); closed = true; release(); };
}
registerQueryStore({
  async drain() { await Promise.allSettled([...nativeCreating, ...[...leases].map(l => l.promise)]); },
  busy: () => nativeCreating.size > 0 || leases.size > 0,
  clear() {
    for (const ref of nativeInstances) { ref.deref()?.closeSync(); nativeInstances.delete(ref); }
    rmSync(path.join(dataDir(), "engine-spill"), { recursive: true, force: true });
    nativeState.trusted = null;
    nativeState.query?.started?.instance.closeSync(); resetQueryInstance();
    connectionGenerations = new WeakMap();
  },
});

/**
 * Where version 2 of the engine does something else with the same text, both
 * engines keep to what version 1 did, so that saved queries, maps and
 * workflows answer as they always have:
 *
 *  - `x -> x + 1` still writes a function. The engine drops this spelling
 *    altogether after 2.0; `lambda x: x + 1` is the one that stays.
 *  - `//` and `%` by zero give no value rather than an error.
 *  - A column of nothing but NULL is a column of integers, not of a type of
 *    its own that no file and no reader has.
 *  - A statement that cannot be read, or that names what is not there, leaves
 *    the open transaction as it is: an evaluation asks about names inside its
 *    own.
 *
 * The order of the axes belongs here too, and is set in `loadSpatial`: the
 * spatial extension brings that setting.
 */
export const KEPT_FROM_VERSION_1 = {
  lambda_syntax: "enable_single_arrow",
  error_on_division_by_zero: "false",
  legacy_disable_null_type: "true",
  default_transaction_invalidation_policy: "SYNTACTIC_ERRORS_DO_NOT_INVALIDATE",
};

function baseConfig(): Record<string, string> {
  const config: Record<string, string> = { ...KEPT_FROM_VERSION_1 };
  if (process.env.DUCKDB_EXTENSION_DIR) {
    config.extension_directory = process.env.DUCKDB_EXTENSION_DIR;
  }
  return config;
}

/**
 * Test wiring, never set in a deployment: the repository the hardened
 * instance installs extensions from. The engine downloads with its own
 * HTTP client, which no guard in this process sees, so a test that may
 * make the engine install points this at a loopback repository that
 * records each request; unset, the engine's own repositories apply.
 */
function testExtensionRepository(): string | null {
  return process.env.DEZFIL_TEST_EXTENSION_REPOSITORY || null;
}

/** The extensions the hardened instance loads as it starts. */
export type EngineExtension = "spatial" | "h3" | "json";

const GEOPACKAGE_ONE_THREAD = "OGR_GPKG_STREAM_BASE_IMPL";

/** A start that installs nothing met a spatial extension that is not
 * installed where the engine looks for it. */
export class SpatialNotInstalled extends Error {
  constructor() { super("The spatial extension is not installed."); }
}

/** A port of this machine that refuses, as the geospatial reader's proxy. */
const NOWHERE = "127.0.0.1:1";

/** The words for the geospatial reader, for this process and the one it starts. */
function sayReaderWords(): void {
  if (process.env[GEOPACKAGE_ONE_THREAD] !== "YES") process.env[GEOPACKAGE_ONE_THREAD] = "YES";
  if (process.env.GDAL_HTTP_PROXY !== NOWHERE) process.env.GDAL_HTTP_PROXY = NOWHERE;
  if (process.env.GDAL_HTTPS_PROXY !== NOWHERE) process.env.GDAL_HTTPS_PROXY = NOWHERE;
}

/** The one place that loads the extension, for every engine this process
 * starts. The geospatial reader takes some words from the environment, and
 * these are the app's, whatever the environment says. A GeoPackage is read
 * without a second thread: that is set before the extension is there, and
 * once, since threads of the reader look there. The reader has no business on
 * the network. It takes its proxy each time it wants one, so every engine sets
 * it. No one else goes by these names. */
async function loadSpatial(conn: DuckDBConnection, install = true): Promise<void> {
  sayReaderWords();
  try {
    await conn.run("LOAD spatial");
  } catch (error) {
    if (isTrustedOperationRefusal(error)) throw error;
    if (!install) {
      // Not installed is the one failure said as such; a file that is
      // there but will not load stays the engine's own error.
      const listed = await conn.runAndReadAll("SELECT installed FROM duckdb_extensions() WHERE extension_name = 'spatial'");
      if (listed.getRows()[0]?.[0] !== true) throw new SpatialNotInstalled();
      throw error;
    }
    await conn.run("INSTALL spatial");
    await conn.run("LOAD spatial");
  }
  // Without a word on it, version 2 of the engine refuses each function that
  // depends on the order of the axes. This is the order it always took: the
  // one the coordinate system defines, unless a call says `always_xy`.
  await conn.run("SET GLOBAL geometry_always_xy = false");
}

/**
 * h3 (community extension) powers hexagonal aggregation. Unlike spatial it is
 * optional: if it cannot load (e.g. Offline dev without a prior install), the
 * instance still comes up and only hex-bin layers fail, with a layer-scoped
 * error (plan: degrade, don't break).
 */
async function loadH3(conn: DuckDBConnection, install = true): Promise<boolean> {
  try {
    await conn.run("LOAD h3");
    return true;
  } catch {
    // A start that installs nothing leaves hexagons off until the next.
    if (!install) return false;
    try {
      const repository = testExtensionRepository();
      await conn.run(`INSTALL h3 FROM ${repository ? `'${repository.replace(/'/g, "''")}'` : "community"}`);
      await conn.run("LOAD h3");
      return true;
    } catch {
      return false;
    }
  }
}

/** Whether hexagonal binning is available on the query instance: what the
 * engine in place loaded, whichever server bundle started it. */
export function h3Available(): boolean {
  return queryEngineExtensions()?.includes("h3") ?? false;
}

/**
 * The same answer, but only once there is an instance to have answered it.
 *
 * `h3Available` reads what the hardened instance **loaded as it started**, so
 * on a cold process it says "absent" for a start-up reason rather than a
 * capability one. Admission asks this instead: a verb that needs
 * H3 must refuse because the extension could not load, never because it asked
 * first.
 *
 * **Through the bounded boundary, not around it.** Building the instance is
 * where `LOAD h3` can fall through to a community `INSTALL` over the network,
 * and a stalled fetch there would hold admission open past the query timeout —
 * the caller waiting on a coded refusal that never arrives. The bounded
 * evaluation's contract covers first-instance creation for exactly this
 * reason, so readiness is established inside it. Found at the cross-model
 * review.
 */
export async function h3Ready(scope: DatasetScope): Promise<boolean> {
  const { boundedEvaluation } = await import("@/lib/query/bounded");
  return boundedEvaluation(async () => h3Available(), { scope, again: true });
}

/**
 * json powers the OSM tags column (un-promoted tags stay queryable).
 * Autoload is off on the hardened instance, so it loads explicitly
 * before lockdown; optional like h3 — without it only json-function
 * queries fail, with the engine's own message.
 */
async function loadJson(conn: DuckDBConnection, install = true): Promise<boolean> {
  try {
    await conn.run("LOAD json");
    return true;
  } catch {
    if (!install) return false;
    try {
      await conn.run("INSTALL json");
      await conn.run("LOAD json");
      return true;
    } catch {
      /* Json functions unavailable — degrade, don't break */
      return false;
    }
  }
}

function getInstance(): Promise<DuckDBInstance> {
  if (!nativeState.trusted) {
    const attempt = watchInstance(createTrustedInstance(baseConfig(), path.join(dataDir(), "engine-spill"), limits.trustedMemoryMb)).catch((error) => {
      if (nativeState.trusted === attempt) nativeState.trusted = null;
      throw error;
    });
    nativeState.trusted = attempt;
  }
  return nativeState.trusted;
}

/** Optional ingest capability, separate from the hardened instance's flag.
 * Requested only when the bounded CSV sample contains H3-shaped text. */
export async function trustedH3Ready(): Promise<boolean> {
  const release = holdConnection();
  try { return await loadTrustedH3(await getInstance()); } finally { release(); }
}

/**
 * The hardened instance. `install` false is the load-only start: the
 * extensions already installed load and nothing is installed, the
 * engine's own installing off before its first statement, so a missing
 * spatial extension fails the start with `SpatialNotInstalled` and a
 * missing optional one stays off until the next start. `loaded` is told
 * of each extension as it loads.
 */
async function createHardenedInstance(install: boolean, loaded: (extension: EngineExtension) => void): Promise<RemoteInstance> {
  const repository = testExtensionRepository();
  sayReaderWords();
  const instance = await RemoteInstance.create(":memory:", {
    ...baseConfig(),
    ...(repository ? { custom_extension_repository: repository, autoinstall_extension_repository: repository } : {}),
    ...(install ? {} : { autoinstall_known_extensions: "false" }),
  }, {
    // Beside the statements, a start and a new connection need one each.
    threads: STATEMENTS_AT_ONCE + 2,
    // No reader admits a row past the larger of the two answer ceilings.
    largestRow: rowWeight(limits.renderCapBytes),
  });
  try {
    const conn = await instance.connect();
    try {
      // Load extensions first — loading is impossible after the lockdown.
      await loadSpatial(conn, install);
      loaded("spatial");
      if (await loadH3(conn, install)) loaded("h3");
      if (await loadJson(conn, install)) loaded("json");
      await conn.checkCoordinates();
      // allowed_directories only applies once external access is disabled:
      // together they fence the filesystem to the artifact directory plus the
      // tile scratch directory — the one writable spot, where tile builds
      // export the effective query. Served archives live one level above the
      // scratch and stay out of reach of user SQL.
      ensureTileDirs();
      const fence = [path.join(dataDir(), "tables"), tileScratchDir()]
        .map((p) => `'${p.replace(/'/g, "''")}'`)
        .join(", ");
      await conn.run(`SET GLOBAL allowed_directories = [${fence}]`);
      // User SQL runs inside a memory budget: a query pushed over it fails
      // with a coded error and the instance survives. Spilling is disabled
      // explicitly — DuckDB gives even in-memory instances a default temp
      // directory under the working directory, and a spilling query turns the
      // budget into a slow disk grind instead of the clean coded failure the
      // plan ratified.
      await conn.run(
        `SET GLOBAL memory_limit = '${Math.round(limits.queryMemoryMb)}MB'`,
      );
      await conn.run("SET GLOBAL temp_directory = ''");
      await conn.run("SET GLOBAL enable_external_access = false");
      await conn.run("SET GLOBAL autoinstall_known_extensions = false");
      await conn.run("SET GLOBAL autoload_known_extensions = false");
      await conn.run("SET GLOBAL allow_extension_repositories = 'forbidden'");
      // SHOW describes a table, and never falls back to a setting.
      await conn.run("SET GLOBAL show_behavior = 'table'");
      await conn.run("SET GLOBAL lock_configuration = true");
    } finally {
      conn.disconnectSync();
    }
    return instance;
  } catch (error) {
    // Setup owns the instance even when acquiring its connection fails.
    // Disconnect above before closing; no partial lockdown may escape.
    instance.closeSync();
    throw error;
  }
}

/** Take the hardened engine out of place, if it still is in it. */
function discardQueryEngine(engine: QueryEngine): void {
  if (nativeState.query === engine) { nativeState.query = null; nativeState.queryGeneration += 1; }
  engine.discarded = true;
  endUnused(engine);
}
/** An engine out of place has no use beyond the connections it still has. */
function endUnused(engine: QueryEngine): void {
  if (engine.discarded && engine.users === 0) void engine.attempt.then((instance) => instance.closeSync(), () => {});
}

/** The hardened engine, started when there is none or the last one ended. One
 * already starting is joined whichever start it is; `install` says only how a
 * start made here loads its extensions. A failed start is discarded, so the
 * next caller starts afresh. */
function queryEngine(install: boolean): QueryEngine {
  if (nativeState.query?.started?.instance.ended) discardQueryEngine(nativeState.query);
  if (nativeState.query) return nativeState.query;
  const extensions: EngineExtension[] = [];
  const attempt = watchCreation(createHardenedInstance(install, extension => { extensions.push(extension); }));
  const engine: QueryEngine = { attempt, started: null, users: 0, discarded: false };
  nativeState.query = engine;
  attempt.then((instance) => {
    engine.started = { instance, extensions };
    if (nativeState.query === engine) nativeState.queryFailed = false;
    void instance.whenEnded.then((over) => {
      // Closed on purpose, nobody lost anything. No SQL goes into the log.
      if (over.reason !== "closed") console.error(`[query engine] its process ended (${over.reason}) with ${over.at.size} connection(s) at work. The next query starts it again.`);
      discardQueryEngine(engine);
    });
  }, (error: unknown) => {
    // Whoever waited for it is told only that the engine ended.
    if (isEngineEnded(error) && error.reason !== "closed") console.error(`[query engine] its process ended (${error.reason}) before it was ready. The next query starts it again.`);
    // A reset may have put a replacement in place while this attempt waited.
    if (nativeState.query === engine) { nativeState.query = null; nativeState.queryFailed = true; }
  });
  return engine;
}

/** The extensions the hardened instance in place loaded, in load order, or
 * null while there is none (or it is still starting). Starts nothing. */
export function queryEngineExtensions(): readonly EngineExtension[] | null {
  const started = nativeState.query?.started;
  return started && !started.instance.ended ? started.extensions : null;
}

/** Where the hardened instance stands, starting nothing: running; failed,
 * when its last start failed and none has succeeded since, whether or not
 * another start is under way, whoever began it; starting, for a first
 * start; or none in place (never started, discarded, or ended). */
export function queryEngineStanding(): "none" | "starting" | "running" | "failed" {
  if (queryEngineExtensions() !== null) return "running";
  if (nativeState.queryFailed) return "failed";
  return nativeState.query && !nativeState.query.started ? "starting" : "none";
}

/** The catalog each connection was created against: work still running for a
 * discarded catalog can be told apart from live work, and a late pass must
 * not bless the replacement catalog. */
let connectionGenerations = new WeakMap<DuckDBConnection, number>();

/** Tests re-point DEZFIL_DATA_DIR; the fence must be rebuilt. */
export function resetQueryInstance(): void {
  if (nativeState.query) discardQueryEngine(nativeState.query);
  else nativeState.queryGeneration += 1;
  nativeState.queryFailed = false;
}

/** The generation of the catalog this connection was created against.
 * Connections not from connectQueryInstance answer the current one. */
export function catalogGenerationOf(conn: DuckDBConnection): number {
  return connectionGenerations.get(conn) ?? nativeState.queryGeneration;
}

/** Whether the hardened instance exists yet: dropping a view from a
 * catalog that was never created must not create the instance to do it. */
export function hasQueryInstance(): boolean {
  return nativeState.query !== null;
}

/**
 * Run work on a fresh connection with spatial loaded, then release it.
 * Callers never share connections; per-request session state stays isolated.
 */
export async function withConnection<T>(
  fn: (conn: DuckDBConnection) => Promise<T>,
): Promise<T> {
  const release = holdConnection();
  const operation = currentTrustedOperation();
  try {
    operation?.assertCanCommit();
    const instance = await getInstance();
    operation?.assertCanCommit();
    const conn = await instance.connect();
    return await runTrustedConnection(conn, async guarded => { await loadSpatial(guarded); return fn(guarded); }, operation);
  } catch (error) { throw trustedEngineError(error, operation); }
  finally { release(); }
}

/**
 * A trusted-instance connection that belongs to no operation, for the short
 * work a refused operation still needs done, such as cancelling its source
 * statements on the server: that refusal does not refuse this work too. It
 * loads nothing, and its caller bounds it.
 */
export async function withSideConnection<T>(fn: (conn: DuckDBConnection) => Promise<T>): Promise<T> {
  const release = holdConnection();
  try {
    const conn = await (await getInstance()).connect();
    try { return await fn(conn); } finally { conn.disconnectSync(); }
  } finally { release(); }
}

/** Beyond a query's time limit, before an engine that says nothing is ended. */
const SILENCE_GRACE_MS = 2_000;

/**
 * Hand out a hardened-instance connection whose lifecycle the caller owns.
 * Product code reaches this through the bounded-evaluation boundary
 * (query/bounded) — the one door for user SQL, which defers the release
 * when an abandoned registration still holds the connection — and through
 * the query engine's Test, which asks one fixed question and starts a cold
 * engine with `install` false, loading only what is installed. Test
 * harnesses are the only other caller.
 */
export async function connectQueryInstance({ install = true }: { install?: boolean } = {}): Promise<RemoteConnection> {
  const release = holdConnection(), engine = queryEngine(install);
  // Read before the awaits: a reset landing mid-acquisition discards
  // exactly the catalog this connection will belong to, and the stamp
  // must say so. Until its last user goes, that engine lives on.
  const generation = nativeState.queryGeneration;
  engine.users += 1;
  const leave = () => { engine.users -= 1; endUnused(engine); release(); };
  let silent: ReturnType<typeof setTimeout> | undefined;
  try {
    const instance = await engine.attempt;
    // A connection waits for no statement. An engine that gives none in the
    // time a whole query has answers nobody any more.
    silent = setTimeout(() => instance.end("it did not answer"), limits.queryTimeoutMs + SILENCE_GRACE_MS); silent.unref();
    const conn = await instance.connect();
    connectionGenerations.set(conn, generation); placeStatements(conn); observeDisconnect(conn, leave); return conn;
  } catch (error) { leave(); throw error; } finally { clearTimeout(silent); }
}

export function engineStateForTests() { return { trusted: nativeState.trusted !== null, hardened: nativeState.query !== null, creating: nativeCreating.size, leases: leases.size, instances: [...nativeInstances].filter(ref => ref.deref()).length + (queryEngineExtensions() ? 1 : 0) }; }
export function connectionStampForTests(conn: DuckDBConnection): boolean { return connectionGenerations.has(conn); }

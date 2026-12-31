import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";
import { DuckDBConnection, DuckDBDataChunk, DuckDBMaterializedResult, DuckDBResult, type DuckDBType, type DuckDBVector, type Json } from "@duckdb/node-api";
import { readColumn, readType, type SentColumn } from "./read-columns";

/**
 * An engine in a process of its own (`process.mjs`), behind objects that
 * answer as the client library's own do. A crash of the engine, or an ending
 * of it, reaches the callers as an `EngineEnded` and leaves this process
 * alone.
 */

/** The engine's process ended while it was asked, or before. */
export class EngineEnded extends Error {
  /** `at` holds the connections that may have ended it: those with a call
   * under way, or the one it was ended for. */
  constructor(readonly reason: string, readonly at: ReadonlySet<number> = new Set()) {
    super(`The query engine's process has ended (${reason}).`);
    this.name = "EngineEnded";
  }
}
/** Told by its name: the server's bundles share the engine, each with a class
 * of its own. */
export const isEngineEnded = (error: unknown): error is EngineEnded => error instanceof Error && error.name === "EngineEnded";

interface SentRows { count: number; bytes: number; columns: SentColumn[] }
interface SentResult { names: string[]; types: Json[]; returnType: number; statementType: number; id: number; chunks: SentRows[] }
interface Answer { id: number; value?: unknown; error?: string }

/** What the engine's process gets of the environment: where it finds its
 * files. None of the keys. */
const ENVIRONMENT = /^(?:PATH|HOME|USERPROFILE|SYSTEMROOT|TZ|LANG|LC_\w+|TMPDIR|TMP|TEMP|SSL_CERT_(?:FILE|DIR)|CURL_CA_BUNDLE|LD_LIBRARY_PATH|DYLD_\w+|GDAL_HTTPS?_PROXY|OGR_GPKG_STREAM_BASE_IMPL)$/i;
/** The one proxy the engine asks for, to reach the extension repository. It
 * takes a host and a port there and no password, so none goes along. */
const proxy = (address: string) => address.replace(/^([a-z][a-z0-9+.-]*:\/\/)?.*@/i, "$1");
export const engineEnvironment = (threads: number, from: NodeJS.ProcessEnv = process.env) => ({
  ...Object.fromEntries(Object.entries(from).filter(([name]) => ENVIRONMENT.test(name))),
  ...(from.HTTP_PROXY ? { HTTP_PROXY: proxy(from.HTTP_PROXY) } : {}), UV_THREADPOOL_SIZE: String(threads),
} as unknown as NodeJS.ProcessEnv);

export interface EngineOptions {
  /** Engine calls that can run at once. */
  threads: number;
  /** A row heavier than this keeps its values in the engine, where whoever
   * asks names no ceiling of its own. */
  largestRow: number;
}
/** The most a statement's reader takes. What is over it stays in the engine:
 * the lengths beside it still tell how large it is, and reading it refuses. */
export interface Ceilings {
  /** The weight of one row, in bytes. */
  row: number;
  /** The length of one text, in bytes: in every column, or in each. */
  text: number | readonly number[];
}
/** `stream` for a reader with ceilings. An engine in this process has nothing
 * to send, and pays them no heed. */
export const streamWithin = (conn: DuckDBConnection, sql: string, ceilings: Ceilings): Promise<DuckDBResult> =>
  (conn.stream as RemoteConnection["stream"]).call(conn, sql, undefined, undefined, ceilings);

export class RemoteInstance {
  private readonly waiting = new Map<number, { conn?: number; resolve(value: never): void; reject(error: Error): void }>();
  private last = 0;
  private over: EngineEnded | null = null;
  private readonly told = Promise.withResolvers<EngineEnded>();
  private readonly left = Promise.withResolvers<void>();

  private constructor(private readonly child: ChildProcess) {
    child.on("message", (answer: Answer) => {
      const asked = this.waiting.get(answer.id);
      this.waiting.delete(answer.id);
      if (!this.waiting.size) this.idle();
      if (answer.error !== undefined) asked?.reject(new Error(answer.error));
      else asked?.resolve(answer.value as never);
    });
    child.on("exit", (code, signal) => { this.finish(signal ?? `exit code ${code}`); this.left.resolve(); });
    // One that never started leaves nothing to wait for.
    child.on("error", (error) => { this.finish(error.message); if (child.pid === undefined) this.left.resolve(); });
    // A process that ended closes its channel first: its exit says why. One
    // that lives on without it can answer nobody.
    child.on("disconnect", () => { child.kill("SIGKILL"); });
    this.idle();
  }

  static async create(dataPath: string, config: Record<string, string>, { threads, largestRow }: EngineOptions): Promise<RemoteInstance> {
    const instance = new RemoteInstance(fork(/* turbopackIgnore: true */ path.join(process.cwd(), "src", "lib", "engine", "process.mjs"), [], {
      execArgv: ["--title=dezfil-query-engine"], env: engineEnvironment(threads), serialization: "advanced", stdio: ["ignore", "inherit", "inherit", "ipc"],
    }));
    try { await instance.ask("open", { path: dataPath, config, largest: largestRow }); return instance; }
    catch (error) { instance.closeSync(); throw error; }
  }

  /** Why the process ended, once it has. */
  get ended(): EngineEnded | null { return this.over; }
  /** Resolves when the process has ended, whatever ended it. */
  get whenEnded(): Promise<EngineEnded> { return this.told.promise; }
  /** Resolves when the process is gone from the machine: it is told to end
   * first, and may hold and write its files until then. */
  get whenGone(): Promise<void> { return this.left.promise; }
  /** For a test that ends the process from outside. */
  get pid(): number | undefined { return this.child.pid; }

  async connect(): Promise<RemoteConnection> { return new RemoteConnection(this, await this.ask<number>("connect")); }
  closeSync(): void { this.end("closed"); }
  /** End the process now, and with it everything it was asked: for one
   * connection's sake, where it is named. */
  end(reason: string, conn?: number): void { this.finish(reason, conn === undefined ? undefined : new Set([conn])); }

  ask<T>(name: string, given: Record<string, unknown> & { conn?: number } = {}): Promise<T> {
    if (this.over) return Promise.reject(this.over);
    return new Promise<T>((resolve, reject) => {
      const id = ++this.last;
      this.waiting.set(id, { conn: given.conn, resolve, reject });
      if (this.waiting.size === 1) { this.child.ref(); this.child.channel?.ref(); }
      this.child.send({ id, name, ...given }, (error) => { if (error) this.finish(error.message); });
    });
  }
  tell(name: string, given: Record<string, unknown>): void {
    if (!this.over && this.child.connected) this.child.send({ name, ...given }, () => {});
  }

  /** An engine that nobody waits for does not keep this process alive. */
  private idle(): void { this.child.unref(); this.child.channel?.unref(); }
  private finish(reason: string, at?: ReadonlySet<number>): void {
    if (this.over) return;
    const asked = [...this.waiting.values()];
    this.over = new EngineEnded(reason, at ?? new Set(asked.flatMap((one) => one.conn ?? [])));
    this.waiting.clear(); this.idle();
    // Nobody is answered from here on, so it must not work on either.
    this.child.kill("SIGKILL");
    for (const one of asked) one.reject(this.over);
    this.told.resolve(this.over);
  }
}

class RemoteChunk extends DuckDBDataChunk {
  private readonly read: DuckDBVector[] = [];
  constructor(private readonly sent: SentRows, private readonly types: readonly DuckDBType[]) { super(null as never); }
  override get columnCount(): number { return this.types.length; }
  override get rowCount(): number { return this.sent.count; }
  override set rowCount(_: number) { throw new Error("A result is read only."); }
  override getColumnVector(index: number): DuckDBVector { return this.read[index] ??= readColumn(this.sent.columns[index], this.types[index]); }
}

/** The parts of a result that the library asks the engine for. */
export class RemoteResult extends DuckDBResult {
  private readonly types: DuckDBType[];
  constructor(private readonly instance: RemoteInstance, private readonly conn: number, private readonly sent: SentResult) { super(null as never); this.types = sent.types.map(readType); }
  override get returnType() { return this.sent.returnType; }
  override get statementType() { return this.sent.statementType; }
  override get columnCount(): number { return this.types.length; }
  override get rowsChanged(): number { throw new Error("Not sent by the engine's process."); }
  override columnName(index: number): string { return this.sent.names[index]; }
  override columnTypeId(index: number) { return this.types[index].typeId; }
  override columnLogicalType(index: number) { return this.types[index].toLogicalType(); }
  override columnType(index: number): DuckDBType { return this.types[index]; }
  override async fetchChunk(): Promise<DuckDBDataChunk | null> {
    const rows = this.sent.chunks.shift() ?? (this.sent.id ? await this.instance.ask<SentRows | null>("fetch", { conn: this.conn, result: this.sent.id }) : null);
    if (rows) return new RemoteChunk(rows, this.types);
    this.sent.id = 0;
    return null;
  }
  /** Leave the rows not read yet, so that the connection is free again. */
  override closeSync(): void {
    if (this.sent.id) this.instance.tell("leave", { result: this.sent.id });
    this.sent.id = 0; this.sent.chunks = [];
  }
}

/** What a statement would return, asked without running it. */
class RemotePrepared {
  constructor(private readonly columns: { name: string; type: DuckDBType }[]) {}
  get columnCount(): number { return this.columns.length; }
  columnName(index: number): string { return this.columns[index].name; }
  columnType(index: number): DuckDBType { return this.columns[index].type; }
  columnTypeId(index: number) { return this.columns[index].type.typeId; }
  destroySync(): void {}
}

/** A connection of the engine's process. The library's own reads build on
 * `run` and `stream`; what else it offers has no counterpart there. */
export class RemoteConnection extends DuckDBConnection {
  private open = true;
  constructor(readonly engine: RemoteInstance, private readonly id: number) {
    super(null as never, null as never);
    Object.defineProperty(this, "connection", { get() { throw new Error("The engine's process does not offer this."); } });
  }
  private get asked() { return { conn: this.id }; }
  private async query(name: "run" | "stream", sql: string, values: unknown, types: unknown, ceilings?: Ceilings): Promise<RemoteResult> {
    if (types) throw new Error("The engine's process does not take the types of values.");
    return new RemoteResult(this.engine, this.id, await this.engine.ask(name, { ...this.asked, sql, values, ceilings }));
  }
  override async run(...[sql, values, types]: Parameters<DuckDBConnection["run"]>): Promise<DuckDBMaterializedResult> {
    return await this.query("run", sql, values, types) as unknown as DuckDBMaterializedResult;
  }
  override async stream(...[sql, values, types, ceilings]: [...Parameters<DuckDBConnection["stream"]>, ceilings?: Ceilings]): Promise<DuckDBResult> {
    return this.query("stream", sql, values, types, ceilings);
  }
  override async prepare(sql: string): ReturnType<DuckDBConnection["prepare"]> {
    const columns = await this.engine.ask<{ name: string; type: Json }[]>("prepare", { ...this.asked, sql });
    return new RemotePrepared(columns.map(({ name, type }) => ({ name, type: readType(type) }))) as unknown as Awaited<ReturnType<DuckDBConnection["prepare"]>>;
  }
  /** The part this connection had in its engine's ending: "alone" when no
   * other can have ended it, "among" when it is one of several, "beside" when
   * it is none of them. Null while the engine lives. */
  get fault(): "alone" | "among" | "beside" | null {
    const over = this.engine.ended;
    return over && (!over.at.has(this.id) ? "beside" : over.at.size === 1 ? "alone" : "among");
  }
  /** End the engine's process for this connection's sake. */
  endEngine(reason: string): void { this.engine.end(reason, this.id); }
  /** Install the check of coordinate definitions that lives beside the engine. */
  checkCoordinates(): Promise<void> { return this.engine.ask("checkCoordinates", this.asked); }
  override interrupt(): void { this.engine.tell("interrupt", this.asked); }
  override disconnectSync(): void { if (this.open) { this.open = false; this.engine.tell("disconnect", this.asked); } }
}

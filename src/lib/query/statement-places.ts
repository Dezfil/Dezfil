import type { DuckDBConnection } from "@duckdb/node-api";
import { workerPoolSize } from "@/lib/postgis/source-slots";

/**
 * People's SQL runs on the runtime's worker pool, which file system work,
 * password hashing and every other engine call share. A statement holds one
 * worker until it ends, and some do not look at the interrupt for a long
 * time after their limit. So only a few statements run at once, one that
 * went on past its limit gives its place to the next while it still holds
 * its worker, and all of them together leave workers for the rest of the
 * server.
 */

/** Statements that run at once: as many as the runtime's own pool holds. */
const AT_ONCE = 4;

/** How many workers people's statements may hold, those past their limit
 * included: half of a pool of eight or more, and all but one of a smaller. */
export function statementWorkers(poolSize: number = workerPoolSize()): number {
  return Math.max(1, poolSize >= 8 ? Math.floor(poolSize / 2) : poolSize - 1);
}

interface Statement { conn: DuckDBConnection; overdue: boolean }
interface Waiting { conn: DuckDBConnection; start(): void; leave(): void }

export interface StatementPlaces {
  /** Runs one engine call in a place of its own, in the order asked. */
  run<T>(conn: DuckDBConnection, call: () => Promise<T>): Promise<T>;
  /** Takes the connection's calls out of the line: they never start. */
  leave(conn: DuckDBConnection): void;
  /** The connection's running calls are past their limit and did not stop. */
  overdue(conn: DuckDBConnection): void;
  /** Whether statements past their limit hold every worker there is for
   * people's SQL, so that none can be answered until one of them ends. */
  exhausted(): boolean;
  state(): { running: number; overdue: number; waiting: number };
}

export function createStatementPlaces(workers: number): StatementPlaces {
  const held = new Set<Statement>();
  let waiting: Waiting[] = [];
  const late = () => [...held].filter((statement) => statement.overdue).length;
  const next = () => {
    while (waiting.length && held.size < workers && held.size - late() < AT_ONCE) waiting.shift()!.start();
  };
  return {
    run<T>(conn: DuckDBConnection, call: () => Promise<T>) {
      return new Promise<T>((resolve, reject) => {
        waiting.push({
          conn,
          start() {
            const statement: Statement = { conn, overdue: false };
            held.add(statement);
            // A call that throws at once has ended like one that rejects.
            void new Promise<T>((done) => done(call()))
              .finally(() => { held.delete(statement); next(); }).then(resolve, reject);
          },
          leave: () => reject(new Error("INTERRUPT Error: Interrupted!")),
        });
        next();
      });
    },
    leave(conn) {
      const leaving = waiting.filter((one) => one.conn === conn);
      waiting = waiting.filter((one) => one.conn !== conn);
      for (const one of leaving) one.leave();
    },
    overdue(conn) {
      for (const statement of held) if (statement.conn === conn) statement.overdue = true;
      next();
    },
    exhausted: () => late() >= workers,
    state: () => ({ running: held.size - late(), overdue: late(), waiting: waiting.length }),
  };
}

// One pool per process, so one bound per process, whichever server bundle
// loaded this module.
const placesKey = Symbol.for("dezfil.query-statement-places");
const placesHost = process as typeof process & { [placesKey]?: StatementPlaces };
export function statementPlaces(): StatementPlaces {
  return placesHost[placesKey] ??= createStatementPlaces(statementWorkers());
}

/** Every engine call of this connection takes a place first. The connection
 * stays the object it was: what is known about it is kept by its identity. */
export function placeStatements(conn: DuckDBConnection, places: StatementPlaces = statementPlaces()): void {
  const { run, stream, prepare, interrupt } = conn;
  conn.run = (...args) => places.run(conn, () => run.apply(conn, args));
  conn.prepare = (...args) => places.run(conn, () => prepare.apply(conn, args));
  conn.stream = async (...args) => {
    const result = await places.run(conn, () => stream.apply(conn, args)), fetch = result.fetchChunk;
    result.fetchChunk = () => places.run(conn, () => fetch.call(result));
    return result;
  };
  conn.interrupt = () => { places.leave(conn); interrupt.call(conn); };
}

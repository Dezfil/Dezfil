import type { DuckDBConnection } from "@duckdb/node-api";

/**
 * The line in front of the engine that runs people's SQL. A few statements
 * run at once and the others wait here, not in the engine's process. So this
 * side knows which statement is running and which only waits, and holds none
 * but a running one to account when it does not stop.
 */

/** Statements that run at once. */
export const STATEMENTS_AT_ONCE = 4;

interface Waiting { conn: DuckDBConnection; start(): void; leave(): void }

export interface StatementPlaces {
  /** Runs one engine call in a place of its own, in the order asked. */
  run<T>(conn: DuckDBConnection, call: () => Promise<T>): Promise<T>;
  /** Takes the connection's calls out of the line: they never start. */
  leave(conn: DuckDBConnection): void;
  /** How long the connection's oldest running call has run, or null. */
  running(conn: DuckDBConnection): number | null;
  state(): { running: number; waiting: number };
}

export function createStatementPlaces(atOnce = STATEMENTS_AT_ONCE): StatementPlaces {
  const held = new Set<{ conn: DuckDBConnection; since: number }>();
  let waiting: Waiting[] = [];
  const next = () => { while (waiting.length && held.size < atOnce) waiting.shift()!.start(); };
  return {
    run<T>(conn: DuckDBConnection, call: () => Promise<T>) {
      return new Promise<T>((resolve, reject) => {
        waiting.push({
          conn,
          start() {
            const statement = { conn, since: performance.now() };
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
    running(conn) {
      const own = [...held].filter((statement) => statement.conn === conn).map((statement) => statement.since);
      return own.length ? performance.now() - Math.min(...own) : null;
    },
    state: () => ({ running: held.size, waiting: waiting.length }),
  };
}

// One engine for the whole server, so one line, whichever server bundle
// loaded this module.
const placesKey = Symbol.for("dezfil.query-statement-places");
const placesHost = process as typeof process & { [placesKey]?: StatementPlaces };
export function statementPlaces(): StatementPlaces {
  return placesHost[placesKey] ??= createStatementPlaces();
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

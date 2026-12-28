import { writeFileSync } from "node:fs";
import ddb from "@duckdb/node-bindings";
import { DuckDBInstance } from "@duckdb/node-api";
import { registerCrsValidator } from "../query/crs-validator.mjs";
import { takeColumn, weigh } from "./columns.mjs";

/**
 * The engine that runs people's SQL, in a process of its own. The server
 * starts it, sends it one request per engine call and reads the answers (see
 * remote.ts). It decides nothing: the server sets it up and locks it.
 */

/** What one message carries at most, where it holds more than one row. */
const SLICE_BYTES = 8 * 1024 * 1024;

// Without the server there is nobody to answer. A plain exit would wait for
// the statements still running.
process.on("disconnect", () => process.kill(process.pid, "SIGKILL"));
// When a Linux machine runs out of memory, this process goes before the server.
try { writeFileSync("/proc/self/oom_score_adj", "500"); } catch { /* No such file elsewhere. */ }

let instance, largestRow = Infinity, last = 0;
const connections = new Map(), results = new Map();

/** The next rows of a result: a whole chunk, or a slice of a heavy one. */
async function rows(held) {
  if (!held.chunk) {
    const chunk = await held.result.fetchChunk();
    if (!chunk || !chunk.rowCount) return null;
    held.chunk = chunk; held.from = 0; held.count = chunk.rowCount;
  }
  const vectors = held.types.map((_, i) => ddb.data_chunk_get_vector(held.chunk.chunk, i));
  const weight = (count) => vectors.reduce((sum, vector, i) => sum + weigh(vector, held.types[i], held.from, count), 0);
  let count = held.count - held.from, bytes = weight(count);
  while (count > 1 && bytes > SLICE_BYTES) { count = Math.ceil(count / 2); bytes = weight(count); }
  const { row = largestRow, text = Infinity } = held.ceilings ?? {};
  const columns = vectors.map((vector, i) => takeColumn(vector, held.types[i], held.from, count, bytes > row, typeof text === "number" ? text : text[i]));
  held.from += count;
  const taken = held.chunk;
  if (held.from >= held.count) held.chunk = null;
  return { count, bytes, columns, taken };
}

function describe(result) {
  const names = result.columnNames();
  return { names, types: result.columnTypesJson(), returnType: result.returnType, statementType: result.statementType };
}

const requests = {
  async open({ path, config, largest }) { instance = await DuckDBInstance.create(path, config); largestRow = largest; },
  async connect() { const id = ++last; connections.set(id, await instance.connect()); return id; },
  /** A finished result, with as many of its rows as one message takes. */
  async run({ conn, sql, values }) {
    const result = await connections.get(conn).run(sql, values), held = { result, types: result.columnTypes(), conn };
    const chunks = [];
    let bytes = 0, part;
    while (bytes < SLICE_BYTES && (part = await rows(held))) { chunks.push(part); bytes += part.bytes; }
    const id = part === null ? 0 : ++last;
    if (id) results.set(id, held);
    return { ...describe(result), id, chunks };
  },
  async stream({ conn, sql, values, ceilings }) {
    const result = await connections.get(conn).stream(sql, values), id = ++last;
    results.set(id, { result, types: result.columnTypes(), conn, ceilings });
    return { ...describe(result), id, chunks: [] };
  },
  async fetch({ result }) {
    const held = results.get(result), part = held ? await rows(held) : null;
    if (!part) results.delete(result);
    return part;
  },
  async prepare({ conn, sql }) {
    const prepared = await connections.get(conn).prepare(sql);
    try {
      return Array.from({ length: prepared.columnCount }, (_, i) => ({ name: prepared.columnName(i), type: prepared.columnType(i).toJson() }));
    } finally { prepared.destroySync(); }
  },
  checkCoordinates({ conn }) { registerCrsValidator(connections.get(conn)); },
};
/** Requests that nobody waits for. */
const notices = {
  interrupt({ conn }) { connections.get(conn)?.interrupt(); },
  /** Whoever stops reading early says so. Until then the engine starts nothing
   * else on the connection. */
  leave({ result }) { results.get(result)?.result.closeSync(); results.delete(result); },
  disconnect({ conn }) {
    for (const [id, held] of results) if (held.conn === conn) notices.leave({ result: id });
    connections.get(conn)?.disconnectSync(); connections.delete(conn);
  },
};

process.on("message", async ({ id, name, ...given }) => {
  if (!id) {
    // Nobody waits for an answer, and one failure is no reason to end the
    // engine under everybody else's statements.
    try { notices[name](given); } catch (error) { console.error("The query engine could not follow a notice:", name, error instanceof Error ? error.message : error); }
    return;
  }
  try {
    const value = await requests[name](given);
    // The columns still stand in the engine's memory: the message copies them
    // here, before the chunk that holds them can go.
    process.send({ id, value: value?.taken ? { ...value, taken: undefined } : value?.chunks ? { ...value, chunks: value.chunks.map((part) => ({ ...part, taken: undefined })) } : value });
  } catch (error) {
    process.send({ id, error: error instanceof Error ? error.message : String(error) });
  }
});

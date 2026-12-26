/* Test-only preload for the standalone/container process probes. It observes
 * actual marked DuckDB statements, never answers product requests. No SQL or
 * exception detail is recorded. The driver owns and removes the event file. */
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { observeEngine } from './engine-observer.mjs';
const file = process.env.DEZFIL_MCP_PROBE_LOG;
if (!file) throw new Error('The MCP probe requires an observation file.');
const instance = randomUUID();
let sequence = 0;
const record = event => appendFileSync(file, JSON.stringify({ ...event, instance, pid: process.pid, at: Date.now() }) + '\n');
record({ phase: 'boot' });
observeEngine({
  asked({ name, sql }) {
    const tag = name === 'run' && sql.match(/mcpprobe_(standalone|member|departure|notification|timeout)/)?.[1];
    if (!tag || !/^\s*(SELECT|COPY)\b/i.test(sql)) return;
    const id = ++sequence;
    record({ phase: 'start', tag, id });
    return () => record({ phase: 'settle', tag, id });
  },
});

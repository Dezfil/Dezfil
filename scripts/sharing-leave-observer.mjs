// Test-only preload for a scratch standalone. Pause after the real engine has
// read a marked statement, before the application can return or commit it.
import { mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { observeEngine } from './engine-observer.mjs';
if (!process.env.DEZFIL_DATA_DIR) throw new Error('The Leave observer needs a scratch DEZFIL_DATA_DIR.');
const directory = path.join(process.env.DEZFIL_DATA_DIR, '.leave-probe');
await mkdir(directory, { recursive: true });
const seen = new Set(), streams = new Map();
async function hold(tag, method) {
  await writeFile(path.join(directory, `${tag}.ready`), JSON.stringify({ method, executions: 1, pid: process.pid }));
  const deadline = Date.now() + 30_000;
  for (;;) {
    try { await access(path.join(directory, `${tag}.release`)); break; } catch { /* The client has not released it yet. */ }
    // The server goes on without a release: the client's own wait then fails.
    if (Date.now() >= deadline) { console.error('Leave probe hold was not released.'); break; }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
export const stop = observeEngine({
  asked({ name, sql, result }) {
    // A streamed result is read once its first rows are there.
    if (name === 'fetch') {
      const tag = streams.get(result);
      return tag && (async answer => { if (answer?.value?.count && streams.delete(result)) await hold(tag, 'stream'); });
    }
    const tag = typeof sql === 'string' && sql.match(/leaveprobe_(read|output)_[0-9a-f]{12}/)?.[0];
    const eligible = tag && !seen.has(tag) && (tag.includes('_output_')
      ? name === 'run' && /^COPY \(/.test(sql)
      : (name === 'run' && /^SELECT \*/.test(sql)) || (name === 'stream' && /^WITH __dezfil_budget_values/.test(sql)));
    if (!eligible) return;
    seen.add(tag);
    return async answer => {
      if (name === 'stream') { if (answer?.value?.id) streams.set(answer.value.id, tag); } else if (answer && !answer.error) await hold(tag, name);
    };
  },
});

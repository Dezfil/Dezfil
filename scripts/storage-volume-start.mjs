// Starts the application anew on a volume with no free block, beside the full-volume probe and on the same volume,
// with a data folder and a port of its own, and lists what each start wrote. See storage-volume-probe.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { journeyAccount, provisionJourney } from './journey-auth.mjs';
import { journeyApi, ownConnection } from './journey-http.mjs';
import { captureBasis } from './revision-fixtures.mjs';
import { MB, RESERVE, boundedVolume, fillVolume, freeBytes, partialFiles, until } from './storage-volume-support.mjs';
globalThis.fetch = ownConnection();
const port = Number(new URL(process.argv[2]).port) + 1, base = `http://127.0.0.1:${port}`;
const folder = path.join(process.env.DEZFIL_DATA_DIR, 'start'), control = process.env.DEZFIL_PROOF_CONTROL_DIR;
const reserve = path.join(folder, '.storage-reserve'), store = path.join(folder, 'metadata.sqlite'), SLICE = 8 * MB;
const Database = createRequire(path.join(process.cwd(), 'package.json'))('better-sqlite3');
/** All that a start writes while it has no work to settle. A start that writes more has to do so where it can draw on
 * the reserve (startWithReserve in src/instrumentation.ts), and is named here. */
const WRITES = ['.storage-reserve', 'metadata.sqlite-shm', 'metadata.sqlite-wal'];
const report = []; let server, log = '', hog, published;
function files() {
  const seen = new Map();
  for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name), name = path.relative(folder, file);
    if (file !== hog) seen.set(name, name === '.storage-reserve' ? fs.statSync(file).size : createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  }
  return seen;
}
/** What the data folder takes on the volume. The free space would not say it: the first server is up on the same volume,
 * and writes to its own store as soon as a start has made room. */
const taken = () => [folder, ...fs.readdirSync(folder, { recursive: true }).map(name => path.join(folder, name))]
  .reduce((bytes, file) => bytes + fs.lstatSync(file).blocks * 512, 0);
async function start() {
  log = '';
  server = spawn(process.execPath, [`--import=${path.join(process.cwd(), 'scripts/ingress-preload.mjs')}`, 'server.js'],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: String(port), HOSTNAME: '127.0.0.1', DEZFIL_DATA_DIR: folder } });
  server.ended = new Promise(resolve => server.once('exit', resolve));
  for (const stream of [server.stdout, server.stderr]) stream.on('data', bytes => { log += bytes; });
  return until(async () => { if (server.exitCode !== null) return { status: 'ended', text: String(server.exitCode) }; try { const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) }); return { status: r.status, text: await r.text() }; } catch { return null; } }, Boolean, 'The start gave no answer', 30_000);
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  server.kill('SIGTERM');
  if (!await Promise.race([server.ended.then(() => true), pause(10_000).then(() => false)])) { server.kill('SIGKILL'); await server.ended; }
}
const signIn = () => fetch(`${base}/api/auth/sign-in`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ email: journeyAccount.email, password: journeyAccount.password }) });
const inStore = work => { const db = new Database(store); try { return work(db); } finally { db.close(); } };
/** A program that ends by closing the store leaves no shared memory and no log behind; the application leaves both. */
const closeStore = () => { inStore(db => db.pragma('wal_checkpoint(TRUNCATE)')); assert.ok(!fs.existsSync(`${store}-shm`), 'The store must be closed'); };
const underWay = () => inStore(db => {
  assert.equal(db.prepare("UPDATE operation_jobs SET state='running'").run().changes, 1);
  assert.ok(db.prepare("UPDATE map_pictures SET work_key='probe', work_expires_at=1").run().changes);
});
async function round(name, { prepare = () => {}, held = RESERVE, leftovers, writes = WRITES, works = true }) {
  if (hog) fs.rmSync(hog, { force: true });
  hog = undefined;
  assert.equal((await start()).status, 200, `A start with room: ${log}`);
  assert.equal(fs.statSync(reserve).size, RESERVE, 'A start with room makes the reserve whole');
  await stop(); prepare(); fs.truncateSync(reserve, held);
  hog = path.join(folder, leftovers ?? '../.storage-start-hog'); fs.mkdirSync(path.dirname(hog), { recursive: true });
  fillVolume(path.dirname(hog), path.basename(hog));
  const before = files(), answer = await start(), after = files();
  const written = [...new Set([...before.keys(), ...after.keys()])].filter(file => before.get(file) !== after.get(file)).sort();
  if (!works) {
    assert.ok(answer.status === 500 || answer.status === 'ended', JSON.stringify(answer)); assert.match(log, /the reserve is used up\. If Dezfil does not start, free space/);
    await stop(); report.push({ start: name, status: 'refused, as it must', written }); return;
  }
  assert.deepEqual(answer, { status: 200, text: '{"status":"ready"}' }, log);
  assert.deepEqual(written.filter(file => !writes.includes(file)), [], 'A start wrote what no list names');
  if (leftovers) assert.ok(!fs.existsSync(hog), 'The leftovers must be gone');
  else assert.match(log, /\[storage\] The disk is full\. The start took space from the reserve/);
  const signed = await signIn(); assert.equal(signed.status, 200, await signed.text());
  const api = journeyApi(base, { cookie: signed.headers.getSetCookie()[0].split(';')[0] });
  const tables = await api('GET', '/api/tables'); assert.equal(tables.status, 200);
  const gone = await api('DELETE', `/api/tables/${tables.json[0].name}`); assert.ok(gone.status < 300, JSON.stringify(gone));
  await stop(); report.push({ start: name, status: 'confirmed', written, freeAfter: freeBytes(folder), reserveLeft: fs.statSync(reserve).size });
}
/** Start after start on one full volume, and nobody signs in, so that nothing but the starts can make room. The first
 * takes a slice of the reserve. From the second on each finds what the one before it found, so any number comes up. */
async function again(name, times) {
  if (hog) fs.rmSync(hog, { force: true });
  assert.equal((await start()).status, 200, `A start with room: ${log}`); await stop();
  hog = path.join(folder, '../.storage-start-hog'); fillVolume(path.dirname(hog), path.basename(hog));
  const left = [];
  for (let turn = 1; turn <= times; turn++) {
    const answer = await start(); assert.deepEqual(answer, { status: 200, text: '{"status":"ready"}' }, `Start ${turn}: ${log}`);
    const map = await fetch(`${base}/api/published/${published}`), said = await map.text();
    assert.equal(map.status, 200, `The published map after start ${turn}: ${said}`); assert.match(said, /"name":"One"/);
    await stop();
    // The shared memory holds who reads the store, and is made anew in the same place.
    left.push({ taken: taken(), files: Object.fromEntries([...files()].filter(([file]) => !file.endsWith('-shm'))) });
    if (turn > 2) assert.deepEqual(left.at(-1), left[1], `Start ${turn} left something behind that start 2 did not`);
  }
  report.push({ start: name, status: 'confirmed', times, taken: left.map(turn => turn.taken), reserveLeft: left.map(({ files }) => files['.storage-reserve']) });
}
try {
  boundedVolume(process.env.DEZFIL_DATA_DIR); fs.mkdirSync(folder);
  assert.equal((await start()).status, 200, log);
  const owner = await provisionJourney(base), api = journeyApi(base, { cookie: owner.cookie });
  const good = answer => { assert.ok(answer.status < 300, JSON.stringify(answer)); return answer.json; };
  for (let i = 0; i < 8; i++) {
    const form = new FormData(); form.append('file', new Blob([`id,lon,lat\n${i},13.4,52.5\n`]), `start_${i}.csv`);
    good(await api('POST', '/api/tables', { form }));
  }
  const map = `/api/maps/${good(await api('POST', '/api/maps', { body: { name: 'One' } })).id}`;
  published = good(await api('POST', `${map}/publish`, { basis: captureBasis(good(await api('GET', map))) })).token;
  const { run } = good(await api('POST', '/api/operations/run', { body: { operation: 'sql_step', parameters: { sql: 'SELECT 1 AS x', name: 'one' } } }));
  await until(() => api('GET', `/api/operations/runs/${run.id}`), answer => answer.json?.run?.state === 'succeeded', 'The run did not end');
  await stop();
  await again('start after start, and nobody signs in', 5);
  await round('after a stop', {});
  await round('the store closed', { prepare: closeStore });
  await round('a run and a picture were under way', { prepare: underWay });
  await round('a reserve that was cut in the making', { prepare: closeStore, held: 3 * MB + 17 });
  await round('a reserve used up, an import cut off', { prepare: closeStore, held: 0, leftovers: 'tmp/upload/part.csv' });
  await round('a reserve used up, a spill left over', { prepare: closeStore, held: 0, leftovers: 'engine-spill/duckdb_temp_storage-0.tmp' });
  // The control: without a reserve and with nothing to clear away, the same start must fail.
  await round('a reserve used up, nothing left over', { prepare: closeStore, held: 0, works: false });
  assert.deepEqual(partialFiles(folder), []);
  const result = { label: 'confirmed', slice: SLICE, report };
  fs.writeFileSync(path.join(control, 'start.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
} catch (error) {
  console.error(JSON.stringify({ label: 'failed', message: error.message, report })); process.exitCode = 1;
} finally {
  await stop(); fs.writeFileSync(path.join(control, 'start.log'), log);
  if (hog) fs.rmSync(hog, { force: true });
  fs.rmSync(folder, { recursive: true, force: true });
}

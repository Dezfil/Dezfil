// Owns every server and store of the public-access pause journey: one store
// open, paused, paused again on a loopback bind behind a proxy that ends TLS,
// and open again; a copy of it taken during the pause; an empty store paused
// from its first start; and one that signs in through a service. Counts the
// start line in each server's own log.
//
//   DEZFIL_DATA_DIR=<empty scratch folder> node scripts/public-pause-driver.mjs --container IMAGE [--port 3411]
//   DEZFIL_DATA_DIR=<empty scratch folder> node scripts/public-pause-driver.mjs --standalone BUILD_DIR
//   DEZFIL_DATA_DIR=<empty scratch folder> node scripts/public-pause-driver.mjs --build
//
// --build makes the production build of this checkout and runs it. With
// --journeys the API and MCP journeys run against the paused empty store too;
// under --container the MCP one runs from --client-image. Uses the port and
// the one after it. The logs and the result stay in the scratch folder.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { access, cp, mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { AUDIENCE, OWNER, PUBLIC_KEY } from '../test-support/door-stand-in.mjs';
import { ENGINE_REPO_PATHS } from './check-image-inventory.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const image = option('--container'), build = args.includes('--build'), journeys = args.includes('--journeys');
const standalone = build ? path.join(root, '.next/standalone') : option('--standalone') && path.resolve(option('--standalone'));
const clientImage = option('--client-image', 'dezfil-mcp-probe:ci'), port = Number(option('--port', '3411'));
const directory = process.env.DEZFIL_DATA_DIR, base = `http://127.0.0.1:${port}`;
const VARIABLE = 'DEZFIL_PAUSE_PUBLIC_ACCESS', LINE = 'Public access is paused by DEZFIL_PAUSE_PUBLIC_ACCESS';
const COMMON = { PORT: String(port), DEZFIL_EGRESS_ALLOWLIST: '127.0.0.1', DEZFIL_RENDER_CAP_FEATURES: '2000' };
const SERVICE = { DEZFIL_EXTERNAL_SIGN_IN_KEYS: PUBLIC_KEY, DEZFIL_EXTERNAL_SIGN_IN_AUDIENCE: AUDIENCE, DEZFIL_EXTERNAL_SIGN_IN_URL: `http://127.0.0.1:${port + 1}/sign-in`,
  DEZFIL_EXTERNAL_SIGN_IN_OWNER_ID: OWNER.id, DEZFIL_EXTERNAL_SIGN_IN_OWNER_EMAIL: OWNER.email };
const LOOPBACK = { HOSTNAME: '127.0.0.1', DEZFIL_TRUSTED_PROXIES: '127.0.0.1' };
const started = Date.now(), report = [], suffix = `${process.pid}-${started}`;

/** Runs a program to its end; its output is kept in the scratch folder, whole. */
async function run(name, command, commandArgs, options = {}) {
  const ended = spawnSync(command, commandArgs, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 900_000, ...options });
  await writeFile(path.join(directory, `${name}.log`), `${ended.stdout ?? ''}${ended.stderr ?? ''}`);
  assert.equal(ended.status, 0, `${name} failed: ${(ended.stderr || ended.stdout || String(ended.error)).trim().slice(-2000)}`);
  return ended.stdout;
}
const docker = (...dockerArgs) => execFileSync('docker', dockerArgs, { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] });

/** What the image's last stage copies beside the server the build makes. */
async function assemble() {
  const from = (...parts) => path.join(root, ...parts), to = (...parts) => path.join(standalone, ...parts);
  for (const name of ['public', 'templates', 'scripts/ingress-preload.mjs', 'scripts/preload-options.mjs', 'src/lib/auth/ingress.mjs', 'src/lib/auth/reception.mjs',
    'src/lib/assistant/model-catalogue.json', ...ENGINE_REPO_PATHS, '.next/static', 'node_modules/@duckdb', 'node_modules/better-sqlite3', 'node_modules/sharp', 'node_modules/@img', 'node_modules/detect-libc', 'node_modules/semver']) {
    await cp(from(name), to(name), { recursive: true });
  }
}

const volumes = new Set(), containers = new Set();
const host = image ? {
  state: () => '/data/pause-journey.json',
  start(name, store, env) {
    const volume = `dezfil-pause-${store}-${suffix}`, container = `dezfil-pause-${name}-${suffix}`;
    if (!volumes.has(volume)) { docker('volume', 'create', volume); volumes.add(volume); }
    containers.add(container);
    docker('run', '-d', '--name', container, '--network=none', ...Object.entries({ ...COMMON, ...env }).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
      '-v', `${root}/scripts:/probes:ro`, '-v', `${root}/test-support:/test-support:ro`, '-v', `${volume}:/data`, image);
    return {
      alive: () => docker('inspect', '--format', '{{.State.Running}}', container).trim() === 'true',
      probe: (script, ...rest) => ['docker', ['exec', container, 'node', `/probes/${script}`, ...rest]],
      client: (script, ...rest) => ['docker', ['run', '--rm', `--network=container:${container}`, '-v', `${root}/scripts:/probe/scripts:ro`, clientImage, 'node', `/probe/scripts/${script}`, ...rest]],
      healthy() { try { docker('exec', container, 'node', '-e', `fetch('${base}/api/health',{signal:AbortSignal.timeout(2000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))`); return true; } catch { return false; } },
      async stop() { docker('stop', container); const ended = spawnSync('docker', ['logs', container], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }); docker('rm', container); containers.delete(container); return ended.stdout + ended.stderr; },
    };
  },
  copy(from, to) {
    const volume = store => `dezfil-pause-${store}-${suffix}`;
    docker('volume', 'create', volume(to)); volumes.add(volume(to));
    docker('run', '--rm', '--user', 'root', '--network=none', '--entrypoint', 'sh', '-v', `${volume(from)}:/from:ro`, '-v', `${volume(to)}:/to`, image, '-c', 'cp -a /from/. /to/ && chown -R node:node /to');
  },
} : {
  state: store => path.join(directory, store, 'pause-journey.json'),
  // Bound to 127.0.0.1, where the framework sends a page's rewrite back to the
  // server as a request of its own. The image listens on every address, where
  // the rewrite stays inside, but in the loopback phase, which binds it here too.
  async start(name, store, env) {
    const data = path.join(directory, store); await mkdir(data, { recursive: true });
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('DEZFIL_') || key === 'DEZFIL_CHROMIUM_PATH' || key === 'DEZFIL_TIPPECANOE'));
    let log = '';
    const child = spawn(process.execPath, ['--import=./scripts/ingress-preload.mjs', 'server.js'], { cwd: standalone, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...inherited, NODE_ENV: 'production', HOSTNAME: '127.0.0.1', DEZFIL_DATA_DIR: data, ...COMMON, ...env } });
    const ended = new Promise(resolve => { child.once('exit', resolve); child.once('error', error => { log += error.message; resolve(); }); });
    child.stdout.on('data', bytes => { log += bytes; }); child.stderr.on('data', bytes => { log += bytes; });
    const probe = (script, ...rest) => [process.execPath, [path.join(root, 'scripts', script), ...rest]];
    return {
      alive: () => child.exitCode === null && child.signalCode === null, probe, client: probe,
      healthy: () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) }).then(response => response.ok, () => false),
      async stop() {
        child.kill('SIGTERM');
        if (!await Promise.race([ended.then(() => true), delay(15_000).then(() => false)])) { child.kill('SIGKILL'); await ended; }
        return log;
      },
    };
  },
  copy: (from, to) => cp(path.join(directory, from), path.join(directory, to), { recursive: true, preserveTimestamps: true }),
};

let current;
/** One server from start to stop, its phase between, and its log read. */
async function serve(name, store, pause, phase, { env = {}, also } = {}) {
  current = await host.start(name, store, { ...(pause === undefined ? {} : { [VARIABLE]: pause }), ...env });
  try {
    for (let attempt = 0; !await current.healthy(); attempt += 1) {
      assert.ok(current.alive(), `${name}: the server ended before it was ready`);
      assert.ok(attempt < 240, `${name}: the server was not ready in time`);
      await delay(250);
    }
    const [command, commandArgs] = current.probe('public-pause-journey.mjs', phase, base, host.state(store));
    const result = JSON.parse((await run(`${name}-journey`, command, commandArgs)).trim().split('\n').at(-1));
    assert.equal(result.label, 'confirmed');
    if (also) await also(current);
    report.push({ name, ...result });
  } finally {
    const log = await current.stop(); current = undefined;
    await writeFile(path.join(directory, `${name}-server.log`), log);
    report.push({ name, startLines: log.split(LINE).length - 1 });
  }
  assert.equal(report.at(-1).startLines, pause === undefined ? 0 : 1, `${name}: how often the server's log says that the pause is on`);
}

try {
  assert.equal([image, build, option('--standalone')].filter(Boolean).length, 1, 'Choose one of --container IMAGE, --standalone BUILD_DIR and --build');
  assert.ok(Number.isInteger(port) && port >= 3300 && port < 65535, 'Use an owned port from 3300 to 65534');
  assert.ok(directory && path.isAbsolute(directory), 'DEZFIL_DATA_DIR must be an absolute empty scratch directory');
  await mkdir(directory, { recursive: true }); assert.deepEqual(await readdir(directory), [], 'The scratch directory must be empty');
  if (build) { await run('build', process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'build'], { cwd: root, timeout: 1_800_000 }); await assemble(); }
  if (standalone) await access(path.join(standalone, 'server.js'));
  await serve('open', 'first', undefined, 'open');
  await serve('paused', 'first', '1', 'paused');
  await serve('loopback', 'first', '1', 'loopback', { env: LOOPBACK });
  await host.copy('first', 'copy');
  await serve('lifted', 'first', undefined, 'lifted');
  await serve('copied', 'copy', undefined, 'lifted');
  await serve('empty', 'empty', 'yes', 'empty', { also: journeys && (async server => {
    for (const [name, [command, commandArgs]] of [['api', server.probe('journey.mjs', base, '--paused')], ['mcp', server.client('mcp-journey.mjs', base, '--paused')]]) {
      const from = Date.now(); await run(`${name}-journey-paused`, command, commandArgs); report.push({ name: `${name} journey, paused`, seconds: (Date.now() - from) / 1000 });
    }
  }) });
  await serve('arrival', 'service', '1', 'arrival', { env: SERVICE });
  const result = { label: 'confirmed', mode: image ? 'container' : 'standalone', checks: report.reduce((sum, row) => sum + (row.checks ?? 0), 0), elapsedSeconds: (Date.now() - started) / 1000, report };
  await writeFile(path.join(directory, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(JSON.stringify({ label: 'failed', message: error.message, report }, null, 2)); process.exitCode = 1;
} finally {
  if (current) await current.stop();
  for (const container of containers) { try { docker('rm', '-f', container); } catch { process.exitCode = 1; } }
  for (const volume of volumes) { try { docker('volume', 'rm', volume); } catch { process.exitCode = 1; } }
}

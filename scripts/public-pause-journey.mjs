// The pause of public access, asked over a real connection of a running
// instance: what a visitor's request gets, what signed-in work goes on, and
// what a start without the pause gives back. One phase per server start; the
// state file carries what one phase leaves for the next. Every credential is
// synthetic. public-pause-driver.mjs owns the servers and the stores.
//
//   node scripts/public-pause-journey.mjs open|paused|loopback|lifted|empty|arrival <origin> <state.json>
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { journeyAccount, provisionJourney } from './journey-auth.mjs';
import { journeyApi } from './journey-http.mjs';
import { countColored, decodePng } from './png-probe.mjs';
import { MIN_POINT_PIXELS, RENDER_POINT_STYLE } from './render-point-fixture.mjs';
import { captureBasis } from './revision-fixtures.mjs';

const NEVER = 'never-issued-publication';
const REFUSAL = { error: { code: 'public_access_paused', message: 'Public access to this instance is paused.' } };
const NAMES = { instance: 'Harbour survey', live: 'Quay depths', withdrawn: 'Old moorings', added: 'New pontoons' };
const FRAMES = [
  { 'publishing.embedding': 'any' },
  { 'publishing.embedding': 'listed', 'publishing.embedSites': ['https://maps.example.test'] },
  { 'publishing.embedding': 'off' },
];
let checks = 0;
const check = (assertion, ...args) => { assert[assertion](...args); checks += 1; };

/** One exchange as it is on the wire: no header added, no redirect followed. */
function ask(base, method, pathname, { headers = {}, body } = {}) {
  const url = new URL(pathname, base);
  return new Promise((resolve, reject) => {
    const sent = httpRequest({ host: url.hostname, port: url.port, path: url.pathname + url.search, method, agent: false,
      headers: { ...headers, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks), text: Buffer.concat(chunks).toString('utf8') }));
      response.on('error', reject);
    });
    sent.setTimeout(30_000, () => sent.destroy(new Error(`${method} ${pathname} got no answer in 30 s`)));
    sent.on('error', reject);
    sent.end(body);
  });
}
const ok = (response, status) => { assert.equal(response.status, status, JSON.stringify(response.json)); return response.json; };

/** The published operations, each by the methods it takes. */
const operations = (token, layer = 'layer') => [
  ['GET', `/api/published/${token}`], ['HEAD', `/api/published/${token}`],
  ['POST', `/api/published/${token}/extent/${layer}`], ['POST', `/api/published/${token}/render/${layer}`], ['POST', `/api/published/${token}/widget-values`],
  ['GET', `/api/published/${token}/widget-values`], ['HEAD', `/api/published/${token}/widget-values`],
  ['GET', `/api/published/${token}/tiles/${layer}/0/0/0`], ['HEAD', `/api/published/${token}/tiles/${layer}/0/0/0`],
  ['GET', `/api/published/${token}/basemaps/satellite`], ['HEAD', `/api/published/${token}/basemaps/satellite`],
  ['GET', `/api/published/${token}/basemaps/satellite/tiles/0/0/0`], ['HEAD', `/api/published/${token}/basemaps/satellite/tiles/0/0/0`],
];
const pages = token => ['/v', `/v/${token}`, `/v/${token}?embed=1`, `/v/${token}/deeper`, `/v/${token}/deeper/still`, '/v/paused'];

/** The framework's own spellings of an address, by the build that answers: the
 * router reads the address behind each, a route the front skips the spelling. */
const dataSpellings = (build, pathname) => ['', '/index'].map(prefix => `/_next/data/${build}${prefix}${pathname}.json`);
async function buildOf(base) {
  const build = /\\"b\\":\\"([^"\\]+)\\"/.exec((await ask(base, 'GET', '/accept')).text)?.[1];
  assert.ok(build, 'the sign-in link screen names its build');
  return build;
}
/** That the build read there is the one that answers, asked while nothing is
 * paused: a signed-in operation gives under each spelling what it gives at its
 * plain address, and under another build's something else. With a wrong build
 * no spelling would reach the operation, and its paused answer would say nothing. */
async function provesBuild(base, credential, pathname) {
  const build = await buildOf(base);
  const status = async address => (await ask(base, 'POST', address, { headers: { ...credential, 'content-type': 'application/json' }, body: '{}' })).status;
  const plain = await status(pathname);
  check('equal', plain, 200, pathname);
  for (const spelled of dataSpellings(build, pathname)) check('equal', await status(spelled), plain, `${spelled} answers as ${pathname} does`);
  for (const spelled of dataSpellings(`${build}-other`, pathname)) check('notEqual', await status(spelled), plain, `${spelled} is another build's`);
}

/** What the framework reads in a request and might answer by itself in the
 * page's place: its own navigations and prefetches, a posted form or
 * action, a stored copy, a part of the page. */
const FRAMEWORK = [
  { method: 'GET', headers: { rsc: '1' } },
  { method: 'GET', headers: { rsc: '1', 'next-router-prefetch': '1' } },
  { method: 'GET', headers: { rsc: '1', 'next-router-prefetch': '1', 'next-router-segment-prefetch': '/_tree' } },
  { method: 'GET', headers: { rsc: '1', 'next-router-prefetch': '1', 'next-router-segment-prefetch': '/_full' } },
  { method: 'GET', headers: { rsc: '1', 'next-router-state-tree': encodeURIComponent(JSON.stringify(['', { children: ['v', { children: [['token', 'x', 'd', null], { children: ['__PAGE__', {}] }] }] }])), 'next-url': '/v' } },
  { method: 'GET', headers: { 'x-nextjs-data': '1', purpose: 'prefetch' } },
  { method: 'GET', headers: { 'x-middleware-prefetch': '1' }, words: false },
  { method: 'GET', headers: { 'x-middleware-subrequest': Array(5).fill('src/proxy').join(':') } },
  { method: 'GET', headers: { 'if-none-match': '*', 'if-modified-since': new Date(Date.now() + 86_400_000).toUTCString() } },
  { method: 'GET', headers: { range: 'bytes=0-10' } },
  { method: 'POST', headers: { 'next-action': '40'.padEnd(42, 'a'), 'content-type': 'text/plain;charset=UTF-8' }, body: '[]' },
  { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=form' }, body: '--form\r\ncontent-disposition: form-data; name="$ACTION_ID_40aaaa"\r\n\r\n\r\n--form--\r\n' },
  { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' },
  { method: 'PUT', headers: {}, body: 'a' }, { method: 'PATCH', headers: {}, body: 'a' }, { method: 'DELETE', headers: {} }, { method: 'OPTIONS', headers: {} }, { method: 'HEAD', headers: {} },
];

const visible = html => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '\n');
function unkept({ headers }, label, absent = ['etag', 'last-modified', 'set-cookie', 'retry-after', 'location']) {
  check('match', headers['cache-control'] ?? '', /\bno-store\b/, `${label}: kept by nobody`);
  for (const name of absent) check('equal', headers[name], undefined, `${label}: carries no ${name}`);
}
function pausedOperation(answer, method, label) {
  check('equal', answer.status, 503, label); unkept(answer, label);
  if (method === 'HEAD') check('equal', answer.bytes.length, 0, label);
  else check('deepEqual', JSON.parse(answer.text), REFUSAL, label);
}
function pausedPage(answer, label, { policy, words = true } = {}) {
  check('equal', answer.status, 503, label); unkept(answer, label);
  if (policy !== undefined) check('equal', answer.headers['content-security-policy'] ?? null, policy, `${label}: which sites may frame it`);
  for (const name of Object.values(NAMES)) check('ok', !answer.text.includes(name), `${label}: names nothing of the store`);
  if (!words) return;
  const text = visible(answer.text);
  check('ok', text.includes('Map unavailable') && text.includes('Try again later.'), `${label}: says that the map is unavailable`);
  check('ok', !text.includes('Map not found'), `${label}: is not the not-found page`);
}

/** Every published address, for every link and every caller, answered as paused. */
async function everythingPaused(base, tokens, callers, layer) {
  const build = await buildOf(base);
  for (const token of tokens) for (const headers of callers) {
    const who = `${Object.keys(headers).join(' and ') || 'nobody'}, ${tokens.indexOf(token)}`;
    for (const [method, pathname] of operations(token, layer)) {
      for (const body of method === 'POST' ? ['{}', '{'] : [undefined]) {
        pausedOperation(await ask(base, method, pathname, { headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body }), method, `${method} ${pathname} as ${who}`);
      }
    }
    pausedOperation(await ask(base, 'GET', `/api/published/${token}/tiles/${layer ?? 'layer'}/0/0/0`, { headers: { ...headers, 'if-none-match': '*' } }), 'GET', `a tile already held, as ${who}`);
    for (const pathname of pages(token)) pausedPage(await ask(base, 'GET', pathname, { headers }), `${pathname} as ${who}`);
    // Under the framework's own spellings, the ones the front skips among them.
    for (const [method, pathname] of operations(token, layer)) for (const spelled of dataSpellings(build, pathname)) {
      pausedOperation(await ask(base, method, spelled, { headers: { ...headers, 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined }), method, `${method} ${spelled} as ${who}`);
    }
    for (const spelled of dataSpellings(build, `/v/${token}`)) pausedPage(await ask(base, 'GET', spelled, { headers }), `${spelled} as ${who}`, { words: false });
  }
  for (const [, pathname] of operations(tokens[0], layer)) for (const method of ['OPTIONS', 'PATCH']) pausedOperation(await ask(base, method, pathname), method, `${method} ${pathname}`);
  for (const pathname of pages(tokens[0])) for (const { method, headers, body, words = method === 'GET' && !headers.rsc } of FRAMEWORK) {
    // The framework's own navigations get its data form of the page, or none: what counts there is the status and that nothing leaks.
    const label = `${method} ${pathname} with ${Object.keys(headers).join(' ') || 'nothing'}`;
    let answer = await ask(base, method, pathname, { headers, body });
    if (headers.rsc && answer.status === 307) {
      // A navigation without the checksum the browser's router adds is told, before any page is drawn, to ask again with it.
      check('match', answer.headers.location ?? '', /^\/v[^?]*\?(?:.*&)?_rsc/, label); check('equal', answer.bytes.length, 0, label);
      unkept(answer, `${label}, told to ask again`, ['etag', 'last-modified', 'set-cookie', 'retry-after']);
      answer = await ask(base, method, answer.headers.location, { headers });
    }
    pausedPage(answer, label, { words });
    // The page is read; whatever else is asked of its address gets the status alone.
    if (method !== 'GET') check('equal', answer.bytes.length, 0, `${label}: has no body`);
  }
}

const isPaused = answer => answer.status === 503 && answer.text.includes(REFUSAL.error.code);
async function health(base, paused) {
  const answer = await ask(base, 'GET', '/api/health');
  check('equal', answer.status, 200);
  check('equal', answer.text, paused ? '{"status":"ready","publicAccessPaused":true}' : '{"status":"ready"}');
}
/** The same state in the two reads a signed-in admin has of it. */
async function reads(api, paused) {
  check('equal', ok(await api('GET', '/api/config'), 200).publicAccessPaused, paused);
  const row = ok(await api('GET', '/api/instance/settings'), 200).settings.pausePublicAccess;
  check('deepEqual', { value: row.value, source: row.source }, { value: paused, source: paused ? 'environment' : 'default' });
}
/** Which sites may frame a page, as its answer says it, under each embedding rule. */
async function eachFrame(api, read) {
  const policies = [];
  for (const rule of FRAMES) { ok(await api('PATCH', '/api/instance/settings', { body: rule }), 200); policies.push(await read()); }
  ok(await api('PATCH', '/api/instance/settings', { body: { 'publishing.embedding': null, 'publishing.embedSites': null } }), 200);
  return policies;
}
async function mapOf(api, name, table) {
  const map = ok(await api('POST', '/api/maps', { body: { name } }), 201);
  const layer = ok(await api('POST', `/api/maps/${map.id}/layers`, { basis: captureBasis(map), body: { name: 'Points', sql: `SELECT * FROM "${table}"`, style: RENDER_POINT_STYLE } }), 201);
  return { id: map.id, layer: layer.id };
}
const basis = async (api, id) => captureBasis(ok(await api('GET', `/api/maps/${id}`), 200));
const publish = async (api, id) => ok(await api('POST', `/api/maps/${id}/publish`, { basis: await basis(api, id) }), 201).token;
const sessionOf = response => response.headers.getSetCookie()[0].split(';')[0];
async function signIn(base, account) {
  const response = await fetch(`${base}/api/auth/sign-in`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ email: account.email, password: account.password }) });
  check('equal', response.status, 200, 'a password signs in');
  await response.body?.cancel();
  return sessionOf(response);
}

/** The map's own picture, which the instance draws by itself after an edit.
 * It keeps none whose basemap did not load, and an image without a network
 * reaches no real one: a plain grey ground answers here, on loopback. */
async function drawsPicture(api, id) {
  const ground = createServer((_, response) => {
    response.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    response.end(JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#e6e6e6' } }] }));
  });
  await new Promise(resolve => ground.listen(0, '127.0.0.1', resolve));
  try {
    ok(await api('PATCH', `/api/maps/${id}`, { basis: await basis(api, id), body: { customBasemap: { url: `http://127.0.0.1:${ground.address().port}/style.json`, name: 'Plain ground' } } }), 200);
    const until = Date.now() + 120_000;
    for (;;) {
      const picture = await api('GET', `/api/maps/${id}/thumbnail`, { raw: true }), bytes = Buffer.from(await picture.arrayBuffer());
      if (picture.status === 200) { check('ok', countColored(decodePng(bytes)) >= MIN_POINT_PIXELS, "the map's picture shows the data"); return; }
      const listed = ok(await api('GET', '/api/maps'), 200).find(map => map.id === id);
      assert.ok(Date.now() < until, `no picture of the map in two minutes: ${picture.status}, ${listed?.pictureState}`);
      await delay(1000);
    }
  } finally { ground.closeAllConnections(); await new Promise(resolve => ground.close(resolve)); }
}

const PHASES = {
  /** An instance as anyone runs it: two published maps, no pause. */
  async open(base) {
    await health(base, false);
    const { token } = await provisionJourney(base), api = journeyApi(base, { token });
    ok(await api('PATCH', '/api/instance/settings', { body: { instanceName: NAMES.instance, signInMessage: 'Ask at the harbour office.' } }), 200);
    await reads(api, false);
    const form = new FormData();
    form.append('file', new Blob(['name,lon,lat\nnorth,13.410,52.520\neast,13.402,52.523\nwest,13.330,52.510\nsouth,13.360,52.480\n']), 'pause_points.csv');
    const table = ok(await api('POST', '/api/tables', { form }), 201).name;
    const live = await mapOf(api, NAMES.live, table), withdrawn = await mapOf(api, NAMES.withdrawn, table);
    live.token = await publish(api, live.id); withdrawn.token = await publish(api, withdrawn.id);
    await drawsPicture(api, live.id);
    for (const [method, pathname] of operations(live.token, live.layer)) {
      const answer = await ask(base, method, pathname, method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {});
      check('ok', !isPaused(answer) && answer.status !== 503, `${method} ${pathname} is not paused`);
    }
    await provesBuild(base, { authorization: `Bearer ${token}` }, `/api/published/${live.token}/extent/${live.layer}`);
    const projection = await ask(base, 'GET', `/api/published/${live.token}`), page = await ask(base, 'GET', `/v/${live.token}`);
    check('equal', projection.status, 200); check('equal', page.status, 200);
    check('equal', (await ask(base, 'GET', `/v/${NEVER}`)).status, 404); check('equal', (await ask(base, 'GET', '/v/paused')).status, 404);
    const frames = await eachFrame(api, async () => (await ask(base, 'GET', `/v/${live.token}`)).headers['content-security-policy'] ?? null);
    check('equal', new Set(frames).size, FRAMES.length, 'the three embedding rules differ');
    const entry = (await ask(base, 'GET', '/api/auth/entry')).text;
    check('ok', entry.includes(NAMES.instance));
    return { token, table, live, withdrawn, frames, entry, projection: JSON.parse(projection.text) };
  },

  /** The same store, paused: nothing public, everything else as before. */
  async paused(base, state) {
    const api = journeyApi(base, { token: state.token });
    await health(base, true); await reads(api, true);
    // The way in: the screens and what they read, a password, a sign-in link.
    check('equal', (await ask(base, 'GET', '/api/auth/entry')).text, state.entry, 'the sign-in screen reads what it did');
    for (const pathname of ['/sign-in', '/accept']) check('equal', (await ask(base, 'GET', pathname)).status, 200, pathname);
    const cookie = await signIn(base, journeyAccount);
    const invitation = ok(await api('POST', '/api/users', { body: { name: 'Kai', email: 'kai@example.test' } }), 201);
    const secret = new URLSearchParams(new URL(invitation.signInUrl).hash.slice(1)).get('secret');
    const redeemed = await fetch(`${base}/api/auth/redeem`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ secret, password: journeyAccount.password }) });
    check('equal', redeemed.status, 200, 'a sign-in link is redeemed'); await redeemed.body?.cancel();

    // Signed-in work: publish, unpublish, a picture and an image, all drawn.
    const added = await mapOf(api, NAMES.added, state.table);
    added.token = await publish(api, added.id);
    ok(await api('DELETE', `/api/maps/${state.withdrawn.id}/publish`, { basis: await basis(api, state.withdrawn.id) }), 200);
    const image = await api('POST', `/api/maps/${added.id}/export/image`, { raw: true, body: { definition: {
      viewport: { lng: 13.37, lat: 52.5, zoom: 10, pitch: 0, bearing: 0 }, size: { width: 640, height: 360 },
      legend: { visible: false, corner: 'bottom-left', size: 'm' }, widgets: [], title: null, appearance: 'light', overlayScale: 2 } } });
    check('equal', image.status, 200, 'an image is exported');
    check('ok', countColored(decodePng(Buffer.from(await image.arrayBuffer()))) >= MIN_POINT_PIXELS, 'the exported image shows the data');
    await drawsPicture(api, added.id);

    // Everything public: a live link, one just published, one just taken down and one never issued,
    // for nobody, a session, a token, a wrong token and the picture work's own header.
    await everythingPaused(base, [state.live.token, added.token, state.withdrawn.token, NEVER],
      [{}, { cookie, origin: base }, { authorization: `Bearer ${state.token}` }, { authorization: 'Bearer wrong' }, { 'x-dezfil-picture-work': 'wrong' }], state.live.layer);
    // With a valid session, a method the published page does not take, at a live link and at one taken down.
    for (const [link, { token }] of [['a live link', state.live], ['a link taken down', state.withdrawn]]) {
      const answer = await ask(base, 'POST', `/v/${token}`, { headers: { cookie, origin: base } });
      pausedPage(answer, `POST with a session at ${link}`, { words: false }); check('equal', answer.bytes.length, 0, `POST with a session at ${link}: has no body`);
    }
    const frames = await eachFrame(api, async () => {
      const policy = (await ask(base, 'GET', `/v/${state.live.token}`)).headers['content-security-policy'] ?? null;
      for (const token of [state.live.token, NEVER]) for (const pathname of pages(token)) pausedPage(await ask(base, 'GET', pathname), pathname, { policy });
      return policy;
    });
    check('deepEqual', frames, state.frames, 'framed as the published page is');
    return { ...state, added };
  },

  /** The same store, paused, by a server bound to 127.0.0.1 behind a proxy that
   * ends TLS. The framework takes the page's rewrite there for another origin
   * and asks this very server for it, which speaks no TLS itself. */
  async loopback(base, state) {
    await health(base, true);
    const proxied = { 'x-forwarded-for': '203.0.113.7', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'maps.example.test' };
    await everythingPaused(base, [state.live.token, state.added.token, state.withdrawn.token, NEVER], [{}, proxied], state.live.layer);
    return state;
  },

  /** The store without the pause again, or a copy of it taken during the pause. */
  async lifted(base, state) {
    const api = journeyApi(base, { token: state.token });
    await health(base, false); await reads(api, false);
    const projection = await ask(base, 'GET', `/api/published/${state.live.token}`);
    check('equal', projection.status, 200); check('deepEqual', JSON.parse(projection.text), state.projection, 'the link opens as it did');
    for (const { token } of [state.live, state.added]) for (const suffix of ['', '?embed=1']) {
      check('equal', (await ask(base, 'GET', `/v/${token}${suffix}`)).status, 200, 'a published map opens');
    }
    check('equal', (await ask(base, 'GET', `/api/published/${state.added.token}`)).status, 200, 'published during the pause');
    check('equal', (await ask(base, 'GET', `/api/published/${state.withdrawn.token}`)).status, 404, 'unpublished during the pause');
    check('equal', (await ask(base, 'GET', `/v/${state.withdrawn.token}`)).status, 404);
    await signIn(base, journeyAccount);
    return state;
  },

  /** An empty store, paused from its first start: the first account is made. */
  async empty(base) {
    await health(base, true);
    check('equal', JSON.parse((await ask(base, 'GET', '/api/auth/entry')).text).setupRequired, true);
    check('equal', (await ask(base, 'GET', '/setup')).status, 200);
    await everythingPaused(base, [NEVER], [{}]);
    const first = await provisionJourney(base);
    check('equal', first.setupRequired, true, 'the first account is created');
    await signIn(base, journeyAccount);
    await everythingPaused(base, [NEVER], [{}, { cookie: first.cookie, origin: base }]);
    return {};
  },

  /** An instance that signs people in through a service, paused. */
  async arrival(base) {
    const { OWNER, startDoor } = await import('../test-support/door-stand-in.mjs');
    await health(base, true);
    const door = await startDoor({ instanceUrl: base, port: Number(new URL(base).port) + 1 });
    try {
      check('equal', (await ask(base, 'GET', '/arrive')).status, 200);
      const start = await fetch(`${base}/api/auth/external/start`, { method: 'POST', redirect: 'manual', headers: { origin: base } });
      check('equal', start.status, 303, 'the instance sends the browser to its service');
      const service = new URL(start.headers.get('location')), back = new URL('/return', service);
      back.search = new URLSearchParams({ start: service.searchParams.get('start'), id: OWNER.id, email: OWNER.email, name: OWNER.name, door_generation: '0' }).toString();
      const returned = new URL((await fetch(back, { redirect: 'manual' })).headers.get('location'));
      check('equal', returned.origin + returned.pathname, `${base}/arrive`);
      const arrived = await fetch(`${base}/api/auth/external/arrive`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json', cookie: sessionOf(start) },
        body: JSON.stringify({ ticket: new URLSearchParams(returned.hash.slice(1)).get('ticket') }) });
      check('equal', arrived.status, 200, await arrived.clone().text());
      const cookie = arrived.headers.getSetCookie().map(value => value.split(';')[0]).find(value => !/_start=/.test(value));
      check('equal', ok(await journeyApi(base, { cookie })('GET', '/api/account'), 200).account.email, OWNER.email);
      await everythingPaused(base, [NEVER], [{}, { cookie, origin: base }]);
    } finally { door.closeAllConnections(); await new Promise(resolve => door.close(resolve)); }
    return {};
  },
};

const [phase, origin, stateFile] = process.argv.slice(2);
assert.ok(Object.hasOwn(PHASES, phase ?? '') && origin && stateFile, `usage: ${Object.keys(PHASES).join('|')} origin state.json`);
const url = new URL(origin);
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && Number(url.port) >= 3300, 'use an isolated loopback port, never 3000');
const state = ['paused', 'loopback', 'lifted'].includes(phase) ? JSON.parse(await readFile(stateFile, 'utf8')) : undefined;
await writeFile(stateFile, JSON.stringify(await PHASES[phase](url.origin, state)), { mode: 0o600 });
console.log(JSON.stringify({ label: 'confirmed', phase, checks }));

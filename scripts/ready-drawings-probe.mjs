// Every layer of every template on this server, and of a copy of each, as the
// app's own pages ask for it: does the running server answer with the drawing
// it holds, labelled as it is packed, and does that say what the JSON says?
// Run only against an isolated scratch store of a built server, after
// `npm run templates:draw`, or of the container image.
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { brotliDecompressSync } from 'node:zlib';
import { provisionJourney } from './journey-auth.mjs';
import { journeyApi } from './journey-http.mjs';

const DRAWING = 'application/vnd.dezfil.drawing.v1';

/** The answer as it is on the wire, which fetch would unpack unasked. */
const wire = (url, headers) => new Promise((resolve, reject) => {
  const asked = performance.now();
  get(url, { headers }, (response) => {
    const parts = [];
    response.on('data', (part) => parts.push(part)).on('error', reject)
      .on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(parts), ms: performance.now() - asked }));
  }).on('error', reject);
});

export async function readyDrawingsProbe(base) {
  const { cookie, token } = await provisionJourney(base), api = journeyApi(base, { token });
  const { json: { templates } } = await api('GET', '/api/templates');
  let layers = 0, packed = 0, plain = 0, slowest = 0;
  for (const { id, version, present } of templates) {
    if (!present) continue;
    const copied = await api('POST', `/api/templates/${id}/copy`, { body: { name: `Drawings of ${id}`, distinctName: true } });
    assert.equal(copied.status, 201, `${id} is copied`);
    for (const map of [`template.${id}.${version}.map`, copied.json.members.maps[0].id]) {
      for (const layer of (await api('GET', `/api/maps/${map}`)).json.layers) {
        const url = `${base}/api/layers/${layer.id}/render`, name = `${id}, ${layer.name}`;
        const page = await wire(url, { cookie, accept: `${DRAWING}, application/json`, 'accept-encoding': 'gzip, deflate, br' });
        assert.deepEqual([page.status, page.headers['content-type'], page.headers['content-encoding']], [200, DRAWING, 'br'], `${name}: the server answers with its drawing`);
        const drawn = brotliDecompressSync(page.body), { answer, features } = JSON.parse(drawn.subarray(4, 4 + drawn.readUInt32LE(0)));
        const { geojson, layerId, ...said } = (await api('GET', `/api/layers/${layer.id}/render`)).json;
        assert.deepEqual([answer, features, layerId], [said, geojson.features.length, layer.id], `${name}: the drawing says what the JSON says`);
        const again = await wire(url, { cookie, accept: DRAWING, 'if-none-match': page.headers.etag });
        assert.equal(again.status, 304, `${name}: a browser that has the drawing keeps it`);
        layers++; packed += page.body.length; plain += JSON.stringify(geojson).length; slowest = Math.max(slowest, page.ms);
      }
    }
  }
  assert.ok(layers > 0, 'there is a template on this server');
  console.log(JSON.stringify({ label: 'confirmed', templates: templates.filter(({ present }) => present).length, layers,
    kilobytes: Math.round(packed / 1024), asJson: Math.round(plain / 1024), slowestMs: Math.round(slowest) }));
}
if (process.argv[1]?.endsWith('/ready-drawings-probe.mjs')) await readyDrawingsProbe(process.argv[2]);

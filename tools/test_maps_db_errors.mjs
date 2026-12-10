#!/usr/bin/env node
// Item 9 hardening: a missing column or ANY unknown database
// error must never 500 the map routes. Fake Supabase (stubbed
// fetch) drives: unknown PostgREST error, network throw, non-JSON
// 502, missing-column insert fallback, and /healthz/deep ok/error.
// No live server or real map touched.
process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'test-key';
delete process.env.MAPS_ADMIN_TOKEN;
import assert from 'node:assert/strict';

const row = { code: 'ABC234', title: 'T', author: 'A', json: {},
  route_tiles: 0, plays: 3, mode: 'adventure',
  created_at: '2026-12-09T00:00:00Z' };
let mode = 'ok'; // ok | unknown | network | badjson | missingcol
let insertBodies = [];
let pingFetches = 0;

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('select=code&limit=1')) pingFetches++;
  if (mode === 'network') throw new TypeError('fetch failed');
  if (mode === 'unknown') {
    return new Response(JSON.stringify({
      code: 'XX000', message: 'internal error: something unheard of',
    }), { status: 500, headers: { 'content-type': 'application/json' } });
  }
  if (mode === 'badjson') {
    return new Response('<html>bad gateway</html>', { status: 502 });
  }
  if (mode === 'missingcol' && opts.method === 'POST'
      && u.endsWith('/rest/v1/maps')) {
    const body = JSON.parse(opts.body);
    insertBodies.push(body);
    if ('mode' in body || 'delete_token_hash' in body) {
      return new Response(JSON.stringify({
        code: 'PGRST204',
        message: "Could not find the 'mode' column in the schema cache",
      }), { status: 400, headers: { 'content-type': 'application/json' } });
    }
    return new Response(null, { status: 201 });
  }
  if (opts.method === 'POST' || opts.method === 'PATCH') {
    return new Response(null, { status: 201 });
  }
  return new Response(JSON.stringify([row]),
    { status: 200, headers: { 'content-type': 'application/json' } });
};

const routes = [];
const fakeApp = {
  use: () => {},
  post: (path, ...h) => routes.push(['POST', path, h.at(-1)]),
  get: (path, ...h) => routes.push(['GET', path, h.at(-1)]),
  delete: (path, ...h) => routes.push(['DELETE', path, h.at(-1)]),
};
const { registerMapsApi, _resetMapsHealthCache } =
  await import('../server/mapsApi.js');
registerMapsApi(fakeApp);

async function call(method, path, body) {
  const route = routes.find(([m, p]) => m === method
    && new RegExp('^' + p.replace(':code', '([^/]+)') + '$').test(path));
  assert.ok(route, `route ${method} ${path}`);
  const code = path.match(/\/api\/maps\/([^/]+)/)?.[1];
  let status = 200; let payload = null;
  const req = { method, params: { code }, query: {}, body,
    headers: {}, ip: `10.0.0.${Math.floor(Math.random() * 200) + 1}` };
  const res = { status(c) { status = c; return this; },
    json(o) { payload = o; return this; }, end() { return this; } };
  await route[2](req, res);
  assert.notEqual(status, 500, `${method} ${path} must never 500`);
  return { status, payload };
}

function blankMap(width = 40, height = 30) {
  const blank = () => new Array(width * height).fill(0);
  const walls = blank();
  for (let x = 0; x < width; x++) walls[(height - 2) * width + x] = 157;
  const layer = (id, name, data) => ({ data, height, id, name,
    opacity: 1, type: 'tilelayer', visible: true, width, x: 0, y: 0 });
  return { width, height, tilewidth: 32, tileheight: 32,
    orientation: 'orthogonal', infinite: false,
    layers: [layer(1, 'layer1', blank()), layer(2, 'layer2', blank()),
      { draworder: 'topdown', id: 3, name: 'objects', opacity: 1,
        type: 'objectgroup', visible: true, x: 0, y: 0,
        objects: [{ name: 'spawnPlayer', x: 64, y: (height - 4) * 32 },
          { name: 'spawnFinishLine', x: (width - 4) * 32,
            y: (height - 4) * 32 }] },
      layer(4, 'walls', walls), layer(5, 'walls2', blank())] };
}
const publishBody = () => ({ title: 'Hardening', author: 'Test',
  map: blankMap() });

// Every route, every failure shape: 503, never 500.
for (const m of ['unknown', 'network', 'badjson']) {
  mode = m; _resetMapsHealthCache();
  assert.equal((await call('GET', '/api/maps')).status, 503, `${m} list`);
  assert.equal((await call('GET', '/api/maps/ABC234')).status, 503, `${m} get`);
  assert.equal((await call('POST', '/api/maps', publishBody())).status,
    503, `${m} publish`);
  assert.equal((await call('POST', '/api/maps/ABC234/play', {})).status,
    503, `${m} play`);
  assert.equal((await call('GET', '/api/maps/ABC234/times')).status,
    503, `${m} times list`);
  assert.equal((await call('POST', '/api/maps/ABC234/times',
    { name: 'x', time: 60 })).status, 503, `${m} times post`);
  assert.equal((await call('DELETE', '/api/maps/ABC234')).status,
    503, `${m} delete`);
  const deep = await call('GET', '/healthz/deep');
  assert.equal(deep.status, 503, `${m} healthz/deep`);
  assert.equal(deep.payload.ok, false);
  assert.ok(!JSON.stringify(deep.payload).includes('test-key'),
    'deep health leaks no credential');
}

// Missing optional columns on insert: retry without them, publish
// still succeeds (pre-migration table).
mode = 'missingcol'; insertBodies = [];
const pub = await call('POST', '/api/maps', publishBody());
assert.equal(pub.status, 201, 'publish falls back on PGRST204');
assert.equal(insertBodies.length, 2, 'insert retried once');
assert.ok(!('mode' in insertBodies[1])
  && !('delete_token_hash' in insertBodies[1]),
  'retry drops optional columns');

// Healthy fake DB: routes and deep health answer normally.
mode = 'ok'; _resetMapsHealthCache();
assert.equal((await call('GET', '/api/maps')).status, 200);
pingFetches = 0;
const deep = await call('GET', '/healthz/deep');
assert.equal(deep.status, 200);
// Cached 20s: a second hit runs no DB query.
assert.equal((await call('GET', '/healthz/deep')).status, 200);
assert.equal(pingFetches, 1, 'healthz/deep cached, one ping for two hits');
assert.deepEqual(deep.payload, { ok: true, maps: 'ok', backend: 'supabase' });

console.log('ok - db errors never 500 map routes (503); '
  + 'missing-column insert fallback; /healthz/deep ok/error');

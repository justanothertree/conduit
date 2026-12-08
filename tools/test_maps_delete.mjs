#!/usr/bin/env node
// D1 delete-route test against the in-memory store only.
// Never touches the live server or any real published map.
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_KEY = '';
delete process.env.MAPS_ADMIN_TOKEN;
import assert from 'node:assert/strict';
// Route registration captured on a fake app, dispatched by hand;
// mapsApi's own express import resolves from server/node_modules
// (npm install in server/ first).
const routes = [];
const fakeApp = {
  use: () => {},
  post: (path, ...h) => routes.push(['POST', path, h.at(-1)]),
  get: (path, ...h) => routes.push(['GET', path, h.at(-1)]),
  delete: (path, ...h) => routes.push(['DELETE', path, h.at(-1)]),
};
const { registerMapsApi } = await import('../server/mapsApi.js');
registerMapsApi(fakeApp);

async function call(method, path, { body, headers = {} } = {}) {
  const route = routes.find(([m, p]) => m === method
    && new RegExp('^' + p.replace(':code', '([^/]+)') + '$').test(path));
  assert.ok(route, `route ${method} ${path}`);
  const code = path.match(new RegExp('^' + route[1].replace(':code', '([^/]+)') + '$'))?.[1];
  let status = 200; let payload = null;
  const req = { method, params: { code }, query: {}, body, headers, ip: '127.0.0.1' };
  const res = { status(c) { status = c; return this; },
    json(o) { payload = o; return this; }, end() { return this; } };
  await route[2](req, res);
  return { status, json: async () => payload };
}
const fetch = async (url, opts = {}) => {
  const path = new URL(url).pathname;
  return call(opts.method || 'GET', path, {
    body: opts.body ? JSON.parse(opts.body) : undefined,
    headers: Object.fromEntries(Object.entries(opts.headers || {})
      .map(([k, v]) => [k.toLowerCase(), v])),
  });
};
const base = 'http://test';

function blankMap(width = 40, height = 30) {
  const blank = () => new Array(width * height).fill(0);
  const walls = blank();
  for (let x = 0; x < width; x++) walls[(height - 2) * width + x] = 157;
  const layer = (id, name, data) => ({ data, height, id, name, opacity: 1, type: 'tilelayer', visible: true, width, x: 0, y: 0 });
  return { width, height, tilewidth: 32, tileheight: 32, orientation: 'orthogonal', infinite: false,
    layers: [layer(1, 'layer1', blank()), layer(2, 'layer2', blank()),
      { draworder: 'topdown', id: 3, name: 'objects', opacity: 1, type: 'objectgroup', visible: true, x: 0, y: 0,
        objects: [{ name: 'spawnPlayer', x: 64, y: (height - 4) * 32 },
                  { name: 'spawnFinishLine', x: (width - 4) * 32, y: (height - 4) * 32 }] },
      layer(4, 'walls', walls), layer(5, 'walls2', blank())] };
}

try {
  const pub = await fetch(`${base}/api/maps`, { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Delete Test', author: 'Test', map: blankMap() }) });
  assert.equal(pub.status, 201);
  const { code, deleteToken } = await pub.json();
  assert.ok(code && deleteToken, 'code + deleteToken returned');

  const wrong = await fetch(`${base}/api/maps/${code}`, { method: 'DELETE',
    headers: { 'x-delete-token': 'wrong-token' } });
  assert.equal(wrong.status, 404);
  assert.equal((await fetch(`${base}/api/maps/${code}`)).status, 200);

  const none = await fetch(`${base}/api/maps/${code}`, { method: 'DELETE' });
  assert.equal(none.status, 404);

  const ok = await fetch(`${base}/api/maps/${code}`, { method: 'DELETE',
    headers: { 'x-delete-token': deleteToken } });
  assert.equal(ok.status, 204);
  assert.equal((await fetch(`${base}/api/maps/${code}`)).status, 404);
  const list = await (await fetch(`${base}/api/maps`)).json();
  assert.ok(!list.maps.some((m) => m.code === code), 'excluded from list');
  console.log('ok - delete route: token hides map, wrong/missing 404');
} finally { /* in-memory only */ }

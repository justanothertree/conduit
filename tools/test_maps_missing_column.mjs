#!/usr/bin/env node
// Regression: live GET /api/maps 500'd 2026-12-09 because `mode`
// is a Postgres ordered-set aggregate — selecting it before the
// migration adds the column errors 42809 / WITHIN GROUP, which
// missingColumn() didn't match, so the no-mode fallback never ran.
// Simulate that PostgREST error and assert list/get/delete-token
// paths fall back instead of 500ing. No live server touched.
process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'test-key';
delete process.env.MAPS_ADMIN_TOKEN;
import assert from 'node:assert/strict';

const row = { code: 'ABC234', title: 'T', author: 'A', json: {},
  route_tiles: 0, plays: 3, created_at: '2026-12-09T00:00:00Z' };
const err42809 = () => new Response(JSON.stringify({
  code: '42809',
  message: 'mode is an ordered-set aggregate function',
  details: 'It must be called with WITHIN GROUP.',
}), { status: 400, headers: { 'content-type': 'application/json' } });

let sawModeSelect = 0;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('delete_token_hash')) {
    return new Response(JSON.stringify({
      code: '42703', message: 'column maps.delete_token_hash does not exist',
    }), { status: 400 });
  }
  if (/select=[^&]*\bmode\b/.test(u)) { sawModeSelect += 1; return err42809(); }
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
const { registerMapsApi } = await import('../server/mapsApi.js');
registerMapsApi(fakeApp);

async function call(method, path) {
  const route = routes.find(([m, p]) => m === method
    && new RegExp('^' + p.replace(':code', '([^/]+)') + '$').test(path));
  assert.ok(route, `route ${method} ${path}`);
  const code = path.match(/([^/]+)$/)?.[1];
  let status = 200; let payload = null;
  const req = { method, params: { code }, query: {}, body: {},
    headers: {}, ip: '127.0.0.1' };
  const res = { status(c) { status = c; return this; },
    json(o) { payload = o; return this; }, end() { return this; } };
  await route[2](req, res);
  return { status, payload };
}

const list = await call('GET', '/api/maps');
assert.equal(list.status, 200, 'list falls back on 42809');
assert.equal(list.payload.maps[0].code, 'ABC234');

const got = await call('GET', '/api/maps/ABC234');
assert.equal(got.status, 200, 'get falls back on 42809');
assert.equal(got.payload.code, 'ABC234');

const del = await call('DELETE', '/api/maps/ABC234');
assert.equal(del.status, 404, 'pre-migration delete is uniform 404, not 500');

assert.ok(sawModeSelect >= 2, 'mode select attempted before fallback');
console.log('ok - 42809/WITHIN GROUP fallback: list+get 200, delete 404');

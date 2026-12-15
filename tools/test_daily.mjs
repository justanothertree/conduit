#!/usr/bin/env node
// Daily Map tests (item 6): UTC-date seed helpers + countdown,
// two-client determinism (two separate node processes deriving the
// map for the same date must agree byte-for-byte on hash/spawn/
// finish), and the /api/daily board against the in-memory store
// (best-per-player, time floor, today/yesterday window, frozen
// past boards). Never touches the live server or Supabase.
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_KEY = '';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  dailyDateKey, dailyProcSeed, parseDailyDateKey,
  dailySeedForDateKey, dailyDateFromSeed, nextDailyBoundary,
  msUntilNextDaily, formatDailyCountdown, generateProcMap,
  procMapHash,
} from '../src/things/procgen.js';

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };

// --- Date/seed helpers ------------------------------------------
const late = new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999));
ok(dailyDateKey(late) === '2026-12-31', 'date key is the UTC day');
ok(dailyProcSeed(late) === 'daily-2026-12-31', 'seed is daily-YYYY-MM-DD');
ok(nextDailyBoundary(late).toISOString() === '2027-01-01T00:00:00.000Z',
  'rollover is next UTC midnight, across the year');
ok(msUntilNextDaily(late) === 1, '1ms before rollover');
ok(msUntilNextDaily(new Date(Date.UTC(2026, 11, 15)))
  === 24 * 3600 * 1000, 'midnight start = full day left');
ok(formatDailyCountdown(0) === '0:00:00', 'countdown zero');
ok(formatDailyCountdown(1) === '0:00:01', 'countdown ceils to seconds');
ok(formatDailyCountdown((23 * 3600 + 59 * 60 + 59) * 1000)
  === '23:59:59', 'countdown H:MM:SS');
ok(parseDailyDateKey('2026-02-30') === null, 'impossible date rejected');
ok(parseDailyDateKey('2026-13-01') === null, 'month 13 rejected');
ok(parseDailyDateKey('2026-2-3') === null, 'unpadded date rejected');
ok(parseDailyDateKey('garbage') === null, 'garbage date rejected');
ok(dailySeedForDateKey('2026-12-15') === 'daily-2026-12-15',
  'seed from date key');
ok(dailySeedForDateKey('2026-02-30') === null, 'no seed for fake date');
ok(dailyDateFromSeed('daily-2026-12-15') === '2026-12-15',
  'date from daily seed');
ok(dailyDateFromSeed('daily-2026-02-30') === null,
  'fake daily seed is not a daily map');
ok(dailyDateFromSeed('some-proc-seed') === null,
  'ordinary proc seed is not a daily map');
ok(dailyDateFromSeed('daily') === null, 'bare daily is not a daily map');

// --- Two clients, same date, identical map -----------------------
// Each "client" is a separate node process importing procgen cold,
// like two browsers: seed from the date alone, then the map.
const procgenUrl = new URL('../src/things/procgen.js', import.meta.url).href;
function clientMap(dateKey) {
  const script = `
    import { dailySeedForDateKey, generateProcMap, procMapHash }
      from ${JSON.stringify(procgenUrl)};
    const seed = dailySeedForDateKey(process.env.DAILY_TEST_DATE);
    const map = generateProcMap(seed);
    const objs = map.layers.find((l) => l.objects).objects;
    const at = (name) => objs.filter((o) => o.name === name)
      .map((o) => [o.x, o.y]);
    console.log(JSON.stringify({
      seed, hash: procMapHash(map), width: map.width,
      height: map.height, objects: objs.length,
      spawn: at('spawnPlayer'), finish: at('spawnFinishLine'),
    }));`;
  return JSON.parse(execFileSync(process.execPath,
    ['--input-type=module', '-e', script],
    { env: { ...process.env, DAILY_TEST_DATE: dateKey },
      encoding: 'utf8' }));
}
const clientA = clientMap('2026-12-15');
const clientB = clientMap('2026-12-15');
assert.deepEqual(clientA, clientB,
  'two clients derive the identical daily map for the same date');
passed++;
ok(clientA.seed === 'daily-2026-12-15', 'client seed from date alone');
ok(clientA.spawn.length === 1 && clientA.finish.length === 1,
  'daily map has one spawn and one finish');
const nextDay = clientMap('2026-12-16');
ok(nextDay.hash !== clientA.hash, 'next day is a different map');
// In-process repeat generation is byte-identical too.
ok(JSON.stringify(generateProcMap('daily-2026-12-15'))
  === JSON.stringify(generateProcMap('daily-2026-12-15')),
  'same seed regenerates the identical map JSON');
ok(procMapHash(generateProcMap('daily-2026-12-15')) === clientA.hash,
  'in-process hash matches the child clients');

// --- /api/daily board (in-memory store, fake app) ----------------
const routes = [];
const fakeApp = {
  use: () => {},
  post: (path, ...h) => routes.push(['POST', path, h.at(-1)]),
  get: (path, ...h) => routes.push(['GET', path, h.at(-1)]),
  delete: (path, ...h) => routes.push(['DELETE', path, h.at(-1)]),
};
const { registerMapsApi, utcDateKey, shiftDateKey,
  DAILY_MIN_TIME_SECONDS } = await import('../server/mapsApi.js');
registerMapsApi(fakeApp);

async function call(method, path, body) {
  const [pathname, queryString] = path.split('?');
  const route = routes.find(([m, p]) => m === method && p === pathname);
  assert.ok(route, `route ${method} ${pathname}`);
  let status = 200; let payload = null;
  const req = {
    method, params: {}, body, headers: {}, ip: '127.0.0.1',
    query: Object.fromEntries(new URLSearchParams(queryString || '')),
  };
  const res = { status(c) { status = c; return this; },
    json(o) { payload = o; return this; }, end() { return this; } };
  await route[2](req, res);
  return { status, payload };
}

const today = utcDateKey();
const yesterday = shiftDateKey(today, -1);
const tomorrow = shiftDateKey(today, 1);
ok(today === dailyDateKey(), 'server and client agree on the UTC day');

let r = await call('GET', '/api/daily');
ok(r.status === 200 && r.payload.date === today
  && r.payload.seed === `daily-${today}`
  && Array.isArray(r.payload.times) && r.payload.times.length === 0,
  'GET /api/daily: today, seed, empty board');
ok(Date.parse(r.payload.nextAt) > Date.parse(r.payload.now),
  'nextAt is the upcoming rollover');

r = await call('POST', '/api/daily/times',
  { name: 'Yaya', time: 83.45, date: today });
ok(r.status === 201 && r.payload.date === today, 'submit today accepted');
r = await call('POST', '/api/daily/times',
  { name: 'yaya', time: 90.0, date: today });
ok(r.status === 201, 'slower resubmit accepted (stored, not boarded)');
r = await call('POST', '/api/daily/times',
  { name: 'Evan', time: 70.5, date: today });
ok(r.status === 201, 'second player accepted');
r = await call('GET', '/api/daily');
ok(r.payload.times.length === 2
  && r.payload.times[0].name === 'Evan'
  && r.payload.times[0].time === 70.5
  && r.payload.times[1].time === 83.45,
  'board is best-per-player (case-insensitive), fastest first');

r = await call('POST', '/api/daily/times',
  { name: 'Fake', time: DAILY_MIN_TIME_SECONDS - 0.01, date: today });
ok(r.status === 400, 'below the time floor rejected');
r = await call('POST', '/api/daily/times',
  { name: 'Late', time: 60, date: '2020-01-01' });
ok(r.status === 400, 'backfilling an old board rejected');
r = await call('POST', '/api/daily/times',
  { name: 'Early', time: 60, date: tomorrow });
ok(r.status === 400, 'future board rejected');
r = await call('POST', '/api/daily/times',
  { name: 'x'.repeat(25), time: 60, date: today });
ok(r.status === 400, 'over-long name rejected');
// A run that crossed UTC midnight still counts for yesterday.
r = await call('POST', '/api/daily/times',
  { name: 'NightOwl', time: 95.25, date: yesterday });
ok(r.status === 201 && r.payload.date === yesterday,
  'yesterday accepted (midnight-crossing run)');
r = await call('GET', `/api/daily?date=${yesterday}`);
ok(r.status === 200 && r.payload.times.length === 1
  && r.payload.times[0].name === 'NightOwl',
  'past board readable by date');
r = await call('GET', `/api/daily?date=${tomorrow}`);
ok(r.status === 400, 'future board read rejected');
r = await call('GET', '/api/daily?date=2026-02-30');
ok(r.status === 400, 'impossible date read rejected');

console.log(`test_daily: ${passed} checks passed `
  + '(helpers, two-client determinism, /api/daily board)');

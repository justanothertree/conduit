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
  procMapHash, dailyThemeForDateKey, dailyThemeForSeed,
  featuredRecognition, DAILY_FEATURED_RELICS,
  DAILY_ROSTER_THEMES, ELITE_ENEMIES, auditProcMap,
  procArchetypeForDateKey, PROC_ARCHETYPES,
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
    import { dailySeedForDateKey, generateProcMap, procMapHash,
      dailyThemeForSeed }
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
      theme: dailyThemeForSeed(seed),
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
ok(clientA.theme.hudLine === dailyThemeForDateKey('2026-12-15').hudLine
  && clientA.theme.lines.length === 6
  && clientA.theme.finale.spawn
    === dailyThemeForDateKey('2026-12-15').finale.spawn
  && clientA.theme.archetype.id
    === procArchetypeForDateKey('2026-12-15').id
  && clientA.theme.hudLine.includes(clientA.theme.archetype.name),
  'two clients derive identical daily theme/archetype/mutators');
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

// --- Timer exploit: post-finish death/R must not pair a fresh
// clock with a late checkpoint (things/dailyRun.js) -------------
const { decideDailyEntry, finishDailyRun, dailyRunElapsed } =
  await import('../src/things/dailyRun.js');
{
  const seed = 'daily-2026-12-18';
  // Fresh entry: new clock, checkpoint cleared (spawn start).
  let entry = decideDailyEntry(null, seed, 1000);
  ok(!entry.continuing && entry.clearCheckpoint
    && entry.run.startedAt === 1000 && !entry.run.finished,
    'fresh daily entry clears checkpoint');
  const run = entry.run;
  // Mid-run death: same run continues, checkpoint kept, clock
  // keeps its original start (dying costs time).
  entry = decideDailyEntry(run, seed, 61_000);
  ok(entry.continuing && !entry.clearCheckpoint
    && entry.run === run && dailyRunElapsed(run, 61_000) === 60,
    'mid-run death continues clock + checkpoint');
  // Finish, then die / press R: fresh clock AND checkpoint
  // cleared — never 0.00s at a late checkpoint.
  ok(finishDailyRun(run) && !finishDailyRun(run),
    'finish is idempotent');
  entry = decideDailyEntry(run, seed, 120_000);
  ok(!entry.continuing && entry.clearCheckpoint
    && entry.run !== run && !entry.run.finished
    && dailyRunElapsed(entry.run, 120_000) === 0,
    'post-finish re-entry is a genuine fresh run from spawn');
  // A different day never inherits yesterday's run/checkpoint.
  entry = decideDailyEntry(entry.run, 'daily-2026-12-19', 200_000);
  ok(!entry.continuing && entry.clearCheckpoint,
    'new day starts fresh, no inherited checkpoint');
}

// --- Duplicate "not set up yet" message (domStuff/dailyBoard.js)
const { dailyBoardErrorMessage, isDailyBoardUnavailable,
  createErrorDeduper, DAILY_BOARD_UNAVAILABLE_MESSAGE,
  DAILY_BOARD_GENERIC_MESSAGE } =
  await import('../src/domStuff/dailyBoard.js');
{
  const unconfigured = Object.assign(
    new Error(DAILY_BOARD_UNAVAILABLE_MESSAGE),
    { status: 503, code: 'daily_board_unavailable' });
  ok(isDailyBoardUnavailable(unconfigured)
    && dailyBoardErrorMessage(unconfigured)
      === DAILY_BOARD_UNAVAILABLE_MESSAGE,
    'real 503 daily_board_unavailable shows the setup message');
  // Same text without the proving status/code (stale body,
  // generic outage) must not claim the board is unconfigured.
  ok(dailyBoardErrorMessage(
      new Error(DAILY_BOARD_UNAVAILABLE_MESSAGE))
      === DAILY_BOARD_GENERIC_MESSAGE,
    'setup text without 503/code is downgraded to generic');
  ok(dailyBoardErrorMessage(Object.assign(
      new Error('storage unavailable, try again shortly'),
      { status: 503 }))
      === 'storage unavailable, try again shortly',
    'generic 503 storage error keeps its own message');
  ok(dailyBoardErrorMessage(new Error('Could not reach the map server.'))
      === 'Could not reach the map server.',
    'network error keeps its own message');
  // One panel, submit + board load failing identically: the
  // full message is claimed once, repeats are suppressed.
  const deduper = createErrorDeduper();
  ok(deduper.claim(DAILY_BOARD_UNAVAILABLE_MESSAGE)
    && !deduper.claim(DAILY_BOARD_UNAVAILABLE_MESSAGE)
    && deduper.claim('a different error'),
    'identical panel errors dedupe to one showing');
}

// --- Board spam wipe: upsert + paging dedupe (mapsApi) ---------
const { upsertDailyRow, collectDailyBoardRows, dailyBestTimes,
  dailyTimesPagePath, dailyUpsertMissing, dailyTableMissing } =
  await import('../server/mapsApi.js');
{
  // In-memory upsert: best per (day, lower(name)) only.
  const rows = [];
  ok(upsertDailyRow(rows, { day: today, player_name: 'Yaya',
    time_seconds: 80 }) && rows.length === 1, 'upsert inserts');
  ok(!upsertDailyRow(rows, { day: today, player_name: 'yaya',
    time_seconds: 90 }) && rows.length === 1
    && rows[0].time_seconds === 80,
    'slower resubmit (any casing) changes nothing');
  ok(upsertDailyRow(rows, { day: today, player_name: 'YAYA',
    time_seconds: 70 }) && rows.length === 1
    && rows[0].time_seconds === 70 && rows[0].player_name === 'YAYA',
    'faster resubmit replaces the one row');
  ok(upsertDailyRow(rows, { day: yesterday, player_name: 'Yaya',
    time_seconds: 99 }) && rows.length === 2,
    'same player on another day is another row');

  // Pre-migration raw rows: 600 spam rows under one name, all
  // faster than 60 real players. Paging past the spam must
  // still fill the board (the old limit=500 slice wiped it).
  const raw = [
    ...Array.from({ length: 600 }, (_, i) => ({
      player_name: 'Spam', time_seconds: 20 + i * 0.01 })),
    ...Array.from({ length: 60 }, (_, i) => ({
      player_name: `Runner${i}`, time_seconds: 40 + i })),
  ].sort((a, b) => a.time_seconds - b.time_seconds);
  const collected = await collectDailyBoardRows(
    async (offset, limit) => raw.slice(offset, offset + limit));
  const board = dailyBestTimes(collected);
  ok(board.length === 50 && board[0].name === 'Spam'
    && board.some((t) => t.name === 'Runner48'),
    'paging dedupe: spam cannot wipe the board');
  const short = await collectDailyBoardRows(
    async (offset, limit) => raw.slice(600).slice(offset, offset + limit));
  ok(short.length === 60, 'paging stops when rows run out');

  // Paging order must be total or tied rows can repeat/vanish
  // between offset pages: time, then created_at, then id.
  ok(dailyTimesPagePath('2026-12-19', 500, 500)
    === 'daily_times?select=player_name,time_seconds,created_at'
      + '&day=eq.2026-12-19'
      + '&order=time_seconds.asc,created_at.asc,id.asc'
      + '&limit=500&offset=500',
    'daily page query pins the paging tiebreaker order');
  // Board ties: earlier achiever first, deterministic either way
  // the rows arrive in.
  const tied = [
    { player_name: 'Later', time_seconds: 60,
      created_at: '2026-12-19T12:00:00.000Z' },
    { player_name: 'Earlier', time_seconds: 60,
      created_at: '2026-12-19T08:00:00.000Z' },
  ];
  ok(dailyBestTimes(tied)[0].name === 'Earlier'
    && dailyBestTimes([...tied].reverse())[0].name === 'Earlier',
    'tied daily times board earlier-achiever first');

  // Fallback decisions: missing RPC appends; missing table is
  // the setup 503; lookalike errors are neither.
  ok(dailyUpsertMissing(new Error(
    'supabase 404: {"code":"PGRST202","message":"Could not find '
    + 'the function public.upsert_daily_time in the schema cache"}')),
    'missing upsert RPC detected for append fallback');
  ok(!dailyUpsertMissing(new Error('supabase 500: boom')),
    'generic insert failure does not fall back');
  ok(dailyTableMissing(new Error(
    'supabase 404: {"code":"PGRST205","message":"Could not find '
    + 'the table public.daily_times in the schema cache"}')),
    'missing daily_times table is the setup state');
  ok(!dailyTableMissing(new Error(
    'supabase 400: new row for relation "daily_times" violates '
    + 'check constraint "daily_times_player_name_len"')),
    'constraint violation mentioning daily_times is not setup');
}

// Spam through the real routes (in-memory upsert): 40 submits
// under one name must leave one board row, others untouched.
// Vary the client IP so the 30/min times limit is not the test.
{
  const spamCall = async (body, i) => {
    const route = routes.find(([m, p]) =>
      m === 'POST' && p === '/api/daily/times');
    let status = 200; let payload = null;
    const req = { method: 'POST', params: {}, body, headers: {},
      ip: `10.1.${i >> 8}.${i & 255}`, query: {} };
    const res = { status(c) { status = c; return this; },
      json(o) { payload = o; return this; }, end() { return this; } };
    await route[2](req, res);
    return { status, payload };
  };
  for (let i = 0; i < 40; i++) {
    const rr = await spamCall(
      { name: i % 2 ? 'SPAMMER' : 'Spammer', time: 30 + i, date: today }, i);
    assert.equal(rr.status, 201);
  }
  passed++;
  r = await call('GET', '/api/daily');
  const names = r.payload.times.map((t) => t.name.toLowerCase());
  ok(names.filter((n) => n === 'spammer').length === 1
    && r.payload.times.find((t) => t.name.toLowerCase() === 'spammer')
      .time === 30
    && names.includes('evan') && names.includes('yaya'),
    'route spam upserts to one best row, board intact');
}


// --- Lane F: Daily Boss Rush order + medal thresholds --------
// BossArena.js pulls in Phaser, so pin its pure helpers by
// source + replicate the shuffle with the same seeded RNG and
// seed namespace the scene uses.
{
  const { readFileSync } = await import('node:fs');
  const { seedRng } = await import('../src/things/procgen.js');
  const arenaSrc = readFileSync(
    new URL('../src/scenes/BossArena.js', import.meta.url), 'utf8');
  ok(arenaSrc.includes("seedRng(`boss-rush-daily-${dateKey}`)"),
    'daily rush seed is namespaced per UTC date');
  const orderFor = (dateKey) => {
    const rng = seedRng(`boss-rush-daily-${dateKey}`);
    const order = Array.from({ length: 30 }, (_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  };
  for (const d of ['2026-12-19', '2026-12-20', '2027-01-01']) {
    const o = orderFor(d);
    ok(JSON.stringify([...o].sort((a, b) => a - b))
      === JSON.stringify(Array.from({ length: 30 }, (_, i) => i)),
      `daily rush order ${d} is a permutation of the thirty-three`);
    ok(JSON.stringify(o) === JSON.stringify(orderFor(d)),
      `daily rush order ${d} is deterministic`);
  }
  ok(JSON.stringify(orderFor('2026-12-19'))
    !== JSON.stringify(orderFor('2026-12-20')),
    'daily rush order changes with the UTC day');
  // Provisional medal thresholds (Evan may retune/drop).
  for (const [key, ms] of [['gold', 1632187], ['silver', 2441624],
      ['bronze', 3669092]]) {
    ok(arenaSrc.includes(`key: '${key}', label: '${key.toUpperCase()}', maxMs: ${ms}`),
      `rush medal ${key} threshold ${ms}ms`);
  }
}


// --- Pillar 4 themes/mutators + Pillar 6 archetype rotation ---
// Deterministic from the UTC date, announced on card + HUD,
// mini-encounter in the generated map, featured challenge is
// recognition only (relics stay inert: gate source-pinned).
{
  const { readFileSync } = await import('node:fs');
  const { RELIC_KEYS } = await import('../src/things/relicKeys.js');
  const { WEAPON_DEFS } = await import('../src/weapons/weaponDefs.js');
  ok(dailyThemeForDateKey('2026-02-30') === null
    && dailyThemeForSeed('some-proc-seed') === null,
  'no theme for fake dates / ordinary proc seeds');
  // Dec 29: pool deliberately frozen at the first 26 relics so
  // the Daily featured rotation does not reshuffle (brief);
  // new relics join only on Evan's say.
  ok(JSON.stringify(DAILY_FEATURED_RELICS.map((r) => r.key))
      === JSON.stringify([...RELIC_KEYS].slice(0, 26)),
    'featured relic pool frozen at 26 (no Daily reshuffle)');
  const relicsSrc = readFileSync(
    new URL('../src/things/relics.js', import.meta.url), 'utf8');
  for (const r of DAILY_FEATURED_RELICS) {
    ok(relicsSrc.includes(`name: '${r.label}'`),
      `featured relic label ${r.label} matches relics.js`);
  }
  ok(relicsSrc.includes('!scene.dailyMap'),
    'relics remain inert on Daily (featured = recognition only)');
  // A year of themes: every roster/surge/weapon rotates in,
  // consecutive days usually differ, map carries the mini-boss.
  const rosters = new Set(), surges = new Set(), minis = new Set();
  const weapons = new Set(), archetypes = new Set();
  const finales = new Set();
  let prevHud = null, sameHud = 0, prevArch = null, sameArch = 0;
  for (let d = 0; d < 365; d++) {
    const key = new Date(Date.UTC(2027, 0, 1 + d))
      .toISOString().slice(0, 10);
    const theme = dailyThemeForDateKey(key);
    rosters.add(theme.roster.id);
    surges.add(theme.hazardSurge.level);
    minis.add(theme.miniBoss.spawn);
    weapons.add(theme.featuredWeapon.key);
    archetypes.add(theme.archetype.id);
    finales.add(theme.finale.spawn);
    if (theme.archetype.id === prevArch) sameArch++;
    prevArch = theme.archetype.id;
    ok(theme.archetype.id === procArchetypeForDateKey(key).id
      && theme.lines[0].includes(theme.archetype.name),
    `daily ${key} archetype announced on the card`);
    if (theme.hudLine === prevHud) sameHud++;
    prevHud = theme.hudLine;
    if (d % 30 === 0) {
      const audit = auditProcMap(generateProcMap(`daily-${key}`),
        `daily-${key}`);
      ok(audit.finishElite >= 1
        && audit.theme.miniBoss.spawn === theme.miniBoss.spawn
        && audit.finale.boss === theme.finale.spawn
        && audit.finale.optional && audit.finale.reachable
        && audit.finale.portalPastFinish
        && audit.restRooms === 3 && audit.maxHighRun <= 6
        && audit.restGapMax <= 6
        && audit.checkpointGapMaxTiles <= 96
        && audit.hazardFairness.gapViolations === 0
        && audit.hazardFairness.laserMinOff >= 1600
        && audit.enemyPlacement.pointBlankSight === 0
        && audit.enemyPlacement.crossRowAggro === 0
        && audit.enemyPlacement.enemiesInCover === 0
        && audit.enemyPlacement.separationViolations === 0
        && audit.enemyPlacement.checkpointViolations === 0
        && audit.solver.pathReversals
          === audit.archetype.rows - 1
        && audit.solver.trapCells === 0
        && audit.solver.deadEndCells === 0,
      `daily ${key} mini at finish + optional deterministic `
      + 'finale past finish, rest beats, fair hazards');
    }
  }
  ok(rosters.size === DAILY_ROSTER_THEMES.length
    && surges.size === 3 && minis.size >= 6
    && weapons.size === 16, // featured pool frozen Dec 30
  'year of dailies rotates roster/surge/mini/featured weapon');
  ok(sameHud < 30, `consecutive-day theme repeats rare (${sameHud})`);
  ok(finales.size >= 18,
    `year of dailies rotates finale bosses (${finales.size}/27)`);
  ok(archetypes.size === PROC_ARCHETYPES.length && sameArch === 0,
    'archetype rotates daily, all four over a year, never repeats '
    + 'on consecutive days');
  // Featured recognition: equipped weapon/relic earns the mark,
  // anything else earns nothing; no other effect exists.
  const theme = dailyThemeForDateKey('2026-12-20');
  const hit = featuredRecognition(theme,
    { left: theme.featuredWeapon.key, right: 'sword' },
    [theme.featuredRelic.key]);
  ok(hit.weapon && hit.relic && /Featured mark earned/.test(hit.line),
    'featured weapon+relic equipped earns recognition line');
  const missWeapons = WEAPON_DEFS.map((w) => w.key)
    .filter((k) => k !== theme.featuredWeapon.key);
  const miss = featuredRecognition(theme,
    { left: missWeapons[0], right: missWeapons[1] }, []);
  ok(!miss.weapon && !miss.relic && miss.line === null,
    'non-featured loadout earns no mark (and no penalty)');
  ok(featuredRecognition(null, {}, []) === null,
    'no theme, no recognition');
  // Announcement wiring: Daily card lines + in-run HUD chip +
  // finish-panel featured line.
  const cardSrc = readFileSync(
    new URL('../src/domStuff/communityMaps.js', import.meta.url),
    'utf8');
  ok(cardSrc.includes('cm-daily-theme')
    && cardSrc.includes('dailyThemeForDateKey(date)')
    && cardSrc.includes('featuredLine'),
  'Daily card announces theme; finish panel shows featured mark');
  const sceneSrc = readFileSync(
    new URL('../src/scenes/ProceduralLevel.js', import.meta.url),
    'utf8');
  ok(sceneSrc.includes('daily-theme-hud')
    && sceneSrc.includes('theme.hudLine')
    && sceneSrc.includes('removeDailyThemeHud'),
  'Daily HUD chip shows theme and is removed on shutdown');
}

console.log(`test_daily: ${passed} checks passed `
  + '(helpers, two-client determinism, /api/daily board, '
  + 'timer exploit, message dedupe, spam-proof board)');

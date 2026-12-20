// mapsApi.js — community (player-published) maps API.
//
// Storage: Supabase Postgres via PostgREST, server-side only, using
// SUPABASE_URL + SUPABASE_SERVICE_KEY from the Render environment
// (Evan enters them himself; the service key never reaches the
// client). Schema: server/supabase-migration.sql. Without those env
// vars the API falls back to in-memory storage so local dev/smoke
// works — maps then vanish on restart, which the startup warning
// says out loud.
//
// API contract (client built against exactly this):
//   POST /api/maps {title, author, map, playtestClearTime?} -> 201 {code}
//     Beat-it-to-publish: structural checks are hard; reachability
//     BFS (walk/fall/ground-jump only) is advisory — a map the BFS
//     can't verify is still accepted with a playtest clear attached
//     and stored needs_review, since wall-climb/momentum/flap routes
//     are legit but unmodeled. Race maps (map mode property 'race',
//     no enemies/bosses — see mapValidation.js) always need a
//     playtest clear; their mode is stored in maps.mode.
//   GET  /api/maps?sort=new|plays  -> {maps:[{code,title,author,mode,plays,created_at}]}
//   GET  /api/maps/:code           -> {code,title,author,map,mode,plays,created_at}
//   POST /api/maps/:code/play      -> {ok:true}
//   POST /api/maps/:code/times     {name, time} -> 201 {ok:true}
//   GET  /api/maps/:code/times     -> {times:[{name,time,created_at}]} top 50
//   DELETE /api/maps/:code (X-Delete-Token header) -> 204, soft-hide.
//     Token is returned once at publish; only its sha256 is stored.
//     Optional admin: MAPS_ADMIN_TOKEN env (absent by default) as
//     Bearer may hide any map. Unknown/wrong/missing all read 404.
// Hidden maps read as 404 everywhere. Built-in level boards
// (JSONBin) are untouched by this module.
//
// Daily Map board (item 6): the map itself is derived client-side
// from the UTC date seed (src/things/procgen.js dailyProcSeed) —
// identical for every player, never sent by the server. Only best
// times are stored, one board per UTC day:
//   GET  /api/daily[?date=YYYY-MM-DD]
//     -> {date, seed, nextAt, now, times:[{name,time,created_at}]}
//        best time per player name, top 50. Past dates readable;
//        future dates 400.
//   POST /api/daily/times {name, time, date?} -> 201 {ok:true,date}
//        date defaults to today (UTC); yesterday is also accepted
//        so a run that crosses midnight still counts. Anything
//        older/future is rejected — no backfilling old boards.
// Why a new table (server/supabase-migration-daily.sql; on an
// environment that has not run it these routes 503
// daily_board_unavailable and the client degrades to
// local-best-only): map_times FKs to a
// published maps row (a synthetic daily map would pollute the
// community browser), and the JSONBin score store caps at 64
// levels total, so a board-per-day there would crowd out real
// levels within weeks with no per-day reset.

import express from 'express';
import { randomInt, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import {
  validateMapStructure, validateShortString, checkFinishReachable, TILE,
} from './mapValidation.js';

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const useSupabase = Boolean(SUPABASE_URL && SUPABASE_SERVICE_KEY);
if (!useSupabase) {
  console.warn('⚠️ SUPABASE_URL/SUPABASE_SERVICE_KEY not set — community maps use in-memory storage and will not persist.');
}

// --- Storage layer: two backends, one shape ---
// Row shapes mirror the SQL tables: maps {code,title,author,json,
// mode,route_tiles,plays,hidden,created_at}, times {map_code,
// player_name,time_seconds,created_at}.

const memMaps = new Map(); // code -> row
const memTimes = [];       // rows
const memDailyTimes = [];  // daily_times rows {day,player_name,...}

async function sb(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    // A hung DB must not hang map routes (or /healthz/deep).
    signal: AbortSignal.timeout(5000),
    ...options,
    headers: {
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`supabase ${res.status}: ${text.slice(0, 200)}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// Live table may predate an optional column (migration not run
// yet): PostgREST reports it as a schema-cache/column error.
// Special case: `mode` is also a Postgres ordered-set aggregate
// function, so selecting it before the column exists fails with
// SQLSTATE 42809 ("mode is an ordered-set aggregate function ...
// WITHIN GROUP") instead of a column error — that 500'd the live
// list on 2026-12-09. Match that shape too.
function missingColumn(e) {
  return /needs_review|delete_token_hash|column|PGRST204|schema cache|42809|WITHIN GROUP|ordered-set/i
    .test(e.message);
}

const store = {
  async insertMap(row) {
    if (!useSupabase) {
      if (memMaps.has(row.code)) return false;
      memMaps.set(row.code, { ...row, plays: 0, hidden: false,
        created_at: new Date().toISOString() });
      return true;
    }
    try {
      await sb('maps', { method: 'POST', body: JSON.stringify(row),
        headers: { Prefer: 'return=minimal' } });
      return true;
    } catch (e) {
      if (String(e.message).includes('409')
          || String(e.message).includes('duplicate')) return false;
      // Live table may predate an optional column (needs_review,
      // delete_token_hash, mode — migration not run yet): retry
      // once without them rather than failing the publish. (A race
      // map stored this way keeps mode in its JSON; the maps.mode
      // column/badge need the migration.)
      if (missingColumn(e)) {
        const {
          needs_review: _nr, delete_token_hash: _dth, mode: _mode, ...rest
        } = row;
        console.warn('maps optional column missing — inserting without it; run supabase-migration.sql');
        try {
          await sb('maps', { method: 'POST', body: JSON.stringify(rest),
            headers: { Prefer: 'return=minimal' } });
          return true;
        } catch (e2) {
          if (String(e2.message).includes('409')
              || String(e2.message).includes('duplicate')) return false;
          throw e2;
        }
      }
      throw e;
    }
  },

  async listMaps(sort) {
    if (!useSupabase) {
      return [...memMaps.values()].filter((m) => !m.hidden)
        .sort((a, b) => sort === 'plays'
          ? b.plays - a.plays || b.created_at.localeCompare(a.created_at)
          : b.created_at.localeCompare(a.created_at))
        .slice(0, 100);
    }
    const order = sort === 'plays'
      ? 'plays.desc,created_at.desc' : 'created_at.desc';
    try {
      return await sb(`maps?select=code,title,author,mode,plays,created_at`
        + `&hidden=eq.false&order=${order}&limit=100`);
    } catch (e) {
      if (!missingColumn(e)) throw e;
      console.warn('maps.mode missing — listing without it; run supabase-migration.sql');
      return sb(`maps?select=code,title,author,plays,created_at`
        + `&hidden=eq.false&order=${order}&limit=100`);
    }
  },

  async getMap(code) {
    if (!useSupabase) {
      const m = memMaps.get(code);
      return m && !m.hidden ? m : null;
    }
    const where = `&code=eq.${encodeURIComponent(code)}&hidden=eq.false`;
    try {
      const rows = await sb('maps?select=code,title,author,json,route_tiles,'
        + `mode,plays,created_at${where}`);
      return rows?.[0] ?? null;
    } catch (e) {
      if (!missingColumn(e)) throw e;
      const rows = await sb('maps?select=code,title,author,json,route_tiles,'
        + `plays,created_at${where}`);
      return rows?.[0] ?? null;
    }
  },

  async getDeleteTokenHash(code) {
    if (!useSupabase) {
      const m = memMaps.get(code);
      return m && !m.hidden ? (m.delete_token_hash ?? null) : undefined;
    }
    try {
      const rows = await sb('maps?select=delete_token_hash'
        + `&code=eq.${encodeURIComponent(code)}&hidden=eq.false`);
      return rows?.[0] ? (rows[0].delete_token_hash ?? null) : undefined;
    } catch (e) {
      if (!missingColumn(e)) throw e;
      return null; // pre-migration: no tokens exist, delete 404s
    }
  },

  async hideMap(code) {
    if (!useSupabase) {
      const m = memMaps.get(code);
      if (m) m.hidden = true;
      return;
    }
    await sb(`maps?code=eq.${encodeURIComponent(code)}`, {
      method: 'PATCH', body: JSON.stringify({ hidden: true }),
      headers: { Prefer: 'return=minimal' },
    });
  },

  async incrementPlays(code) {
    if (!useSupabase) {
      const m = memMaps.get(code);
      if (m) m.plays += 1;
      return;
    }
    await sb('rpc/increment_map_plays', { method: 'POST',
      body: JSON.stringify({ p_code: code }) });
  },

  async insertTime(row) {
    if (!useSupabase) {
      memTimes.push({ ...row, created_at: new Date().toISOString() });
      return;
    }
    await sb('map_times', { method: 'POST', body: JSON.stringify(row),
      headers: { Prefer: 'return=minimal' } });
  },

  async listTimes(code) {
    if (!useSupabase) {
      return memTimes.filter((t) => t.map_code === code)
        .sort((a, b) => a.time_seconds - b.time_seconds).slice(0, 50);
    }
    return sb('map_times?select=player_name,time_seconds,created_at'
      + `&map_code=eq.${encodeURIComponent(code)}`
      + '&order=time_seconds.asc&limit=50');
  },

  // One row per (day, lower(player_name)), best time only. The
  // old shape appended every submission and listDailyTimes read
  // the fastest 500 raw rows before deduping, so 500 spam rows
  // under one name wiped everyone else off the board. Now the
  // write itself upserts (RPC from
  // supabase-migration-daily-best.sql, Evan runs it) and the read
  // pages until it holds 50 distinct players, so the board is
  // spam-proof both before and after that migration.
  async insertDailyTime(row) {
    if (!useSupabase) {
      upsertDailyRow(memDailyTimes,
        { ...row, created_at: new Date().toISOString() });
      return;
    }
    try {
      await sb('rpc/upsert_daily_time', { method: 'POST',
        body: JSON.stringify({
          p_day: row.day, p_player_name: row.player_name,
          p_time_seconds: row.time_seconds,
        }) });
    } catch (e) {
      // Migration not run yet: the RPC does not exist. Degrade
      // to the old append (the paging read below still protects
      // the board); a missing daily_times table surfaces from
      // the append as daily_board_unavailable, as before.
      if (!dailyUpsertMissing(e)) throw e;
      await sb('daily_times', { method: 'POST',
        body: JSON.stringify(row),
        headers: { Prefer: 'return=minimal' } });
    }
  },

  // Fastest-first rows, paged until 50 distinct players are in
  // hand (or the day's rows run out): slicing a fixed raw-row
  // cap before per-player dedupe is exactly the spam wipe above.
  async listDailyTimes(day) {
    if (!useSupabase) {
      return memDailyTimes.filter((t) => t.day === day)
        .sort((a, b) => a.time_seconds - b.time_seconds
          || String(a.created_at ?? '')
            .localeCompare(String(b.created_at ?? ''))
          || String(a.player_name).localeCompare(String(b.player_name)));
    }
    return collectDailyBoardRows(async (offset, limit) => sb(
      dailyTimesPagePath(day, offset, limit)));
  },

  // Cheapest possible liveness probe for /healthz/deep.
  async ping() {
    if (!useSupabase) return;
    await sb('maps?select=code&limit=1');
  },
};

// Never throws, never leaks credentials or DB error detail.
// /healthz/deep is public and unthrottled, so the result is cached
// 20s (and concurrent callers share one in-flight ping) instead of
// running a DB query per hit.
const MAPS_HEALTH_CACHE_MS = 20_000;
let mapsHealthCache = null; // { at, result }
let mapsHealthInflight = null;
export function _resetMapsHealthCache() {
  mapsHealthCache = null;
  mapsHealthInflight = null;
}
export async function mapsHealth() {
  const backend = useSupabase ? 'supabase' : 'memory';
  if (mapsHealthCache
      && Date.now() - mapsHealthCache.at < MAPS_HEALTH_CACHE_MS) {
    return mapsHealthCache.result;
  }
  if (!mapsHealthInflight) {
    mapsHealthInflight = (async () => {
      try {
        await store.ping();
        return { ok: true, backend };
      } catch (e) {
        console.error('maps health check failed:', e.message);
        return { ok: false, backend };
      }
    })().then((result) => {
      mapsHealthCache = { at: Date.now(), result };
      mapsHealthInflight = null;
      return result;
    });
  }
  return mapsHealthInflight;
}

// Any storage failure (missing column past the fallbacks, unknown
// PostgREST/Postgres error, network, timeout) is a retryable 503,
// never a 500 — the 2026-12-09 list outage must not repeat in
// another shape. Detail stays in server logs only.
function storageError(res, where, e) {
  console.error(`${where} failed:`, e.message);
  return res.status(503).json({
    error: 'storage unavailable, try again shortly',
  });
}

// Client IP for rate limits. Render sits behind Cloudflare plus
// its own load balancer, so 'trust proxy' 1 makes req.ip a proxy
// address and every limit one shared bucket. CF-Connecting-IP is
// set by Cloudflare to the real client; fall back to req.ip when
// absent (local dev). Never 'trust proxy' true — that would let
// clients pick their own IP via X-Forwarded-For. (Not yet confirmed
// with a live header log — that needs a deploy; see server.js.)
export function clientIp(req) {
  const cf = req.headers?.['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.length <= 45
      && /^[0-9a-fA-F:.]+$/.test(cf)) return cf;
  return req.ip || 'unknown';
}

// --- Rate limits (per client IP, sliding window) ---
const rateBuckets = new Map(); // key -> [timestamps]
function rateLimited(key, limit, windowMs, record = true) {
  const now = Date.now();
  const arr = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    rateBuckets.set(key, arr);
    return true;
  }
  if (!record) { rateBuckets.set(key, arr); return false; }
  arr.push(now);
  rateBuckets.set(key, arr);
  if (rateBuckets.size > 10000) { // bound memory under IP churn
    for (const [k, v] of rateBuckets) {
      if (!v.length || now - v[v.length - 1] > 3600_000) rateBuckets.delete(k);
    }
  }
  return false;
}

// 6 chars, no 0/O/1/I/L — codes get read aloud and typed by hand.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

const CODE_RE = /^[A-Z2-9]{6}$/;

// Publish dedupe: same map JSON from the same client IP within
// 10 minutes returns the existing code instead of minting copies
// (Evan made 3). In-memory only — a server restart forgets it,
// which is fine: this guards double-clicks/retries, not abuse.
const recentPublishes = new Map(); // ip:sha256(map) -> {code, expires}
function dedupeKey(req, map) {
  const hash = createHash('sha256')
    .update(JSON.stringify(map ?? null)).digest('hex');
  return `${clientIp(req)}:${hash}`;
}

// Stored mode, whitelisted for the client (pre-migration rows and
// in-memory rows without one read as adventure).
function publicMode(m) {
  return m.mode === 'race' || m.mode === 'boss' ? m.mode : 'adventure';
}

// --- Daily Map helpers ---
// Date logic mirrors src/things/procgen.js (dailyDateKey & friends);
// duplicated because Render's rootDir is server/, so this file
// cannot import the client tree. Keep the two in sync: seed is
// `daily-YYYY-MM-DD` on the UTC calendar day.
export function utcDateKey(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${p(date.getUTCMonth() + 1)}`
    + `-${p(date.getUTCDate())}`;
}

export function parseDailyDateKey(key) {
  const m = typeof key === 'string'
    ? key.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1
    && date.getUTCDate() === d ? key : null;
}

export function shiftDateKey(key, days) {
  const [y, mo, d] = key.split('-').map(Number);
  return utcDateKey(new Date(Date.UTC(y, mo - 1, d + days)));
}

// Fastest plausible daily clear. The map descends 8 chunk rows
// (4096px) plus horizontal travel; even a near-freefall route with
// dashes cannot average the ~700px/s a sub-15s clear would need.
// Lenient on purpose, like the community-times floor: it catches
// 0.01s fakes, it is not an anti-cheat proof (times are
// client-reported on every board in this game).
export const DAILY_MIN_TIME_SECONDS = 15;

// Best time per player name (case-insensitive: 'Yaya' and 'yaya'
// are one runner on the board), fastest first, top 50.
export function dailyBestTimes(rows) {
  const best = new Map();
  for (const t of rows ?? []) {
    const name = String(t?.player_name ?? 'anonymous');
    const time = Number(t?.time_seconds);
    if (!Number.isFinite(time)) continue;
    const key = name.toLowerCase();
    if (!best.has(key) || time < best.get(key).time) {
      best.set(key, { name, time, created_at: t.created_at });
    }
  }
  // Ties go to whoever set the time first (then name, so the
  // order is fully deterministic even on identical timestamps).
  return [...best.values()].sort((a, b) => a.time - b.time
    || String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''))
    || a.name.localeCompare(b.name)).slice(0, 50);
}

// Upsert one daily row into a rows array (in-memory backend; the
// Supabase backend does the same in upsert_daily_time): best time
// per (day, lower(player_name)) wins, slower resubmits change
// nothing, a faster one replaces name casing + timestamp too.
// Returns true when the row was stored.
export function upsertDailyRow(rows, row) {
  const key = String(row.player_name).toLowerCase();
  const i = rows.findIndex((t) => t.day === row.day
    && String(t.player_name).toLowerCase() === key);
  if (i === -1) { rows.push(row); return true; }
  if (row.time_seconds < rows[i].time_seconds) {
    rows[i] = row;
    return true;
  }
  return false;
}

// One page of fastest-first daily rows. The order MUST be total:
// paging with offset over time_seconds alone lets tied rows swap
// between pages (Postgres owes no order among equals), so a tied
// row can repeat on the next page while another is skipped
// entirely. created_at breaks time ties (earlier achiever first,
// matching dailyBestTimes); id (identity PK, always present —
// ordering by a non-selected column is fine in PostgREST) breaks
// same-instant ties. Exported so test_daily can pin the exact
// query without a live Supabase.
export function dailyTimesPagePath(day, offset, limit) {
  return 'daily_times?select=player_name,time_seconds,created_at'
    + `&day=eq.${encodeURIComponent(day)}`
    + '&order=time_seconds.asc,created_at.asc,id.asc'
    + `&limit=${limit}&offset=${offset}`;
}

// Page fastest-first raw rows until the top-50 board is fillable
// (50 distinct players) or rows run out. fetchPage(offset, limit)
// returns one page. The page cap bounds a pathological day
// (20 x 500 = 10k rows read worst case, pre-migration spam);
// post-migration there is one row per player and the first page
// always suffices.
export async function collectDailyBoardRows(fetchPage,
    { pageSize = 500, maxPages = 20, wantPlayers = 50 } = {}) {
  const rows = [];
  const players = new Set();
  for (let page = 0; page < maxPages; page++) {
    const batch = await fetchPage(page * pageSize, pageSize);
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const t of batch) {
      rows.push(t);
      players.add(String(t?.player_name ?? '').toLowerCase());
    }
    if (players.size >= wantPlayers || batch.length < pageSize) break;
  }
  return rows;
}

// upsert_daily_time RPC not created yet (migration not run):
// PostgREST reports a missing function as PGRST202 / 42883. That
// is the one insert failure that falls back to a plain append;
// anything else (including a missing daily_times table, which
// the append then re-surfaces) propagates.
export function dailyUpsertMissing(e) {
  return /PGRST202|42883|upsert_daily_time.*(does not exist|not find|schema cache)/i
    .test(e.message);
}

// daily_times not created yet (migration not run on this env):
// PostgREST reports a missing table as PGRST205 / 42P01 / schema
// cache. That is a setup state, not an outage — routes answer a
// distinct 503 code so the client can say "board not set up yet"
// and keep the run/local best working.
export function dailyTableMissing(e) {
  // Only a genuinely missing table counts as "not set up yet":
  // PGRST205/42P01, or a does-not-exist/schema-cache error naming
  // the daily_times table itself. A constraint violation or RPC
  // error that merely mentions daily_times is a storage error,
  // not a setup state — the client shows the setup message only
  // for this 503 code, so it must never fire spuriously now that
  // daily_times is live.
  return /PGRST205|42P01/.test(e.message)
    || (/daily_times/.test(e.message)
      && /does not exist|schema cache|could not find the table/i
        .test(e.message));
}

function dailyUnavailable(res, where, e) {
  console.warn(`${where}: daily_times unavailable (${e.message}) — `
    + 'run server/supabase-migration-daily.sql');
  return res.status(503).json({
    error: 'Daily board is not set up yet — your time is saved on this device.',
    code: 'daily_board_unavailable',
  });
}

export function registerMapsApi(app) {
  // Deep health: process up AND maps storage answering one cheap
  // query. /healthz stays the shallow Render check.
  app.get('/healthz/deep', async (_req, res) => {
    const h = await mapsHealth();
    return res.status(h.ok ? 200 : 503)
      .json({ ok: h.ok, maps: h.ok ? 'ok' : 'error', backend: h.backend });
  });
  // 1536kb: a max-area tall map (200x400, 4 tile layers) is ~640kb
  // of mostly-zero tile data compacted, more when densely painted.
  const jsonBody = express.json({ limit: '1536kb' });
  const jsonBodySmall = express.json({ limit: '16kb' });

  // General API cap; publish/times have tighter caps below.
  app.use('/api/maps', (req, res, next) => {
    if (rateLimited(`api:${clientIp(req)}`, 240, 60_000)) {
      return res.status(429).json({ error: 'rate limited' });
    }
    next();
  });

  app.use('/api/daily', (req, res, next) => {
    if (rateLimited(`api:${clientIp(req)}`, 240, 60_000)) {
      return res.status(429).json({ error: 'rate limited' });
    }
    next();
  });

  app.get('/api/daily', async (req, res) => {
    try {
      const today = utcDateKey();
      const date = req.query.date === undefined
        ? today : parseDailyDateKey(String(req.query.date));
      if (!date) {
        return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
      }
      if (date > today) {
        return res.status(400).json({ error: 'that daily map has not happened yet' });
      }
      const rows = await store.listDailyTimes(date);
      const [y, mo, d] = date.split('-').map(Number);
      return res.json({
        date,
        seed: `daily-${date}`,
        // Rollover instant + server clock, so the client countdown
        // can agree with the board's day even on a skewed clock.
        nextAt: new Date(Date.UTC(y, mo - 1, d + 1)).toISOString(),
        now: new Date().toISOString(),
        times: dailyBestTimes(rows),
      });
    } catch (e) {
      if (dailyTableMissing(e)) return dailyUnavailable(res, 'GET /api/daily', e);
      return storageError(res, 'GET /api/daily', e);
    }
  });

  app.post('/api/daily/times', jsonBodySmall, async (req, res) => {
    try {
      if (rateLimited(`daily-times:${clientIp(req)}`, 30, 60_000)) {
        return res.status(429).json({ error: 'times rate limit (30/min)' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const today = utcDateKey();
      const date = body.date === undefined
        ? today : parseDailyDateKey(String(body.date));
      // Today, or yesterday for a run that crossed UTC midnight.
      // Older boards are frozen history; future ones don't exist.
      if (!date || (date !== today && date !== shiftDateKey(today, -1))) {
        return res.status(400).json({
          error: 'daily times only count for today (or a run that crossed midnight)',
        });
      }
      const name = validateShortString(body.name,
        { label: 'name', max: 24, required: false });
      if (name.error) return res.status(400).json({ error: name.error });
      const time = Number(body.time);
      if (!Number.isFinite(time) || time < DAILY_MIN_TIME_SECONDS
          || time > 86400) {
        return res.status(400).json({
          error: `time must be at least ${DAILY_MIN_TIME_SECONDS}s for the daily map`,
        });
      }
      await store.insertDailyTime({
        day: date,
        player_name: name.value || 'anonymous',
        time_seconds: Math.round(time * 100) / 100,
      });
      return res.status(201).json({ ok: true, date });
    } catch (e) {
      if (dailyTableMissing(e)) {
        return dailyUnavailable(res, 'POST /api/daily/times', e);
      }
      return storageError(res, 'POST /api/daily/times', e);
    }
  });

  app.post('/api/maps', jsonBody, async (req, res) => {
    try {
      // Attempt cap bounds validation CPU; success cap (recorded
      // below, once a map actually saves) is the 5/hour publish limit.
      if (rateLimited(`publish-attempt:${clientIp(req)}`, 30, 3600_000)
          || rateLimited(`publish:${clientIp(req)}`, 5, 3600_000, false)) {
        return res.status(429).json({ error: 'publish rate limit (5/hour)' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const title = validateShortString(body.title, { label: 'title', max: 60 });
      if (title.error) return res.status(400).json({ error: title.error });
      const author = validateShortString(body.author,
        { label: 'author', max: 24, required: false });
      if (author.error) return res.status(400).json({ error: author.error });

      const checked = validateMapStructure(body.map);
      if (checked.error) return res.status(400).json({ error: checked.error });

      // Beat-it-to-publish clear time (optional at the API level so
      // scripts can publish BFS-verified maps; the editor requires
      // one). If present it must be plausible for the route.
      let clearTime = null;
      if (body.playtestClearTime !== undefined
          && body.playtestClearTime !== null) {
        clearTime = Number(body.playtestClearTime);
        const minClear = Math.max(1, (checked.routeTiles * TILE) / 400);
        if (!Number.isFinite(clearTime) || clearTime < minClear
            || clearTime > 86400) {
          return res.status(400).json({
            error: 'playtest clear time is not plausible for this map',
          });
        }
      }

      // Race maps must carry a human playtest clear, BFS or not:
      // the clear is the proof the route works at race pace.
      if (checked.mode === 'race' && clearTime === null) {
        return res.status(400).json({
          error: 'race maps need a playtest clear — beat it in '
            + 'editor Play, then publish',
        });
      }

      // Reachability BFS is advisory: it models walk, fall and one
      // ground jump (rise <= 2 tiles) — no flap, wall climbing or
      // momentum — so it rejects legit maps (Evan's). With a
      // playtest clear attached, accept and flag needs_review.
      // The CPU budget stays hard either way.
      const reach = checkFinishReachable(checked);
      if (reach.timedOut) {
        return res.status(400).json({ error: 'map too complex to verify' });
      }
      let needsReview = false;
      if (!reach.reachable) {
        if (clearTime === null) {
          return res.status(400).json({
            error: 'finish is not reachable from spawn by walking, '
              + 'falling and ground jumps (the checker does not model '
              + 'flap, wall climbing or momentum) — beat the map in '
              + 'editor playtest and publish again to attach a clear',
          });
        }
        needsReview = true;
      }

      // Dedupe after validation: an identical retry returns the
      // existing code; a changed/invalid request still errors.
      const dup = recentPublishes.get(dedupeKey(req, body.map));
      if (dup && dup.expires > Date.now()) {
        return res.status(200).json({ code: dup.code, deduped: true });
      }

      // One-time delete token: returned once, only sha256 stored.
      const deleteToken = randomBytes(24).toString('base64url');
      const deleteTokenHash = createHash('sha256')
        .update(deleteToken).digest('hex');
      for (let attempt = 0; attempt < 10; attempt++) {
        const code = newCode();
        const inserted = await store.insertMap({
          code,
          title: title.value,
          author: author.value || 'anonymous',
          json: body.map,
          mode: checked.mode,
          route_tiles: checked.routeTiles,
          delete_token_hash: deleteTokenHash,
          ...(needsReview ? { needs_review: true } : {}),
        });
        if (inserted) {
          rateLimited(`publish:${clientIp(req)}`, 5, 3600_000);
          recentPublishes.set(dedupeKey(req, body.map),
            { code, expires: Date.now() + 10 * 60_000 });
          if (recentPublishes.size > 10000) {
            for (const [k, v] of recentPublishes) {
              if (v.expires <= Date.now()) recentPublishes.delete(k);
            }
          }
          return res.status(201).json({ code, deleteToken });
        }
      }
      return res.status(503).json({ error: 'could not allocate a map code, try again' });
    } catch (e) {
      return storageError(res, 'POST /api/maps', e);
    }
  });

  app.get('/api/maps', async (req, res) => {
    try {
      const sort = req.query.sort === 'plays' ? 'plays' : 'new';
      const rows = await store.listMaps(sort);
      return res.json({ maps: rows.map((m) => ({
        code: m.code, title: m.title, author: m.author,
        mode: publicMode(m),
        plays: m.plays, created_at: m.created_at,
      })) });
    } catch (e) {
      return storageError(res, 'GET /api/maps', e);
    }
  });

  app.get('/api/maps/:code', async (req, res) => {
    try {
      const code = String(req.params.code).toUpperCase();
      if (!CODE_RE.test(code)) return res.status(404).json({ error: 'map not found' });
      const m = await store.getMap(code);
      if (!m) return res.status(404).json({ error: 'map not found' });
      return res.json({
        code: m.code, title: m.title, author: m.author, map: m.json,
        mode: publicMode(m),
        plays: m.plays, created_at: m.created_at,
      });
    } catch (e) {
      return storageError(res, 'GET /api/maps/:code', e);
    }
  });

  app.post('/api/maps/:code/play', async (req, res) => {
    try {
      if (rateLimited(`play:${clientIp(req)}`, 60, 60_000)) {
        return res.status(429).json({ error: 'play rate limit (60/min)' });
      }
      const code = String(req.params.code).toUpperCase();
      if (!CODE_RE.test(code)) return res.status(404).json({ error: 'map not found' });
      const m = await store.getMap(code);
      if (!m) return res.status(404).json({ error: 'map not found' });
      await store.incrementPlays(code);
      return res.json({ ok: true });
    } catch (e) {
      return storageError(res, 'POST /api/maps/:code/play', e);
    }
  });

  app.post('/api/maps/:code/times', jsonBodySmall, async (req, res) => {
    try {
      if (rateLimited(`times:${clientIp(req)}`, 30, 60_000)) {
        return res.status(429).json({ error: 'times rate limit (30/min)' });
      }
      const code = String(req.params.code).toUpperCase();
      if (!CODE_RE.test(code)) return res.status(404).json({ error: 'map not found' });
      const m = await store.getMap(code);
      if (!m) return res.status(404).json({ error: 'map not found' });

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const name = validateShortString(body.name,
        { label: 'name', max: 24, required: false });
      if (name.error) return res.status(400).json({ error: name.error });
      const time = Number(body.time);
      if (!Number.isFinite(time) || time <= 0 || time > 86400) {
        return res.status(400).json({ error: 'time must be a finite positive number' });
      }
      // Minimum plausible time, scaled to the spawn->finish route.
      // Run speed is 250px/s, dash 900 — 400px/s average is lenient
      // for real runs and still catches 0.01s fakes.
      const routeTiles = Number.isFinite(m.route_tiles) ? m.route_tiles : 0;
      const minTime = Math.max(1, (routeTiles * TILE) / 400);
      if (time < minTime) {
        return res.status(400).json({ error: 'time too fast for this map' });
      }
      await store.insertTime({
        map_code: code,
        player_name: name.value || 'anonymous',
        time_seconds: time,
      });
      return res.status(201).json({ ok: true });
    } catch (e) {
      return storageError(res, 'POST /api/maps/:code/times', e);
    }
  });

  app.get('/api/maps/:code/times', async (req, res) => {
    try {
      const code = String(req.params.code).toUpperCase();
      if (!CODE_RE.test(code)) return res.status(404).json({ error: 'map not found' });
      const m = await store.getMap(code);
      if (!m) return res.status(404).json({ error: 'map not found' });
      const rows = await store.listTimes(code);
      return res.json({ times: rows.map((t) => ({
        name: t.player_name, time: t.time_seconds, created_at: t.created_at,
      })) });
    } catch (e) {
      return storageError(res, 'GET /api/maps/:code/times', e);
    }
  });

  app.delete('/api/maps/:code', async (req, res) => {
    try {
      if (rateLimited(`delete:${clientIp(req)}`, 20, 3600_000)) {
        return res.status(429).json({ error: 'delete rate limit (20/hour)' });
      }
      const code = String(req.params.code).toUpperCase();
      const notFound = () => res.status(404).json({ error: 'map not found' });
      if (!CODE_RE.test(code)) return notFound();
      const storedHash = await store.getDeleteTokenHash(code);
      if (storedHash === undefined) return notFound();
      const supplied = req.headers['x-delete-token'];
      let ok = false;
      if (typeof supplied === 'string' && supplied.length <= 128 && storedHash) {
        const h = createHash('sha256').update(supplied).digest();
        const stored = Buffer.from(storedHash, 'hex');
        ok = stored.length === h.length && timingSafeEqual(h, stored);
      }
      // Optional admin (Evan sets MAPS_ADMIN_TOKEN himself; absent
      // by default, never logged).
      const admin = process.env.MAPS_ADMIN_TOKEN || '';
      const auth = req.headers.authorization || '';
      if (!ok && admin && auth.startsWith('Bearer ')) {
        const given = Buffer.from(auth.slice(7));
        const want = Buffer.from(admin);
        ok = given.length === want.length && timingSafeEqual(given, want);
      }
      if (!ok) return notFound();
      await store.hideMap(code);
      return res.status(204).end();
    } catch (e) {
      return storageError(res, 'DELETE /api/maps/:code', e);
    }
  });

  // Body-parser errors (oversized / malformed JSON) on API routes
  // read as 400 {error}, same shape as validation failures.
  app.use(['/api/maps', '/api/daily'], (err, _req, res, next) => {
    if (err && (err.type === 'entity.too.large' || err instanceof SyntaxError)) {
      return res.status(400).json({
        error: err.type === 'entity.too.large'
          ? 'request body too large (max 1536 KB)' : 'malformed JSON',
      });
    }
    return next(err);
  });
}

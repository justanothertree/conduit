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
//   POST /api/maps                 {title, author, map} -> 201 {code}
//   GET  /api/maps?sort=new|plays  -> {maps:[{code,title,author,plays,created_at}]}
//   GET  /api/maps/:code           -> {code,title,author,map,plays,created_at}
//   POST /api/maps/:code/play      -> {ok:true}
//   POST /api/maps/:code/times     {name, time} -> 201 {ok:true}
//   GET  /api/maps/:code/times     -> {times:[{name,time,created_at}]} top 50
// Hidden maps read as 404 everywhere. Built-in level boards
// (JSONBin) are untouched by this module.

import express from 'express';
import { randomInt } from 'node:crypto';
import {
  validateMapStructure, validateShortString, finishReachable, TILE,
} from './mapValidation.js';

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const useSupabase = Boolean(SUPABASE_URL && SUPABASE_SERVICE_KEY);
if (!useSupabase) {
  console.warn('⚠️ SUPABASE_URL/SUPABASE_SERVICE_KEY not set — community maps use in-memory storage and will not persist.');
}

// --- Storage layer: two backends, one shape ---
// Row shapes mirror the SQL tables: maps {code,title,author,json,
// route_tiles,plays,hidden,created_at}, times {map_code,
// player_name,time_seconds,created_at}.

const memMaps = new Map(); // code -> row
const memTimes = [];       // rows

async function sb(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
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
    return sb(`maps?select=code,title,author,plays,created_at`
      + `&hidden=eq.false&order=${order}&limit=100`);
  },

  async getMap(code) {
    if (!useSupabase) {
      const m = memMaps.get(code);
      return m && !m.hidden ? m : null;
    }
    const rows = await sb('maps?select=code,title,author,json,route_tiles,'
      + `plays,created_at&code=eq.${encodeURIComponent(code)}&hidden=eq.false`);
    return rows?.[0] ?? null;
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
};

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

export function registerMapsApi(app) {
  const jsonBody = express.json({ limit: '512kb' });
  const jsonBodySmall = express.json({ limit: '16kb' });

  // General API cap; publish/times have tighter caps below.
  app.use('/api/maps', (req, res, next) => {
    if (rateLimited(`api:${req.ip}`, 240, 60_000)) {
      return res.status(429).json({ error: 'rate limited' });
    }
    next();
  });

  app.post('/api/maps', jsonBody, async (req, res) => {
    try {
      // Attempt cap bounds validation CPU; success cap (recorded
      // below, once a map actually saves) is the 5/hour publish limit.
      if (rateLimited(`publish-attempt:${req.ip}`, 30, 3600_000)
          || rateLimited(`publish:${req.ip}`, 5, 3600_000, false)) {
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
      if (!finishReachable(checked)) {
        return res.status(400).json({
          error: 'finish is not reachable from spawn without the flap',
        });
      }

      for (let attempt = 0; attempt < 10; attempt++) {
        const code = newCode();
        const inserted = await store.insertMap({
          code,
          title: title.value,
          author: author.value || 'anonymous',
          json: body.map,
          route_tiles: checked.routeTiles,
        });
        if (inserted) {
          rateLimited(`publish:${req.ip}`, 5, 3600_000);
          return res.status(201).json({ code });
        }
      }
      return res.status(500).json({ error: 'could not allocate a map code' });
    } catch (e) {
      console.error('POST /api/maps failed:', e.message);
      return res.status(500).json({ error: 'server error' });
    }
  });

  app.get('/api/maps', async (req, res) => {
    try {
      const sort = req.query.sort === 'plays' ? 'plays' : 'new';
      const rows = await store.listMaps(sort);
      return res.json({ maps: rows.map((m) => ({
        code: m.code, title: m.title, author: m.author,
        plays: m.plays, created_at: m.created_at,
      })) });
    } catch (e) {
      console.error('GET /api/maps failed:', e.message);
      return res.status(500).json({ error: 'server error' });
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
        plays: m.plays, created_at: m.created_at,
      });
    } catch (e) {
      console.error('GET /api/maps/:code failed:', e.message);
      return res.status(500).json({ error: 'server error' });
    }
  });

  app.post('/api/maps/:code/play', async (req, res) => {
    try {
      const code = String(req.params.code).toUpperCase();
      if (!CODE_RE.test(code)) return res.status(404).json({ error: 'map not found' });
      const m = await store.getMap(code);
      if (!m) return res.status(404).json({ error: 'map not found' });
      await store.incrementPlays(code);
      return res.json({ ok: true });
    } catch (e) {
      console.error('POST /api/maps/:code/play failed:', e.message);
      return res.status(500).json({ error: 'server error' });
    }
  });

  app.post('/api/maps/:code/times', jsonBodySmall, async (req, res) => {
    try {
      if (rateLimited(`times:${req.ip}`, 30, 60_000)) {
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
      console.error('POST /api/maps/:code/times failed:', e.message);
      return res.status(500).json({ error: 'server error' });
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
      console.error('GET /api/maps/:code/times failed:', e.message);
      return res.status(500).json({ error: 'server error' });
    }
  });

  // Body-parser errors (oversized / malformed JSON) on API routes
  // read as 400 {error}, same shape as validation failures.
  app.use('/api/maps', (err, _req, res, next) => {
    if (err && (err.type === 'entity.too.large' || err instanceof SyntaxError)) {
      return res.status(400).json({
        error: err.type === 'entity.too.large'
          ? 'request body too large (max 512 KB)' : 'malformed JSON',
      });
    }
    return next(err);
  });
}

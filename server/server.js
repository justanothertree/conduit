// server.js
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import repl from 'repl';
import fetch from 'node-fetch';
import cors from 'cors';
import { registerMapsApi } from './mapsApi.js';
import { createScoreStore } from './scoreStore.js';

// JSONBin credentials live in the environment, never in the repo: the
// old hardcoded values are already in the public git history
// (revoking them is Josh's call — this only stops them leaking
// further). Set JSONBIN_KEY + JSONBIN_BIN_ID on the Render service;
// without them, high scores simply don't load/save and the server
// still runs.
const BIN_ID = process.env.JSONBIN_BIN_ID;
const API_KEY = process.env.JSONBIN_KEY;
if (!API_KEY || !BIN_ID) console.warn('⚠️ JSONBIN_KEY/JSONBIN_BIN_ID env vars not set — high scores will not load/save.');
const BASE_URL = BIN_ID ? `https://api.jsonbin.io/v3/b/${BIN_ID}` : null;


// Score floors: a time no real run of the level could beat, in
// seconds. Flowline and Worlds 1-10 are full levels — even a
// perfect run takes far longer than 30s; any other level defaults
// to 5s. A time below the floor (or <= 0) is a forged or broken
// submission, not a run.
const MIN_SCORE_TIME_SECONDS = 5;
const MIN_TIME_BY_LEVEL = { LevelFlow: 30, World1: 30, World2: 30, World3: 30,
  World4: 30, World5: 30, World6: 30, World7: 30, World8: 30, World9: 30, World10: 30 };
// Score allowlist: the only levels that can legitimately submit
// scores are the ones with a finish line AND a race timer —
// LevelFlow, World1-10, LevelYaya1, Home, and Level2–Level8 (all
// have finish lines, start the race timer, and have Home
// scoreboards; the client sends scene.key). Anything else is
// forged or stale, so unknown levels are dropped outright on
// submit and a real level can never be crowded out by junk keys.
// (LevelYaya1, Home, and Level2–Level8 have no per-level floor,
// so they keep the 5s default.) Stored boards for levels outside
// this list are still preserved on load — see toScoreStore in
// scoreStore.js.
const SCORE_LEVELS = new Set(['LevelFlow', 'World1', 'World2', 'LevelYaya1',
  'Home', 'Level2', 'Level3', 'Level4', 'Level5', 'Level6', 'Level7', 'Level8',
  'World3', 'World4', 'World5', 'World6', 'World7', 'World8', 'World9', 'World10']);

// The score store itself (load gate, retry/backoff, merge,
// debounced save) lives in scoreStore.js — see the wipe-risk note
// there. server.js only validates submissions and wires shutdown.
const scoreStore = createScoreStore({
  baseUrl: BASE_URL, apiKey: API_KEY, fetchImpl: fetch,
});

// App setup
const app = express();
const server = http.createServer(app);

// Render health check (render.yaml healthCheckPath).
app.get('/healthz', (_req, res) => res.status(200).send('ok'));

app.use(cors({
  origin: ['https://krazay17.github.io', 'https://justanothertree.github.io'],
  methods: ['GET', 'POST', 'DELETE'],
  credentials: true
}));

// Render sits behind Cloudflare plus its own load balancer, so
// req.ip here is a proxy address, not the client. API rate limits
// key on the CF-Connecting-IP header instead (clientIp in
// mapsApi.js, req.ip fallback). Keep trust proxy at 1 — never
// true, which would let clients pick their own IP via
// X-Forwarded-For. A live header log to confirm the chain still
// needs a deploy; remove any such log after one request.
app.set('trust proxy', 1);

// Community maps API (Supabase-backed; see mapsApi.js).
registerMapsApi(app);

const io = new Server(server, {
  cors: {
    origin: [
      "https://krazay17.github.io",
      "https://justanothertree.github.io",
      "http://localhost:5173",
    ],
    methods: ["GET", "POST"]
  }
});

const players = {};
// (No file-based score store: JSONBin via scoreStore.js is the
// only store.)

// Save on shutdown — await the flush before exiting, so a deploy
// restart (Render sends SIGTERM) doesn't lose the latest scores.
// The 'exit' handler below can't await, so it stays a best-effort
// no-op for async saves; SIGINT/SIGTERM are the real flush paths.
// shutdownFlushDone keeps the 'exit' handler from firing a second,
// redundant PUT as the process dies — the signal flush already saved,
// and an async save started during 'exit' could never complete
// anyway (the process exits right after the listeners run).
let shutdownFlushDone = false;
process.on('SIGINT', () => {
  shutdownFlushDone = true;
  scoreStore.flush().finally(() => process.exit(0));
});
process.on('SIGTERM', () => {
  shutdownFlushDone = true;
  scoreStore.flush().finally(() => process.exit(0));
});
process.on('exit', () => {
  if (!shutdownFlushDone) scoreStore.flush();
});

const getScores = () => scoreStore.getScores();

// Item 2/5 — the host for a level is its LONGEST-PRESENT player:
// the earliest server-stamped scene-entry time among players whose
// stored data.scene matches, socket id breaking ties. Every client
// runs the same rule on the same stamps (see NetworkManager
// getHostId), so all elect the same host with no extra coordination.
// A player with no stamp yet sorts newest. Returns null when nobody
// is in that level.
//
// Item 3 — server failover: a stamp host that broadcast enemy state
// and then went silent for HOST_SILENCE_MS is skipped, so the
// next-longest-present player becomes the effective host (the three
// host gates below all read this function). A player with no
// lastStateAt has never broadcast as host, so it is never skipped
// for silence.
//
// Failover hold (mirrors the client's hysteresis in NetworkManager,
// same constants and rationale): once a failover has taken effect,
// the failover host keeps authority for HOST_HOLD_MS even if the
// stamp host resumes sending — 10s covers a brief backgrounding
// (check a notification, switch apps) plus the socket's reconnect
// time, while a host that never comes back is simply never
// retaken. After the hold, the stamp host retakes only after
// HOST_RETAKE_MS of STEADY packets (~24 at 12Hz, proving the tab's
// timers are actually running again rather than a single burst
// flushed when a throttled tab wakes), with any gap over
// HOST_STREAK_GAP_MS restarting the streak. Without the hold, a
// resumed host retook on its first packet — lastStateAt is stamped
// BEFORE the host check in enemyStateRequest (so a resumed host can
// re-register as alive instead of staying stale-skipped forever) —
// while the clients still held the failover host for 10s, leaving
// up to ~12s with no enemy state applied anywhere.
// Slow retake (mirrors NetworkManager): a resumed stamp host
// gapping 1-3s under load never completes the steady streak, so
// dual-host persisted indefinitely; after the hold it also
// retakes once continuously non-silent (no gap over
// HOST_SILENCE_MS) for HOST_RETAKE_SLOW_MS with a packet just in.
const HOST_SILENCE_MS = 3000;
const HOST_HOLD_MS = 10000;
const HOST_RETAKE_MS = 2000;
const HOST_STREAK_GAP_MS = 1000;
const HOST_RETAKE_SLOW_MS = 15000;
// Per-scene failover-hold state, keyed by sceneKey:
// { stampHost, failoverAt, streakStart, aliveSince, lastStampPacketAt }.
// stampHost is the stamp host this record belongs to: when the stamp
// host changes (the old one disconnected), the record resets, so a
// departed host's liveness can never gate the new election.
const hostFailover = Object.create(null);

// The stamp host: earliest-entered player in the scene, ignoring
// silence. The effective host (getLevelHostId) may differ while a
// failover hold is running.
function getStampHostId(sceneKey) {
  let host = null;
  let hostEnteredAt = Infinity;
  for (const [id, rec] of Object.entries(players)) {
    if (rec.data?.scene !== sceneKey) continue;
    const enteredAt = Number.isFinite(rec.data?.enteredAt) ? rec.data.enteredAt : Infinity;
    if (enteredAt < hostEnteredAt || (enteredAt === hostEnteredAt && (host === null || id < host))) {
      host = id;
      hostEnteredAt = enteredAt;
    }
  }
  return host;
}

function getLevelHostId(sceneKey) {
  const now = Date.now();
  const stampHost = getStampHostId(sceneKey);
  if (!stampHost) {
    delete hostFailover[sceneKey];
    return null;
  }
  // Failover already in progress for THIS stamp host: the hold and
  // the retake streak govern alone. lastStateAt must NOT be read
  // here — enemyStateRequest stamps it BEFORE the host check (so a
  // resumed host can re-register as alive), so a freshness read
  // would always say "fresh" for the packet under test and the hold
  // would never hold.
  const state = hostFailover[sceneKey];
  if (state && state.stampHost === stampHost) {
    const failoverHost = getNextHostId(sceneKey, stampHost);
    if (!failoverHost) {
      delete hostFailover[sceneKey];
      return stampHost; // alone now: nobody else to hold for
    }
    if (!state.failoverAt) state.failoverAt = now;
    // In failover: hold the new host for HOST_HOLD_MS even if the
    // stamp host resumes sending.
    if (now - state.failoverAt < HOST_HOLD_MS) return failoverHost;
    // After the hold, yield back only on sustained stamp-host
    // liveness — steady packets for HOST_RETAKE_MS with no gap over
    // HOST_STREAK_GAP_MS, or the slow path (never silent for
    // HOST_RETAKE_SLOW_MS, packet just in). The streak/alive clocks
    // are maintained in enemyStateRequest, before the host check,
    // so a held-out stamp host still accrues them while its
    // packets are dropped.
    if (state.lastStampPacketAt !== null
      && now - state.lastStampPacketAt <= HOST_STREAK_GAP_MS
      && ((state.streakStart !== null
        && now - state.streakStart >= HOST_RETAKE_MS)
        || (state.aliveSince !== null
          && state.aliveSince !== undefined
          && now - state.aliveSince >= HOST_RETAKE_SLOW_MS))) {
      delete hostFailover[sceneKey];
      return stampHost;
    }
    return failoverHost;
  }
  // No failover in progress: a fresh stamp host is the host, and a
  // silent one hands over (starting the hold clock).
  const stampRec = players[stampHost];
  const stampFresh = !Number.isFinite(stampRec?.lastStateAt)
    || now - stampRec.lastStateAt <= HOST_SILENCE_MS;
  if (stampFresh) {
    delete hostFailover[sceneKey];
    return stampHost;
  }
  const failoverHost = getNextHostId(sceneKey, stampHost);
  if (!failoverHost) return stampHost; // alone: nobody else to fail over to
  hostFailover[sceneKey] = {
    stampHost, failoverAt: now, streakStart: null, aliveSince: null,
    lastStampPacketAt: null,
  };
  return failoverHost;
}

// Next-longest-present player in the scene after the given host
// (the failover candidate), or null when there is none.
function getNextHostId(sceneKey, excludeId) {
  const now = Date.now();
  let host = null;
  let hostEnteredAt = Infinity;
  for (const [id, rec] of Object.entries(players)) {
    if (id === excludeId || rec.data?.scene !== sceneKey) continue;
    // Review fix for 77a17a23 (3+ players): skip candidates that have
    // gone silent. A backgrounded tab that hasn't sent state in over
    // HOST_SILENCE_MS is not alive to host — electing it would hand
    // authority to a dead tab while a live player waits. A player with
    // no lastStateAt yet (just joined, first packet imminent) is never
    // skipped for silence, same as the stamp-host check above.
    if (Number.isFinite(rec.lastStateAt)
      && now - rec.lastStateAt > HOST_SILENCE_MS) continue;
    const enteredAt = Number.isFinite(rec.data?.enteredAt) ? rec.data.enteredAt : Infinity;
    if (enteredAt < hostEnteredAt || (enteredAt === hostEnteredAt && (host === null || id < host))) {
      host = id;
      hostEnteredAt = enteredAt;
    }
  }
  return host;
}

// Item 5 — one socket.io room per level. Level-scoped events
// (enemy state / hits / shots) only reach players in the same level.
const levelRoom = (sceneKey) => `level:${sceneKey}`;

// Item 5 — per-socket rate caps. A burst budget per 1s window; over
// the cap the packet is dropped silently (never an error, never a
// disconnect — a laggy host just loses a tick). Budgets sit above
// the honest rates with headroom: the host broadcasts enemy state
// ~12/s, hits and shots are discrete per attack, player state is
// throttled client-side to one packet per 15ms (~66/s), the sync
// heartbeat is ~2/s, chat/name/voice are human-paced. The legacy
// handlers joined the table in the 2fa2d04 addendum (2026-12-03):
// every broadcast relay is now bounded, so no single socket can
// flood the room through an uncapped event.
const RATE_LIMITS = {
  enemyStateRequest: 30,
  enemyHitRequest: 40,
  puzzleInteractRequest: 40,
  enemyShotRequest: 30,
  // A legit client submits at most one score per finish; 5/s leaves
  // headroom for a fast double-finish while a spammer's flood is
  // dropped after the first five.
  highScoreRequest: 5,
  playerSyncRequest: 10,
  playerStateRequest: 100,
  playerName: 5,
  // Gold-pickup bursts emit per coin; 10/s dropped honest updates.
  playerLevel: 30,
  updateHealth: 30,
  playerchatRequest: 5,
  shurikanthrow: 30,
  signal: 100,
  'join-voice': 5,
  pvpDamageRequest: 40,
  attackRequest: 40,
  reviveRequest: 10,
  pvpKillRequest: 10,
  spawnCardRequest: 10,
  globalChatMessageRequest: 5,
  // Arena ready-up/breakdown packets are human-paced (a toggle,
  // a launch, one card per fight); 20/s is generous headroom.
  arenaRequest: 20,
};
const RATE_WINDOW_MS = 1000;
function checkRate(socket, event) {
  const now = Date.now();
  socket._rate = socket._rate || {};
  const slot = socket._rate[event];
  if (!slot || now - slot.windowStart >= RATE_WINDOW_MS) {
    socket._rate[event] = { windowStart: now, count: 1 };
    return true;
  }
  slot.count += 1;
  return slot.count <= RATE_LIMITS[event];
}

// Handle socket connections
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.emit('highScoreUpdate', getScores());

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    delete players[socket.id];
    socket.broadcast.emit('playerLeft', { id: socket.id });
  });

  socket.on('playerSyncRequest', (payload) => {
    if (!checkRate(socket, 'playerSyncRequest')) return;
    const data = payload?.data;
    // Item 1 — drop the packet unless data is an object with a
    // string scene. A null/missing data used to store
    // `data: undefined`, and the next playerStateRequest /
    // playerName / playerLevel then threw reading `.location` /
    // `.name` / `.power` off undefined and killed the process.
    // The scene string is capped too: it becomes a room name and is
    // stored + re-broadcast opaquely.
    if (!data || typeof data !== 'object' || typeof data.scene !== 'string'
      || data.scene.length > 64) return;
    // Default the location so the handlers below can always write
    // data.location.x/y (a sync without one used to crash them).
    if (!data.location || typeof data.location !== 'object') {
      data.location = { x: 0, y: 0 };
    } else {
      if (!Number.isFinite(data.location.x)) data.location.x = 0;
      if (!Number.isFinite(data.location.y)) data.location.y = 0;
    }
    const prev = players[socket.id];
    const isNew = !prev;
    const newScene = data && typeof data.scene === 'string' ? data.scene : null;
    // Item 2 — scene-entry stamp, server clock. A new stamp only
    // when the scene actually changed (or on first sync); a re-sync
    // in the same scene keeps the old one, so a brief reconnect does
    // not lose host seniority. Item 4 — a multiplayer restart
    // (payload.restart, sent by a dying host) re-stamps too: the
    // restarting player becomes newest, so the OTHER player in the
    // level becomes longest-present and takes over as host with its
    // live enemy state — dead enemies stay dead, living ones keep
    // their HP — instead of the fresh scene resetting the level.
    // restart carries a client-generated token (not just `true`):
    // the token is echoed in the ack below, so only the ack for
    // THAT sync clears the client's broadcast suppression — an
    // in-flight ack for an ordinary pre-restart sync used to clear
    // it and let one full-HP broadcast tick out before the handover
    // landed.
    // A disconnect deletes the record, so
    // a player who leaves and comes back is stamped fresh (newest).
    // The stamp is written INTO the stored data object, so it rides
    // the existing broadcasts (existingPlayers / playerJoined /
    // playerSyncUpdate) with no client change — the server stores
    // data opaquely and re-broadcasts it as-is. Client clocks are
    // never compared: every stamp comes from this one clock, so
    // every client elects the same host.
    const sceneChanged = !prev || prev.data?.scene !== newScene;
    const isRestart = typeof payload.restart === 'string'
      && payload.restart.length > 0 && payload.restart.length <= 64;
    const sceneEnteredAt = (sceneChanged || isRestart) ? Date.now() : (prev.sceneEnteredAt ?? Date.now());
    // Item 3 — carry lastStateAt across the record rebuild: the
    // sync arrives every ~500ms and would otherwise wipe the stamp
    // the failover check reads, so a silent host would never age
    // out while its ghost sync kept flowing.
    players[socket.id] = { data, lastPing: Date.now(), sceneEnteredAt, lastStateAt: prev?.lastStateAt, downed: prev?.downed, health: prev?.health };
    if (data && typeof data === 'object') data.enteredAt = sceneEnteredAt;

    // Item 5 — one room per level, joined on sync: the room follows
    // the player's current scene, so level-scoped events only reach
    // players in the same level.
    const newRoom = newScene ? levelRoom(newScene) : null;
    if (prev?.room && prev.room !== newRoom) socket.leave(prev.room);
    if (newRoom && prev?.room !== newRoom) socket.join(newRoom);
    players[socket.id].room = newRoom;

    if (isNew) {
      socket.broadcast.emit('playerJoined', { id: socket.id, data });
      const existing = Object.entries(players).map(([id, rec]) => ({ id, ...rec }));
      socket.emit('existingPlayers', existing);
    } else {
      socket.broadcast.emit('playerSyncUpdate', { id: socket.id, data });
    }
    // Item 2 — ack the sender with its own stamp. A client never
    // sees its own data in a broadcast, so without this it could
    // not compare its entry time against the other players'. A
    // restart sync's token rides back in the ack, so the client can
    // match it to the sync it sent.
    socket.emit('playerSyncAck', isRestart
      ? { enteredAt: sceneEnteredAt, restart: payload.restart }
      : { enteredAt: sceneEnteredAt });
  });

  socket.on('pingCheck', () => {
    if (players[socket.id]) {
      players[socket.id].lastPing = Date.now();
    }
  });

  socket.on('playerStateRequest', (state) => {
    if (!checkRate(socket, 'playerStateRequest')) return;
    if (!state || typeof state !== 'object') return;
    // Finite position or drop: a NaN/Infinity here would be stored
    // into the record and re-broadcast to every ghost.
    if (!Number.isFinite(state.x) || !Number.isFinite(state.y)) return;
    const rec = players[socket.id];
    // Item 1 — the record's data can be missing (a sync with no
    // data is dropped now, but never trust it blindly): without the
    // guard, writing .location.x off undefined killed the process.
    if (rec?.data?.location) {
      rec.data.location.x = state.x;
      rec.data.location.y = state.y;
      // B6: server-side downed flag for revive validation.
      rec.downed = state.dn === 1;
      socket.broadcast.emit('playerStateUpdate', { id: socket.id, state });
    }
  });

  socket.on('playerName', (payload) => {
    if (!checkRate(socket, 'playerName')) return;
    if (!payload || typeof payload !== 'object') return;
    const { text, color } = payload;
    // Caps match the client inputs (name maxlength 64); the pair is
    // stored and re-broadcast, so unbounded strings amplify.
    if (typeof text !== 'string' || text.length > 64) return;
    if (typeof color !== 'string' || color.length > 32) return;
    const rec = players[socket.id];
    if (rec?.data) {
      rec.data.name = { text, color };
      socket.broadcast.emit('playerNamed', { id: socket.id, text, color });
    }
  });

  socket.on('playerLevel', (payload) => {
    if (!checkRate(socket, 'playerLevel')) return;
    if (!payload || typeof payload !== 'object') return;
    const { money, auraLevel } = payload;
    if (!Number.isFinite(money) || !Number.isFinite(auraLevel)) return;
    const rec = players[socket.id];
    if (rec?.data) {
      rec.data.power = { money, auraLevel };
      socket.broadcast.emit('playerLeveled', { id: socket.id, money, auraLevel });
    }
  });

  socket.on('updateHealth', (health, max) => {
    if (!checkRate(socket, 'updateHealth')) return;
    if (!Number.isFinite(health) || !Number.isFinite(max)) return;
    if (players[socket.id]) {
      players[socket.id].health = health;
      socket.broadcast.emit('updateHealthUpdate', { id: socket.id, health, max });
    }
  });

  socket.on('playerchatRequest', (message) => {
    if (!checkRate(socket, 'playerchatRequest')) return;
    // Cap matches the chat input's maxlength (200).
    if (typeof message !== 'string' || message.length > 200) return;
    if (players[socket.id]) {
      socket.broadcast.emit('playerchatUpdate', { id: socket.id, message });
    }
  });

  socket.on('shurikanthrow', (shotInfo) => {
    if (!checkRate(socket, 'shurikanthrow')) return;
    if (!shotInfo || typeof shotInfo !== 'object') return;
    // Array caps only — deep validation lives on the receiving
    // client, same as attackRequest; the server just refuses to
    // relay an unbounded payload.
    if (shotInfo.extras !== undefined
      && (!Array.isArray(shotInfo.extras) || shotInfo.extras.length > 16)) return;
    // targets is a COUNT (initialTargets, 1-3), not an array — the
    // array check here dropped every honest throw.
    if (shotInfo.targets !== undefined
      && (!Number.isInteger(shotInfo.targets)
        || shotInfo.targets < 1 || shotInfo.targets > 3)) return;
    if (players[socket.id]) {
      socket.broadcast.emit('shurikanthrown', { id: socket.id, shotInfo });
    }
  });

  // Part 1 of multiplayer combat sync: generic attack visuals.
  // Client emits attackRequest {kind, ...params}; the server only checks
  // the kind is allowlisted and the payload is an object, then broadcasts
  // attackUpdate {id, kind, ...params}. Deep validation (finite numbers,
  // capped arrays) lives on the receiving client — a malformed packet is
  // dropped there and can never throw or corrupt state. Known fields per
  // kind are picked so arbitrary junk from a client is not forwarded.
  const ATTACK_FIELDS = {
    sword: ['start', 'direction', 'angle', 'wave'],
    whip: ['start', 'direction', 'angle'],
    darkorb: ['start', 'velocity'],
    darkorbState: ['x', 'y', 's', 'd'],
    aurazap: ['target'],
    prismCharge: ['start', 'direction', 'c'],
    prismBeam: ['beams', 'c'],
    chakram: ['start', 'throws', 'maxBounces'],
    voltaiccoil: ['start', 'direction'],
    voltaicAnchor: ['anchorId', 'x', 'y', 'netId', 'durMs'],
    voltaicArc: ['anchorId', 'from', 'to'],
    voltaicPulse: ['anchorId', 'from', 'to'],
    voltaicExpire: ['anchorId', 'reason'],
    echomortar: ['start', 'velocity', 'maxBounces', 'radius'],
    echomortarBoom: ['x', 'y', 'radius', 'rings'],
    cinderscatter: ['start', 'dirs'],
    snarebloom: ['snareId', 'x', 'y', 'radius', 'triggerRadius'],
    snarebloomBloom: ['snareId', 'x', 'y', 'radius'],
    snarebloomExpire: ['snareId', 'reason'],
    galefan: ['start', 'direction', 'heat', 'range',
      'halfAngle'],
    galefanEnd: ['overheated'],
    moonhalo: ['haloId', 'angle', 'radius', 'moons',
      'durMs'],
    moonhaloExpire: ['haloId', 'reason'],
    lanternsentry: ['sentryId', 'x', 'y', 'radius', 'durMs'],
    lanternsentryShot: ['from', 'to'],
    lanternsentryExpire: ['sentryId', 'reason'],
    chimebell: ['chimeId', 'x', 'y', 'radius', 'durMs'],
    chimebellExpire: ['chimeId', 'reason'],
    staticnet: ['netId', 'x', 'y', 'radius', 'durMs'],
    staticnetExpire: ['netId', 'reason'],
    echolance: ['lanceId', 'from', 'to', 'durMs'],
    echolanceExpire: ['lanceId', 'reason'],
    spoolthread: ['to'],
    spoolthreadEnd: [],
    starlingLock: ['marks'],
    starlingVolley: ['shards'],
  };

  // Milestone A fix 10: the newer weapon payloads (Voltaic
  // Coil, Echo Mortar, Cinder Scatter, Snare Bloom, Gale
  // Fan, Moon Halo, Lantern Sentry, Starling Volley) are
  // validated + clamped server-side, mirroring the receiving
  // client's caps in NetworkManager.js, instead of relaying
  // unbounded arrays/strings/numbers to every guest. Returns
  // a sanitized payload, or null to drop. Older kinds keep
  // the field-pick path below.
  const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const atkPoint = (p, bound = 20000) => (p
    && typeof p === 'object'
    && Number.isFinite(p.x) && Number.isFinite(p.y)
    ? { x: clampNum(p.x, -bound, bound),
        y: clampNum(p.y, -bound, bound) } : null);
  const atkId = (v) => Number.isInteger(v) && v >= 0
    && v <= 0x7fffffff;
  const validateNewAttack = (payload) => {
    const p = payload;
    switch (p.kind) {
      case 'voltaiccoil': {
        const start = atkPoint(p.start);
        const direction = atkPoint(p.direction, 3000);
        return start && direction
          ? { kind: p.kind, start, direction } : null;
      }
      case 'voltaicAnchor': {
        if (!atkId(p.anchorId) || !Number.isFinite(p.x)
          || !Number.isFinite(p.y) || !Number.isFinite(p.durMs)
          || !(p.netId === null
            || (typeof p.netId === 'string'
              && p.netId.length <= 64))) return null;
        return { kind: p.kind, anchorId: p.anchorId,
          x: clampNum(p.x, -20000, 20000),
          y: clampNum(p.y, -20000, 20000),
          netId: p.netId,
          durMs: clampNum(p.durMs, 100, 10000) };
      }
      case 'voltaicArc':
      case 'voltaicPulse': {
        const from = atkPoint(p.from);
        if (!atkId(p.anchorId) || !from
          || !Array.isArray(p.to)) return null;
        const to = p.to.slice(0, 4).map((pt) => atkPoint(pt));
        if (to.some((pt) => !pt)) return null;
        return { kind: p.kind, anchorId: p.anchorId, from, to };
      }
      case 'voltaicExpire': {
        const reasons = ['moved', 'unequip', 'died', 'expired'];
        return atkId(p.anchorId) && reasons.includes(p.reason)
          ? { kind: p.kind, anchorId: p.anchorId,
              reason: p.reason } : null;
      }
      case 'echomortar': {
        const start = atkPoint(p.start);
        const velocity = atkPoint(p.velocity, 3000);
        if (!start || !velocity
          || !Number.isInteger(p.maxBounces)
          || !Number.isFinite(p.radius)) return null;
        return { kind: p.kind, start, velocity,
          maxBounces: clampNum(p.maxBounces, 0, 5),
          radius: clampNum(p.radius, 40, 320) };
      }
      case 'echomortarBoom': {
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)
          || !Number.isFinite(p.radius)
          || !Number.isInteger(p.rings)) return null;
        return { kind: p.kind,
          x: clampNum(p.x, -20000, 20000),
          y: clampNum(p.y, -20000, 20000),
          radius: clampNum(p.radius, 40, 320),
          rings: clampNum(p.rings, 1, 3) };
      }
      case 'cinderscatter': {
        const start = atkPoint(p.start);
        if (!start || !Array.isArray(p.dirs)
          || p.dirs.length < 1) return null;
        const dirs = p.dirs.slice(0, 10)
          .map((d) => atkPoint(d, 3000));
        if (dirs.some((d) => !d)) return null;
        return { kind: p.kind, start, dirs };
      }
      case 'snarebloom': {
        if (!atkId(p.snareId) || !Number.isFinite(p.x)
          || !Number.isFinite(p.y) || !Number.isFinite(p.radius)
          || !Number.isFinite(p.triggerRadius)) return null;
        return { kind: p.kind, snareId: p.snareId,
          x: clampNum(p.x, -20000, 20000),
          y: clampNum(p.y, -20000, 20000),
          radius: clampNum(p.radius, 40, 260),
          triggerRadius: clampNum(p.triggerRadius, 20, 220) };
      }
      case 'snarebloomBloom': {
        if (!atkId(p.snareId) || !Number.isFinite(p.x)
          || !Number.isFinite(p.y)
          || !Number.isFinite(p.radius)) return null;
        return { kind: p.kind, snareId: p.snareId,
          x: clampNum(p.x, -20000, 20000),
          y: clampNum(p.y, -20000, 20000),
          radius: clampNum(p.radius, 40, 260) };
      }
      case 'snarebloomExpire': {
        const reasons = ['bloom', 'expired', 'replaced',
          'unequip'];
        return atkId(p.snareId) && reasons.includes(p.reason)
          ? { kind: p.kind, snareId: p.snareId,
              reason: p.reason } : null;
      }
      case 'galefan': {
        const start = atkPoint(p.start);
        const direction = atkPoint(p.direction, 3000);
        if (!start || !direction
          || !Number.isFinite(p.heat)
          || !Number.isFinite(p.range)
          || !Number.isFinite(p.halfAngle)) return null;
        return { kind: p.kind, start, direction,
          heat: clampNum(p.heat, 0, 100),
          range: clampNum(p.range, 80, 420),
          halfAngle: clampNum(p.halfAngle, 0.1, 0.9) };
      }
      case 'galefanEnd': {
        return typeof p.overheated === 'boolean'
          ? { kind: p.kind, overheated: p.overheated }
          : null;
      }
      case 'moonhalo': {
        if (!atkId(p.haloId) || !Number.isFinite(p.angle)
          || !Number.isFinite(p.radius)
          || !Number.isInteger(p.moons)
          || !Number.isFinite(p.durMs)) return null;
        return { kind: p.kind, haloId: p.haloId,
          angle: clampNum(p.angle, -100, 100),
          radius: clampNum(p.radius, 40, 260),
          moons: clampNum(p.moons, 1, 4),
          durMs: clampNum(p.durMs, 100, 15000) };
      }
      case 'moonhaloExpire': {
        const reasons = ['expired', 'unequip', 'died', 'downed', 'stunned'];
        return atkId(p.haloId) && reasons.includes(p.reason)
          ? { kind: p.kind, haloId: p.haloId,
              reason: p.reason }
          : null;
      }
      case 'lanternsentry': {
        if (!atkId(p.sentryId) || !Number.isFinite(p.x)
          || !Number.isFinite(p.y)
          || !Number.isFinite(p.radius)
          || !Number.isFinite(p.durMs)) return null;
        return { kind: p.kind, sentryId: p.sentryId,
          x: clampNum(p.x, -20000, 20000),
          y: clampNum(p.y, -20000, 20000),
          radius: clampNum(p.radius, 80, 520),
          durMs: clampNum(p.durMs, 100, 20000) };
      }
      case 'lanternsentryShot': {
        const from = atkPoint(p.from);
        const to = atkPoint(p.to);
        return from && to
          ? { kind: p.kind, from, to } : null;
      }
      case 'lanternsentryExpire': {
        const reasons = ['expired', 'unequip', 'died', 'downed', 'stunned'];
        return atkId(p.sentryId) && reasons.includes(p.reason)
          ? { kind: p.kind, sentryId: p.sentryId,
              reason: p.reason }
          : null;
      }
      case 'chimebell': {
        if (!atkId(p.chimeId) || !Number.isFinite(p.x)
          || !Number.isFinite(p.y)
          || !Number.isFinite(p.radius)
          || !Number.isFinite(p.durMs)) return null;
        return { kind: p.kind, chimeId: p.chimeId,
          x: clampNum(p.x, -20000, 20000),
          y: clampNum(p.y, -20000, 20000),
          radius: clampNum(p.radius, 80, 420),
          durMs: clampNum(p.durMs, 100, 3000) };
      }
      case 'chimebellExpire': {
        const reasons = ['expired', 'unequip', 'died',
          'downed', 'stunned'];
        return atkId(p.chimeId) && reasons.includes(p.reason)
          ? { kind: p.kind, chimeId: p.chimeId,
              reason: p.reason }
          : null;
      }
      case 'staticnet': {
        if (!atkId(p.netId) || !Number.isFinite(p.x)
          || !Number.isFinite(p.y)
          || !Number.isFinite(p.radius)
          || !Number.isFinite(p.durMs)) return null;
        return { kind: p.kind, netId: p.netId,
          x: clampNum(p.x, -20000, 20000),
          y: clampNum(p.y, -20000, 20000),
          radius: clampNum(p.radius, 60, 320),
          durMs: clampNum(p.durMs, 100, 8000) };
      }
      case 'staticnetExpire': {
        const reasons = ['expired', 'unequip', 'died',
          'downed', 'stunned'];
        return atkId(p.netId) && reasons.includes(p.reason)
          ? { kind: p.kind, netId: p.netId,
              reason: p.reason }
          : null;
      }
      case 'echolance': {
        const from = atkPoint(p.from);
        const to = atkPoint(p.to);
        if (!atkId(p.lanceId) || !from || !to
          || !Number.isFinite(p.durMs)) return null;
        return { kind: p.kind, lanceId: p.lanceId, from, to,
          durMs: clampNum(p.durMs, 100, 3000) };
      }
      case 'echolanceExpire': {
        const reasons = ['expired', 'unequip', 'died',
          'downed', 'stunned'];
        return atkId(p.lanceId) && reasons.includes(p.reason)
          ? { kind: p.kind, lanceId: p.lanceId,
              reason: p.reason }
          : null;
      }
      case 'spoolthread': {
        if (p.to === null) return { kind: p.kind, to: null };
        const to = atkPoint(p.to);
        return to ? { kind: p.kind, to } : null;
      }
      case 'spoolthreadEnd': {
        return { kind: p.kind };
      }
      case 'starlingLock': {
        if (!Array.isArray(p.marks)) return null;
        const marks = p.marks.slice(0, 5)
          .map((m) => atkPoint(m));
        if (marks.some((m) => !m)) return null;
        return { kind: p.kind, marks };
      }
      case 'starlingVolley': {
        if (!Array.isArray(p.shards)
          || p.shards.length < 1) return null;
        const shards = p.shards.slice(0, 5).map((sh) => {
          const from = sh && atkPoint(sh.from);
          const to = sh && atkPoint(sh.to);
          return from && to ? { from, to } : null;
        });
        if (shards.some((sh) => !sh)) return null;
        return { kind: p.kind, shards };
      }
      default:
        return undefined; // not a new kind: field-pick path
    }
  };

  socket.on('attackRequest', (payload) => {
    if (!checkRate(socket, 'attackRequest')) return;
    if (!players[socket.id]) return;
    if (!payload || typeof payload !== 'object') return;
    // Prototype-free lookup: ATTACK_FIELDS is a plain object, so a
    // kind of "__proto__"/"constructor"/"toString" would resolve to
    // Object.prototype (truthy) and `for...of` over it would throw.
    if (typeof payload.kind !== 'string'
      || !Object.hasOwn(ATTACK_FIELDS, payload.kind)) return;
    const sanitized = validateNewAttack(payload);
    if (sanitized === null) return;
    if (sanitized) {
      socket.broadcast.emit('attackUpdate',
        { id: socket.id, ...sanitized });
      return;
    }
    const fields = ATTACK_FIELDS[payload.kind];
    const validated = { kind: payload.kind };
    for (const field of fields) {
      if (field in payload) validated[field] = payload[field];
    }
    socket.broadcast.emit('attackUpdate', { id: socket.id, ...validated });
  });

  // Part 2 of multiplayer combat sync: host-authoritative enemies.
  // Same pattern as attackRequest (players[socket.id] guard,
  // XRequest in → XUpdate broadcast out). The server only checks the
  // outer shape and picks known fields — deep validation (finite
  // numbers, capped arrays, allowlisted types, per-hit damage cap)
  // lives on the receiving client, and only the elected host applies
  // hits. A malformed packet is dropped here or there and can never
  // throw or corrupt state.
  //
  // enemyStateRequest { sceneKey, full, enemies: [{ netId, type, x,
  // y, vx, vy, hp, alive, dir, flip, solid?, shieldDown?, tele? }] } —
  // batched host broadcast, ~12Hz,
  // delta-compressed by the host, full snapshot ~1s. Item 5: the
  // sender must be in the level it claims AND be that level's host
  // (longest-present rule, same as the clients elect), the packet is
  // rate-capped, every field is type/range-checked, and the broadcast
  // goes to the level room only — never global, never from a
  // non-host. Deep validation (allowlisted types, capped arrays)
  // still lives on the receiving client.
  // Enemy types allowed to carry constructs rows (see below).
  const CONSTRUCT_TYPES = new Set(['boss4', 'boss5', 'boss6', 'boss7', 'boss8',
    'boss9', 'boss10', 'boss11', 'boss12', 'boss13', 'boss14', 'percher',
    'boss15', 'serpent', 'boss16', 'bellcrab', 'boss17', 'strider', 'boss18', 'spool', 'boss19', 'cinder', 'boss20', 'tick', 'boss21', 'gloam', 'boss22', 'clapper', 'boss23', 'mirrorling', 'boss24', 'latch', 'boss25', 'boss26', 'boss27', 'boss28', 'boss29', 'boss30', 'boss31', 'boss32', 'boss33', 'boss34', 'boss35', 'boss36', 'boss37', 'boss38', 'boss39', 'boss40', 'boss41', 'boss42', 'boss43', 'boss44', 'boss45', 'kite', 'anvil', 'metronome', 'prism', 'urchin', 'gimbal', 'plumb', 'trestle', 'abacus', 'pennant', 'sluice', 'trowel', 'kiln', 'bellows', 'quill', 'cistern', 'moth', 'funnel', 'sickle', 'beacon', 'cart']);
  // Highest row state per type (default 0-2); mirrors NetworkManager.
  const CONSTRUCT_MAX_STATE = { boss7: 3, boss9: 1, boss10: 5, boss11: 6, boss12: 4, boss13: 8, boss14: 3, boss15: 1, boss16: 1, boss17: 1, boss18: 1, boss19: 1, boss20: 7, boss21: 1, tick: 4, gloam: 2, boss22: 1, clapper: 4, boss23: 1, mirrorling: 2, boss24: 1, latch: 2, boss25: 1, boss26: 1, boss27: 1, boss28: 1, boss29: 1, boss30: 1, boss31: 1, boss32: 1, boss33: 1, boss34: 1, boss35: 1, boss36: 1, boss37: 1, boss38: 1, boss39: 1, boss40: 1, boss41: 1, boss42: 1, boss43: 1, boss44: 1, boss45: 1, kite: 2, anvil: 2, metronome: 2, prism: 2, urchin: 2, gimbal: 2, plumb: 2, trestle: 2, abacus: 2, pennant: 2, sluice: 2, trowel: 2, kiln: 2, bellows: 2, quill: 2, cistern: 2, moth: 2, funnel: 2, sickle: 2, beacon: 2, cart: 2 };
  const ENEMY_STATE_FIELDS = ['netId', 'type', 'x', 'y', 'vx', 'vy', 'hp', 'alive',
    'dir', 'flip', 'solid', 'shieldDown', 'tele', 'constructs', 'surge', 'despawn'];
  // Encounter-module snapshot (puzzle row field m, Milestone B):
  // host-authoritative co-op/boss module view for guests. Deep
  // allowlist + clamps here; the receiving client sanitizes
  // again (sanitizeCoopSnapshot / sanitizeBossModuleSnapshot)
  // and renders strings as text only. Unknown keys/fields are
  // stripped, malformed snapshots dropped (the row still flows).
  const MODULE_KEYS = new Set(['twinBells', 'crossfirePlates',
    'lanternEscort', 'dividedChoir', 'torchRelay',
    'wardSiege', 'mirrorHunt', 'signalPlates', 'vaultRelay', 'seesawPlates', 'emberRelay',
    'beaconPlates', 'shadowRelay',
    'boss']);
  const MODULE_ROLE_KEYS = new Set(['west', 'east', 'escort',
    'guard', 'warden', 'hunter']);
  const clampModuleNum = (v, max) => (Number.isFinite(v)
    ? Math.max(0, Math.min(max, v)) : 0);
  const cleanText = (v, max) => (typeof v === 'string'
    ? v.replace(/[<>]/g, '').slice(0, max) : '');
  const cleanId = (v) => (typeof v === 'string'
    ? v.replace(/[^A-Za-z0-9:_-]/g, '').slice(0, 64) : null);
  function validateModuleSnapshot(m) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
    if (!MODULE_KEYS.has(m.key)) return null;
    const out = {
      key: m.key,
      phase: ['active', 'success', 'failed'].includes(m.phase)
        ? m.phase : 'active',
      objective: cleanText(m.objective, 120),
      message: cleanText(m.message, 80),
      messageSeq: Math.floor(clampModuleNum(m.messageSeq, 1e9)),
    };
    if (m.key === 'boss') {
      out.boss = typeof m.boss === 'string'
        && /^[a-z][a-z0-9]{0,15}$/.test(m.boss) ? m.boss : 'miniboss';
      out.bossHpFrac = clampModuleNum(m.bossHpFrac, 1);
      return out;
    }
    out.coop = m.coop === true;
    out.scaled = m.scaled === true;
    out.round = Math.max(1, Math.floor(clampModuleNum(m.round, 99)));
    out.rounds = Math.max(1, Math.floor(clampModuleNum(m.rounds, 99)));
    out.timerMs = clampModuleNum(m.timerMs, 3600000);
    out.windowMs = m.windowMs == null
      ? null : clampModuleNum(m.windowMs, 3600000);
    out.shielded = m.shielded === true;
    out.lit = ['west', 'east'].includes(m.lit) ? m.lit : null;
    out.charge = clampModuleNum(m.charge, 100);
    out.progress = clampModuleNum(m.progress, 1);
    out.seq = Math.floor(clampModuleNum(m.seq, 1e9));
    const role = (r, fallback) => (MODULE_ROLE_KEYS.has(r)
      ? r : fallback);
    out.roles = {
      host: role(m.roles?.host, 'west'),
      guest: role(m.roles?.guest, 'east'),
    };
    out.targets = (Array.isArray(m.targets) ? m.targets : [])
      .slice(0, 4).map((t) => ({
        slot: t?.slot === 'east' ? 'east' : 'west',
        role: role(t?.role, 'west'),
        label: cleanText(t?.label, 32),
        x: clampModuleNum(t?.x, 20000), y: clampModuleNum(t?.y, 20000),
        alive: t?.alive === true, pending: t?.pending === true,
        hpFrac: clampModuleNum(t?.hpFrac, 1),
        netId: cleanId(t?.netId),
      }));
    out.plates = (Array.isArray(m.plates) ? m.plates : [])
      .slice(0, 4).map((pl) => ({
        role: role(pl?.role, 'west'),
        label: cleanText(pl?.label, 32),
        x: clampModuleNum(pl?.x, 20000), y: clampModuleNum(pl?.y, 20000),
        occupied: pl?.occupied === true,
        latchedMs: clampModuleNum(pl?.latchedMs, 60000),
      }));
    out.lantern = m.lantern && typeof m.lantern === 'object' ? {
      x: clampModuleNum(m.lantern.x, 20000),
      y: clampModuleNum(m.lantern.y, 20000),
      hp: clampModuleNum(m.lantern.hp, 100),
      moving: m.lantern.moving === true,
    } : null;
    out.bossAlive = m.bossAlive === true;
    out.bossHpFrac = clampModuleNum(m.bossHpFrac, 1);
    out.bossNetId = cleanId(m.bossNetId);
    out.relay = m.relay && typeof m.relay === 'object'
      && !Array.isArray(m.relay) ? {
        carrying: m.relay.carrying === true,
        carrier: MODULE_ROLE_KEYS.has(m.relay.carrier)
          ? m.relay.carrier : null,
        nextCarrier: MODULE_ROLE_KEYS.has(m.relay.nextCarrier)
          ? m.relay.nextCarrier : null,
        from: m.relay.from === 'east' ? 'east' : 'west',
        to: m.relay.to === 'west' ? 'west' : 'east',
        deliveries: Math.floor(
          clampModuleNum(m.relay.deliveries, 99)),
        needed: Math.max(1, Math.floor(
          clampModuleNum(m.relay.needed, 99))),
      } : null;
    return out;
  }
  socket.on('enemyStateRequest', (payload) => {
    if (!players[socket.id]) return;
    if (!checkRate(socket, 'enemyStateRequest')) return;
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.sceneKey !== 'string' || !payload.sceneKey || payload.sceneKey.length > 64) return;
    if (players[socket.id].data?.scene !== payload.sceneKey) return;
    // Item 3 — stamp the heartbeat on any well-formed state packet
    // from a player in this level, BEFORE the host check: a resumed
    // host re-registers as alive by sending, so it can retake
    // authority instead of staying stale-skipped forever (without
    // this, two hosts that both went quiet could never re-elect —
    // only the 10s inactivity kick would save it). Stamping here
    // cannot elect a non-host: the host check below still requires
    // earliest non-stale, and a spammer that keeps itself fresh is
    // by definition alive and broadcasting — a fine host candidate.
    players[socket.id].lastStateAt = Date.now();
    // Failover hold — retake streak: while a failover is in
    // progress for this scene, a packet from the STAMP host accrues
    // steady-liveness toward the HOST_RETAKE_MS yield-back. A gap
    // over HOST_STREAK_GAP_MS restarts the streak, so a single burst
    // flushed when a throttled tab wakes can never count as
    // sustained liveness. Maintained here, before the host check,
    // so a held-out stamp host still accrues it while its packets
    // are dropped by the hold.
    const failoverState = hostFailover[payload.sceneKey];
    if (failoverState && failoverState.stampHost === socket.id) {
      const nowMs = Date.now();
      if (failoverState.lastStampPacketAt === null
        || nowMs - failoverState.lastStampPacketAt > HOST_STREAK_GAP_MS) {
        failoverState.streakStart = nowMs;
      }
      // Slow yield-back clock: only a silence-length gap breaks it.
      if (failoverState.aliveSince === null
        || failoverState.aliveSince === undefined
        || failoverState.lastStampPacketAt === null
        || nowMs - failoverState.lastStampPacketAt > HOST_SILENCE_MS) {
        failoverState.aliveSince = nowMs;
      }
      failoverState.lastStampPacketAt = nowMs;
    }
    // Forward the stamp host's packets even during a failover hold:
    // clients record stamp-host liveness from them and drop the
    // apply while the failover host holds authority (applyEnemyState).
    // Dropping them here deadlocked the yield-back — the failover
    // client never saw the stamp host resume, so it stayed host
    // forever and the real host's state never flowed again
    // (found by tools/mp-test.mjs).
    if (getLevelHostId(payload.sceneKey) !== socket.id
      && getStampHostId(payload.sceneKey) !== socket.id) return;
    if (!Array.isArray(payload.enemies) || payload.enemies.length > 48) return;
    const enemies = [];
    for (const entry of payload.enemies) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof entry.netId !== 'string' || !entry.netId || entry.netId.length > 64) continue;
      if (typeof entry.type !== 'string' || !entry.type || entry.type.length > 32) continue;
      if (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)
        || !Number.isFinite(entry.vx) || !Number.isFinite(entry.vy)
        || !Number.isFinite(entry.hp)) continue;
      if (typeof entry.alive !== 'boolean') continue;
      const validated = {};
      for (const field of ENEMY_STATE_FIELDS) {
        if (field in entry) validated[field] = entry[field];
      }
      // Optional facing/combat-state fields: strip malformed values
      // instead of dropping the whole entry — the core state is
      // still good, and receiving clients ignore absent fields.
      if (validated.dir !== -1 && validated.dir !== 1) delete validated.dir;
      for (const field of ['flip', 'solid', 'shieldDown', 'tele', 'despawn']) {
        if (field in validated && typeof validated[field] !== 'boolean') {
          delete validated[field];
        }
      }
      // Boss constructs: [x, y, h, state] rows, capped and
      // range-checked; anything malformed is stripped (the boss entry
      // itself still flows). boss4 Architect pylons, boss5
      // Choreographer walls, boss6 Ritualist nodes (states 0-2),
      // boss7 Duelist strike areas (states 0-3), boss8 Rememberer
      // echo orbs (states 0-1), Yalo bosses 9-13: Sniper sweeps (0-1),
      // Flip ledges/lava/shadow/slam (0-5), Conductor pack (0-5),
      // Decoy afterimages/blink/slash (0-4), Reshuffler
      // slabs/seal/pads/debris (0-8).
      if ('constructs' in validated) {
        const maxState = CONSTRUCT_MAX_STATE[validated.type] ?? 2;
        if (!CONSTRUCT_TYPES.has(validated.type) || !Array.isArray(validated.constructs)) {
          delete validated.constructs;
        } else {
          const rows = [];
          for (const c of validated.constructs.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [cx, cy, ch, cs] = c;
            if (!Number.isFinite(cx) || !Number.isFinite(cy)
              || !Number.isFinite(ch)) continue;
            if (Math.abs(cx) > 100000 || Math.abs(cy) > 100000) continue;
            if (ch < 32 || ch > 640) continue;
            if (!Number.isInteger(cs) || cs < 0 || cs > maxState) continue;
            rows.push([cx, cy, ch, cs]);
          }
          validated.constructs = rows;
        }
      }
      // Surge state (Architect ground surge, Ritualist shockwave):
      // boss4/boss6-only 0/1/2, else stripped.
      if ('surge' in validated
        && ((validated.type !== 'boss4' && validated.type !== 'boss6')
          || (validated.surge !== 0 && validated.surge !== 1
            && validated.surge !== 2))) {
        delete validated.surge;
      }
      enemies.push(validated);
    }
    // Puzzle rows (host-authoritative switches/plates/doors/keys/
    // crumble floors): capped, id/kind/state checked, junk dropped.
    const puzzle = [];
    if (Array.isArray(payload.puzzle)) {
      // Module rows carry the rich snapshot (m) and a legal
      // map holds at most 4 modules: cap module rows at
      // 4/packet so a forged host cannot stuff 128 rich
      // snapshots into every ~12Hz packet. Other puzzle
      // rows keep their existing 128-row packet limit.
      let moduleRows = 0;
      for (const row of payload.puzzle.slice(0, 128)) {
        if (!row || typeof row !== 'object') continue;
        if (typeof row.id !== 'string' || row.id.length > 48
          || !/^(switch|plate|door|key|crumble|spawner|ambush|encounter|module):-?\d+:-?\d+$/.test(row.id)) continue;
        if (!row.id.startsWith(row.kind + ':')) continue;
        if (!Number.isInteger(row.state) || row.state < 0 || row.state > 2) continue;
        if (row.kind === 'module' && ++moduleRows > 4) continue;
        const out = { id: row.id, kind: row.kind, state: row.state };
        // Timed-switch remaining ms (guests mirror the countdown);
        // encounter wave index rides in t too.
        if ((row.kind === 'switch' || row.kind === 'encounter')
          && Number.isFinite(row.t)) {
          out.t = Math.max(0, Math.min(120000, Math.round(row.t)));
        }
        if (row.kind === 'module' && row.m !== undefined) {
          const m = validateModuleSnapshot(row.m);
          if (m) out.m = m;
        }
        puzzle.push(out);
      }
    }
    socket.to(levelRoom(payload.sceneKey)).emit('enemyStateUpdate', {
      id: socket.id,
      sceneKey: payload.sceneKey,
      full: payload.full === true,
      enemies,
      puzzle,
    });
  });

  // enemyHitRequest { netId, damage, kx, ky, stun } — a non-host
  // routes a weapon hit on a puppet to the host, which applies it.
  // Item 5: rate-capped, field-checked, and routed DIRECTLY to the
  // sender's own level host — never broadcast. A hit from another
  // level, or from the host itself (the host applies its own hits
  // locally), is dropped.
  socket.on('enemyHitRequest', (payload) => {
    if (!players[socket.id]) return;
    if (!checkRate(socket, 'enemyHitRequest')) return;
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.netId !== 'string' || !payload.netId || payload.netId.length > 64) return;
    // 0 damage is a legit stun/knockback-only hit when it carries
    // a valid stun; negative/absurd damage and stun are dropped.
    // (Audit 2026-12-10: no current weapon sends 0 — sword 5,
    // whip/shurikan/dark-orb/aura >= 1 before multipliers >= 1 —
    // but the route must not silently eat such a hit.)
    if (!Number.isFinite(payload.damage) || payload.damage < 0 || payload.damage > 10000) return;
    if (!Number.isFinite(payload.kx) || !Number.isFinite(payload.ky)) return;
    if (payload.stun !== undefined
      && (!Number.isFinite(payload.stun) || payload.stun < 0 || payload.stun > 10000)) return;
    if (payload.damage === 0 && !(payload.stun > 0)) return;
    const sceneKey = players[socket.id].data?.scene;
    if (typeof sceneKey !== 'string' || !sceneKey) return;
    const hostId = getLevelHostId(sceneKey);
    if (!hostId || hostId === socket.id) return;
    const hostSocket = io.sockets.sockets.get(hostId);
    if (!hostSocket) return;
    hostSocket.emit('enemyHitUpdate', {
      id: socket.id,
      netId: payload.netId,
      damage: payload.damage,
      kx: payload.kx,
      ky: payload.ky,
      stun: payload.stun,
      // Ranged-hit marker for the Needler's projectile-only gate.
      proj: payload.proj === true,
    });
  });

  // puzzleInteractRequest { id, kind, action } — a non-host routes
  // a puzzle interaction to the level host (same pattern as
  // enemyHitRequest). Kind/action combos allowlisted; host applies.
  const PUZZLE_ACTIONS = {
    switch: ['touch'], plate: ['press', 'release'],
    key: ['collect'], door: ['unlock'], crumble: ['stand'],
    encounter: ['enter'], module: ['enter'],
  };
  socket.on('puzzleInteractRequest', (payload) => {
    if (!players[socket.id]) return;
    if (!checkRate(socket, 'puzzleInteractRequest')) return;
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.id !== 'string' || payload.id.length > 48
      || !/^(switch|plate|door|key|crumble|encounter|module):-?\d+:-?\d+$/.test(payload.id)) return;
    if (!Object.hasOwn(PUZZLE_ACTIONS, payload.kind)
      || !PUZZLE_ACTIONS[payload.kind].includes(payload.action)
      || !payload.id.startsWith(payload.kind + ':')) return;
    const sceneKey = players[socket.id].data?.scene;
    if (typeof sceneKey !== 'string' || !sceneKey) return;
    const hostId = getLevelHostId(sceneKey);
    if (!hostId || hostId === socket.id) return;
    const hostSocket = io.sockets.sockets.get(hostId);
    if (!hostSocket) return;
    // Stamp the sender's last known location so the host can
    // reject interacts from across the map (applyPuzzleInteract's
    // ~150px check). Server-known, never trusted from the payload.
    const loc = players[socket.id].data?.location;
    hostSocket.emit('puzzleInteractUpdate', {
      sender: socket.id, id: payload.id,
      kind: payload.kind, action: payload.action,
      ...(loc && Number.isFinite(loc.x) && Number.isFinite(loc.y)
        ? { x: loc.x, y: loc.y } : {}),
    });
  });

  // enemyShotRequest { kind, start: {x, y}, velocity: {x, y} } — a
  // host emits each enemy projectile so non-hosts spawn the same
  // fireball locally. Only 'fireball' exists today. Item 5: only
  // the sender's level host may emit, the packet is rate-capped and
  // field-checked, the level is stamped by the SERVER from the
  // sender's stored scene (never trusted from the payload — the
  // emit site has no scene field), and the broadcast goes to the
  // level room only. The receiver drops anything whose sceneKey is
  // not its own level or whose sender is not its current host.
  socket.on('enemyShotRequest', (payload) => {
    if (!players[socket.id]) return;
    if (!checkRate(socket, 'enemyShotRequest')) return;
    if (!payload || typeof payload !== 'object') return;
    if (payload.kind !== 'fireball') return;
    const sceneKey = players[socket.id].data?.scene;
    if (typeof sceneKey !== 'string' || !sceneKey) return;
    if (getLevelHostId(sceneKey) !== socket.id) return;
    const s = payload.start, v = payload.velocity;
    if (!s || !v || typeof s !== 'object' || typeof v !== 'object') return;
    if (!Number.isFinite(s.x) || !Number.isFinite(s.y)
      || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return;
    if (Math.abs(s.x) > 100000 || Math.abs(s.y) > 100000
      || Math.abs(v.x) > 2000 || Math.abs(v.y) > 2000) return;
    socket.to(levelRoom(sceneKey)).emit('enemyShotUpdate', {
      id: socket.id,
      kind: payload.kind,
      // Shooter type tag (validated string only) — remote
      // Architect pylons absorb only boss4 shots.
      src: (typeof payload.src === 'string' && payload.src.length <= 32)
        ? payload.src : undefined,
      sceneKey,
      start: { x: s.x, y: s.y },
      velocity: { x: v.x, y: v.y },
    });
  });

  socket.on('highScoreRequest', async (score) => {
    // Rate-capped like the other events: a flood of score
    // submissions is dropped after the first five per second.
    if (!checkRate(socket, 'highScoreRequest')) return;
    let changed = false;
    if (score && typeof score === 'object') {
      const { level, time, player } = score;
      const parsedTime = parseFloat(time);
      // Item 2 — prototype pollution, reproduced: a level of
      // "__proto__" wrote onto Object.prototype, because
      // highScores[level] resolved through the prototype chain.
      // Score maps are null-prototype objects (see toScoreStore)
      // and keys are validated here, so no key can ever resolve
      // through a prototype. A bad level/player/time is dropped.
      // Time must also clear the per-level floor (see
      // MIN_TIME_BY_LEVEL): <= 0 or impossibly fast is forged.
      // Player names are capped at 64 chars server-side (the name
      // input carries the same maxlength client-side).
      const minTime = typeof level === 'string'
        && Object.hasOwn(MIN_TIME_BY_LEVEL, level)
        ? MIN_TIME_BY_LEVEL[level] : MIN_SCORE_TIME_SECONDS;
      if (typeof level === 'string' && SCORE_LEVELS.has(level)
        && typeof player === 'string' && player && player.length <= 64
        && !['__proto__', 'constructor', 'prototype'].includes(player)
        && Number.isFinite(parsedTime) && parsedTime >= minTime) {
        changed = scoreStore.submit(level, player, parsedTime);
        if (changed) console.log(`[highScore] ${player} on ${level}: ${parsedTime}`);
      }
    }

    // Only broadcast when a score actually changed (new entry or
    // new best) — the old code io.emit'd every score to everyone on
    // every request, valid or not. A request with no score payload
    // (Home's refresh on load) still gets the current board.
    if (changed || !score) io.emit('highScoreUpdate', getScores());
  });

  socket.on('signal', (payload) => {
    if (!checkRate(socket, 'signal')) return;
    if (!payload || typeof payload !== 'object') return;
    const { to, data } = payload;
    // `to` is a socket id; data is opaque WebRTC signaling (SDP can
    // be large), bounded only by socket.io's buffer cap.
    if (typeof to !== 'string' || !to || to.length > 64) return;
    io.to(to).emit('signal', { from: socket.id, data });
  });

  socket.on('join-voice', () => {
    if (!checkRate(socket, 'join-voice')) return;
    socket.broadcast.emit('user-joined', socket.id);
    console.log('voice join');
  });

  socket.on('pvpDamageRequest', (data) => {
    if (!checkRate(socket, 'pvpDamageRequest')) return;
    if (!data || typeof data !== 'object') return;
    if (typeof data.id !== 'string' || data.id.length > 64) return;
    // Damage cap scales with the attacker's Source: weapon damage
    // is base * damageScaling(money) * shard/pick mults (client
    // _weaponbase.js), unbounded as money grows, so a flat cap
    // silently cancelled legit high-Source hits. Money here is
    // client-reported (playerLevel) — same trust as the damage
    // itself; this only rejects absurd values, generously.
    const money = players[socket.id]?.data?.power?.money;
    const scaling = !Number.isFinite(money) || money <= 0 ? 1
      : money < 100000 ? 1 + money / 100000 : 2 + money / 500000;
    const damageCap = 50 + 100 * scaling;
    // 0 damage + valid stun = stun/knockback-only hit, allowed;
    // negative damage, over-cap damage, and absurd stun dropped.
    if (!Number.isFinite(data.x) || !Number.isFinite(data.y)
      || !Number.isFinite(data.damage) || data.damage < 0
      || data.damage > damageCap
      || !Number.isFinite(data.stunDuration)
      || data.stunDuration < 0 || data.stunDuration > 2000
      || (data.damage === 0 && !(data.stunDuration > 0))) return;
    if (players[socket.id]) {
      //socket.broadcast.emit('pvpDamageUpdate', { id: socket.id, data });
      // send damage to id
      const targetSocket = io.sockets.sockets.get(data.id);
      if (targetSocket) {
        targetSocket.emit('pvpDamageUpdate', { id: socket.id, data });
      }
    }
  });

  socket.on('pvpKillRequest', (data) => {
    if (!checkRate(socket, 'pvpKillRequest')) return;
    if (!data || typeof data !== 'object') return;
    if (typeof data.killer !== 'string' || data.killer.length > 64) return;
    if (!Number.isFinite(data.money)) return;
    if (players[socket.id]) {
      const targetSocket = io.sockets.sockets.get(data.killer);
      if (targetSocket) {
        targetSocket.emit('pvpKillUpdate', data)
      }
    }
  });

  // B6 revive: reviver held F by a downed teammate (client-side
  // 2.5s hold); server validates same scene, target actually
  // downed, sender alive/not downed, distance from last known
  // locations <= 160px, per-target 5s cooldown. Relays to the
  // target only, mirroring pvpDamageRequest.
  socket.on('reviveRequest', (data) => {
    if (!checkRate(socket, 'reviveRequest')) return;
    if (!data || typeof data !== 'object') return;
    if (typeof data.targetId !== 'string' || data.targetId.length > 64) return;
    const sender = players[socket.id];
    const target = players[data.targetId];
    if (!sender || !target || data.targetId === socket.id) return;
    if (!sender.data?.scene || sender.data.scene !== target.data?.scene) return;
    if (!target.downed || sender.downed) return;
    if (Number.isFinite(sender.health) && sender.health <= 0) return;
    const sl = sender.data.location, tl = target.data.location;
    if (!sl || !tl || !Number.isFinite(sl.x) || !Number.isFinite(sl.y)
      || !Number.isFinite(tl.x) || !Number.isFinite(tl.y)) return;
    const dx = sl.x - tl.x, dy = sl.y - tl.y;
    if (dx * dx + dy * dy > 160 * 160) return;
    const now = Date.now();
    if (target._lastReviveAt && now - target._lastReviveAt < 5000) return;
    target._lastReviveAt = now;
    target.downed = false;
    const targetSocket = io.sockets.sockets.get(data.targetId);
    if (targetSocket) targetSocket.emit('reviveUpdate', { id: socket.id });
  });

  socket.on('spawnCardRequest', (cardData) => {
    if (!checkRate(socket, 'spawnCardRequest')) return;
    if (!cardData || typeof cardData !== 'object') return;
    if (players[socket.id]) {
      socket.broadcast.emit('spawnCardUpdate', { id: socket.id, cardData });
    }
  });

  // Arena 3.0 co-op wire: ready-up, pending/launch sync, host
  // breakdown + wave bests, host playlist picks. Kinds and every
  // field are allowlisted/sanitized here (the relay never forwards
  // a client object as-is); host-authoritative kinds (everything
  // except a player's own ready toggle) only relay from the
  // BossArena level host, and only to the BossArena room. Labels
  // are length-capped plain strings — clients render them as text.
  const ARENA_MODS = new Set(['noRelics', 'glassCannon',
    'overclocked', 'fastTele', 'duo', 'farDuo', 'overclocked2']);
  // Wave Draft Pick perks (waveDraft.js mirror): offer/pick keys
  // and party-wide stack counts, allowlisted + clamped here so
  // a forged packet cannot over-stack a guest.
  const ARENA_PERKS = {
    stormcrit: 3, aegiskill: 3, overdrive: 3, decoypulse: 2,
    bossbuster: 3, siphon: 2, thornnova: 2, bulwark: 2,
    executioner: 2,
  };
  const ARENA_PERK_KEYS = new Set([...Object.keys(ARENA_PERKS),
    'shieldcache', 'rallycache', 'feastcache']);
  // Run-draft relic cards (runDraft.js mirror): trigger relics
  // only, loaned for the wave run; modifier fillers resolve as
  // consumables. runRelics lists are allowlisted + deduped so
  // a forged packet cannot stack a relic twice on a guest.
  const ARENA_TRIGGER_RELICS = new Set(['galvanicheart',
    'echobell', 'overchargecell', 'thornplatesigil',
    'bloodrootcharm', 'stillpointpendulum', 'ripostespring',
    'forkedtongue', 'crosswindvane', 'haloreliquary',
    'counterbell', 'groundingknot', 'lanternwick',
    'starchart', 'patientfuse', 'twinledger',
    'sundialgnomon', 'tideglass', 'foundryheart', 'spoolpin',
    'meridianpin', 'greenhouseglass', 'observatorylens',
    'beaconwick']);
  const ARENA_DRAFT_KEYS = new Set([...ARENA_PERK_KEYS,
    ...[...ARENA_TRIGGER_RELICS].map((k) => `runrelic_${k}`),
    'draft_heal', 'draft_rally', 'draft_feast']);
  const arenaRunRelics = (v) => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > 8) return null;
    const out = [];
    for (const k of v) {
      if (!ARENA_TRIGGER_RELICS.has(k)) return null;
      if (!out.includes(k)) out.push(k);
    }
    return out;
  };
  const arenaPerkCounts = (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out = {};
    for (const [key, max] of Object.entries(ARENA_PERKS)) {
      const n = v[key];
      if (n === undefined) continue;
      if (!Number.isFinite(n) || n < 0) return null;
      if (n > 0) out[key] = Math.min(max, Math.floor(n));
    }
    return out;
  };
  const arenaStr = (v, max) => (typeof v === 'string'
    && v.length <= max) ? v : null;
  const arenaNum = (v, max) => (Number.isFinite(v)
    ? Math.max(0, Math.min(Math.round(v), max)) : null);
  const arenaOrder = (v) => {
    if (!Array.isArray(v) || v.length < 1 || v.length > 33) return null; // roster 33
    const out = [];
    for (const n of v) {
      if (!Number.isInteger(n) || n < 0 || n > 32) return null;
      if (out.includes(n)) return null;
      out.push(n);
    }
    return out;
  };
  const arenaMods = (v) => {
    if (!Array.isArray(v) || v.length > 6) return null;
    const out = [];
    for (const m of v) {
      if (!ARENA_MODS.has(m)) return null;
      const key = m === 'fastTele' ? 'overclocked' : m;
      if (!out.includes(key)) out.push(key);
    }
    return out;
  };
  // A launch spec: what the host picked, enough for a guest to
  // mirror the run (timer/order) and record its own local PB
  // from the host's breakdown. No free-form strings beyond the
  // capped label/seed/date.
  const arenaLaunch = (v) => {
    if (!v || typeof v !== 'object') return null;
    if (!['practice', 'gauntlet', 'wave', 'coop'].includes(v.mode)) return null;
    if (!['standard', 'daily', 'custom', 'random5', 'wave']
      .includes(v.variant)) return null;
    const order = (v.mode === 'wave'
      && Array.isArray(v.order) && v.order.length === 0)
      ? [] : arenaOrder(v.order ?? [0]);
    const mods = arenaMods(v.mods ?? []);
    const label = arenaStr(v.label ?? '', 160);
    const runId = arenaStr(v.runId ?? '', 64);
    if (!order || !mods || label === null || !runId) return null;
    const phase = [1, 2, 3].includes(v.phase) ? v.phase : 1;
    const dateKey = (typeof v.dateKey === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(v.dateKey)) ? v.dateKey : null;
    const seed = arenaStr(v.seed ?? '', 32);
    if (seed === null) return null;
    return { mode: v.mode, variant: v.variant, order, mods,
      label, runId, phase, dateKey, seed: seed || null,
      coopScaled: v.coopScaled === true };
  };
  const arenaSplits = (v) => {
    if (!Array.isArray(v) || v.length > 33) return null; // roster 33 splits
    const out = [];
    for (const sp of v) {
      const label = arenaStr(sp?.label ?? '', 48);
      const ms = arenaNum(sp?.ms, 86400000);
      if (!label || ms === null) return null;
      out.push({ label, ms });
    }
    return out;
  };
  const ARENA_COOP_KEYS = new Set(['twinBells',
    'crossfirePlates', 'lanternEscort', 'dividedChoir',
    'torchRelay', 'wardSiege', 'mirrorHunt',
    'signalPlates', 'vaultRelay', 'seesawPlates', 'emberRelay',
    'beaconPlates', 'shadowRelay']);
  const ARENA_COOP_ROLES = new Set(['west', 'east',
    'escort', 'guard', 'warden', 'hunter']);
  const arenaCoopSnapshot = (v) => {
    if (!v || typeof v !== 'object') return null;
    if (!ARENA_COOP_KEYS.has(v.key)) return null;
    if (!['active', 'success', 'failed'].includes(v.phase)) {
      return null;
    }
    const num = (n, max) => (Number.isFinite(n)
      ? Math.max(0, Math.min(max, n)) : null);
    const timerMs = num(v.timerMs, 3600000);
    const windowMs = v.windowMs === null ? null
      : num(v.windowMs, 3600000);
    const charge = num(v.charge, 100);
    const progress = num(v.progress, 1);
    const objective = arenaStr(v.objective ?? '', 120);
    const message = arenaStr(v.message ?? '', 80);
    if (timerMs === null
      || (v.windowMs !== null && windowMs === null)
      || charge === null || progress === null
      || objective === null || message === null) return null;
    if (!ARENA_COOP_ROLES.has(v.roles?.host)
      || !ARENA_COOP_ROLES.has(v.roles?.guest)) return null;
    if (!Array.isArray(v.targets) || v.targets.length > 4
      || !Array.isArray(v.plates) || v.plates.length > 4) {
      return null;
    }
    const targets = [];
    for (const t of v.targets) {
      if (!['west', 'east'].includes(t?.slot)
        || !ARENA_COOP_ROLES.has(t?.role)) return null;
      const label = arenaStr(t.label ?? '', 32);
      const x = num(t.x, 10000), y = num(t.y, 10000);
      const hpFrac = num(t.hpFrac, 1);
      const netId = t.netId === null ? null
        : arenaStr(t.netId ?? '', 64);
      if (label === null || x === null || y === null
        || hpFrac === null || netId === null
        && t.netId !== null) return null;
      targets.push({ slot: t.slot, role: t.role, label,
        x: Math.round(x), y: Math.round(y),
        alive: t.alive === true, pending: t.pending === true,
        hpFrac, netId: netId || null });
    }
    const plates = [];
    for (const pl of v.plates) {
      if (!ARENA_COOP_ROLES.has(pl?.role)) return null;
      const label = arenaStr(pl.label ?? '', 32);
      const x = num(pl.x, 10000), y = num(pl.y, 10000);
      const latchedMs = num(pl.latchedMs, 60000);
      if (label === null || x === null || y === null
        || latchedMs === null) return null;
      plates.push({ role: pl.role, label,
        x: Math.round(x), y: Math.round(y),
        occupied: pl.occupied === true,
        latchedMs: Math.round(latchedMs) });
    }
    let lantern = null;
    if (v.lantern !== null) {
      const x = num(v.lantern?.x, 10000);
      const y = num(v.lantern?.y, 10000);
      const hp = num(v.lantern?.hp, 100);
      if (x === null || y === null || hp === null) return null;
      lantern = { x: Math.round(x), y: Math.round(y),
        hp: Math.round(hp), moving: v.lantern.moving === true };
    }
    const bossHpFrac = num(v.bossHpFrac, 1);
    const bossNetId = v.bossNetId === null ? null
      : arenaStr(v.bossNetId ?? '', 64);
    if (bossHpFrac === null) return null;
    let relay = null;
    if (v.relay !== null && v.relay !== undefined) {
      if (!v.relay || typeof v.relay !== 'object'
        || Array.isArray(v.relay)) return null;
      const deliveries = num(v.relay.deliveries, 99);
      const needed = num(v.relay.needed, 99);
      if (deliveries === null || needed === null) return null;
      relay = {
        carrying: v.relay.carrying === true,
        carrier: ARENA_COOP_ROLES.has(v.relay.carrier)
          ? v.relay.carrier : null,
        nextCarrier: ARENA_COOP_ROLES.has(v.relay.nextCarrier)
          ? v.relay.nextCarrier : null,
        from: v.relay.from === 'east' ? 'east' : 'west',
        to: v.relay.to === 'west' ? 'west' : 'east',
        deliveries: Math.floor(deliveries),
        needed: Math.max(1, Math.floor(needed)),
      };
    }
    return {
      key: v.key, coop: v.coop === true,
      scaled: v.scaled === true, phase: v.phase,
      round: Math.max(1, Math.min(99,
        Math.floor(num(v.round, 99) ?? 1))),
      rounds: Math.max(1, Math.min(99,
        Math.floor(num(v.rounds, 99) ?? 1))),
      timerMs: Math.round(timerMs),
      windowMs: windowMs === null
        ? null : Math.round(windowMs),
      shielded: v.shielded === true,
      lit: ['west', 'east'].includes(v.lit) ? v.lit : null,
      charge: Math.round(charge), progress,
      seq: Math.floor(num(v.seq, 1e9) ?? 0),
      roles: { host: v.roles.host, guest: v.roles.guest },
      objective, message,
      messageSeq: Math.floor(num(v.messageSeq, 1e9) ?? 0),
      targets, plates, lantern,
      bossAlive: v.bossAlive === true, bossHpFrac,
      bossNetId: bossNetId || null, relay,
    };
  };
  socket.on('arenaRequest', (payload) => {
    if (!checkRate(socket, 'arenaRequest')) return;
    const rec = players[socket.id];
    if (!rec || rec.data?.scene !== 'BossArena') return;
    if (!payload || typeof payload !== 'object') return;
    const kind = payload.kind;
    const isHost = getLevelHostId('BossArena') === socket.id;
    let clean = null;
    if (kind === 'ready') {
      if (typeof payload.ready !== 'boolean') return;
      clean = { kind, ready: payload.ready };
    } else if (kind === 'cancel') {
      if (!isHost) return;
      clean = { kind };
    } else if (kind === 'pending' || kind === 'launch'
      || kind === 'playlist') {
      if (!isHost) return;
      if (kind === 'playlist') {
        const order = arenaOrder(payload.order ?? []);
        // An empty playlist (host cleared the picker) is valid.
        if (payload.order?.length === 0) clean = { kind, order: [] };
        else if (order) clean = { kind, order };
        else return;
      } else {
        const launch = arenaLaunch(payload.launch);
        if (!launch) return;
        clean = { kind, launch };
        if (kind === 'pending') {
          const expiresInMs = arenaNum(payload.expiresInMs, 300000);
          if (!expiresInMs) return;
          clean.expiresInMs = expiresInMs;
        }
      }
    } else if (kind === 'draft' || kind === 'perks') {
      // Host Draft Pick sync: offer hand (guest view) and the
      // pick + party-wide counts (pick null + empty counts =
      // expiry clear on host death / run end).
      if (!isHost) return;
      const launch = arenaLaunch(payload.launch);
      const perks = arenaPerkCounts(payload.perks ?? {});
      const runRelics = arenaRunRelics(payload.runRelics);
      if (!launch || !perks || !runRelics) return;
      if (kind === 'draft') {
        const wave = arenaNum(payload.wave, 999);
        const nextWave = arenaNum(payload.nextWave, 999);
        if (!wave || !nextWave || !Array.isArray(payload.offer)
          || payload.offer.length !== 3
          || !payload.offer.every((k) => ARENA_DRAFT_KEYS.has(k))
          || new Set(payload.offer).size !== 3) return;
        clean = { kind, launch, wave, nextWave,
          offer: [...payload.offer], perks, runRelics };
      } else {
        const pick = payload.pick === null ? null
          : ARENA_DRAFT_KEYS.has(payload.pick) ? payload.pick
          : undefined;
        if (pick === undefined) return;
        clean = { kind, launch, pick, perks, runRelics };
      }
    } else if (kind === 'coop') {
      // Co-op encounter snapshot (Milestone 3): host-only,
      // every field allowlisted/clamped like the launch spec.
      // Objective/message are capped plain strings (clients
      // render as text); targets/plates capped at 4.
      if (!isHost) return;
      const launch = arenaLaunch(payload.launch);
      const snap = arenaCoopSnapshot(payload.snapshot);
      if (!launch || launch.mode !== 'coop' || !snap) return;
      clean = { kind, launch, snapshot: snap };
    } else if (kind === 'breakdown' || kind === 'wave') {
      if (!isHost) return;
      const launch = arenaLaunch(payload.launch);
      const title = arenaStr(payload.title ?? '', 160);
      const totalMs = arenaNum(payload.totalMs, 86400000);
      const splits = arenaSplits(payload.splits ?? []);
      const damageTaken = arenaNum(payload.damageTaken ?? 0, 100000);
      const hitsLanded = arenaNum(payload.hitsLanded ?? 0, 100000);
      if (!launch || !title || totalMs === null || !splits
        || damageTaken === null || hitsLanded === null) return;
      const medalKey = ['bronze', 'silver', 'gold']
        .includes(payload.medalKey) ? payload.medalKey : null;
      const badges = Array.isArray(payload.badges)
        ? payload.badges.slice(0, 6)
          .map((b) => arenaStr(b, 48)).filter(Boolean) : [];
      clean = { kind, launch, title, totalMs, splits,
        damageTaken, hitsLanded, medalKey, badges,
        isBest: payload.isBest === true };
      if (kind === 'wave') {
        const wave = arenaNum(payload.wave, 999);
        const waveBest = arenaNum(payload.waveBest ?? 0, 999);
        if (!wave || waveBest === null) return;
        clean.wave = wave;
        clean.waveBest = waveBest;
      }
    } else return;
    socket.to(levelRoom('BossArena'))
      .emit('arenaUpdate', { id: socket.id, ...clean });
  });

  socket.on('globalChatMessageRequest', (data) => {
    if (!checkRate(socket, 'globalChatMessageRequest')) return;
    if (!data || typeof data !== 'object') return;
    // Caps match the client inputs (name 64, chat 200) — but the
    // message the client sends is "name: text", so its cap is
    // 64 + 2 + 200. At a flat 200, any near-full chat box was
    // silently dropped for everyone else while the sender saw it.
    if (typeof data.player !== 'string' || data.player.length > 64) return;
    if (typeof data.message !== 'string' || data.message.length > 266) return;
    if (players[socket.id]) {
      socket.broadcast.emit('globalChatMessageUpdate', { id: socket.id, data });
    }
  });

});

// Auto-kick inactive players
setInterval(() => {
  const now = Date.now();
  for (const [id, player] of Object.entries(players)) {
    if (now - (player.lastPing || 0) > 10000) {
      const targetSocket = io.sockets.sockets.get(id);
      if (targetSocket) {
        targetSocket.emit('droppedDueToInactivity');
        targetSocket.disconnect(true);
        delete players[id];
        io.emit('playerLeft', { id });
      }
    }
  }
}, 5000);

// REPL for live commands — dev only, off by default in production:
// ENABLE_REPL=true to open it. It used to start unconditionally,
// which left a live console attached to the deployed server.
if (process.env.ENABLE_REPL === 'true') {
  const r = repl.start('> ');
  r.context.io = io;
  r.context.connectedSockets = players;

  //force disconnect player by 'id'
  r.context.forceDrop = (id) => {
    const sock = io.sockets.sockets.get(id);
    if (sock) {
      sock.emit('droppedDueToInactivity');
      sock.disconnect(true);
    }
  };

  r.context.disconnectSocket = (id) => {
    const socket = io.sockets.sockets.get(id);
    if (socket) {
      console.log(`Force disconnecting ${id}`);
      socket.disconnect(true);
    } else {
      console.log(`Socket ${id} not found`);
    }
  };
}

// Start server
const PORT = process.env.PORT || 3000;

(async () => {
  await scoreStore.load();
  server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
})();

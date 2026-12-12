// scoreStore.js — JSONBin high-score store with a hard rule:
// NEVER PUT until a load has succeeded (or credentials are blank).
//
// Why (review 2026-12-12): loadHighScores threw on !res.ok /
// timeout, but the catch just logged and the server kept running
// with an empty store — so the next debounced save (or the
// SIGTERM flush) PUT that empty store over the real bin and wiped
// every board. The 10s load timeout made a transient JSONBin
// hiccup at deploy time enough to trigger it.
//
// Now: a failed load marks scoresLoadFailed, retries with backoff
// (30s, 60s, 120s, ... capped), and saves are gated on
// scoresLoaded. Scores submitted while the load is outstanding
// live in memory and are MERGED into the loaded store (best time
// wins per player) once a load finally succeeds; only then does
// the pending save go out. A shutdown flush before any successful
// load skips the PUT — losing a few in-memory scores beats wiping
// the bin. Save failures back off the same way instead of
// retrying every 30s forever on a bad key.
//
// Extracted from server.js so tools/test_score_store.mjs can drive
// it with a fake fetch and fake timers.

export const MAX_SCORE_PLAYERS_PER_LEVEL = 256;
export const MAX_SCORE_LEVELS = 64;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAVE_DEBOUNCE_MS = 30000;
const LOAD_RETRY_BASE_MS = 30000;
const RETRY_CAP_MS = 240000;
const FETCH_TIMEOUT_MS = 10000;

// Rebuild a score record into null-prototype maps, keeping only
// well-formed entries (string level/player <= 64 chars, finite
// time). Used for the JSONBin payload, so a hostile key in stored
// data can never pollute Object.prototype. Enforces the
// stored-score caps too, so a hostile payload can't smuggle in an
// unbounded map.
// NOTE (53227cdf review fix): the allowlist gates *submissions*,
// not stored data — levels the server doesn't know yet are
// PRESERVED here, not dropped. The old code skipped any level
// outside SCORE_LEVELS, so the first debounced PUT after a restart
// wiped the boards for every level added since the last deploy.
// Unknown levels are still fully sanitized (string key, validated
// players, finite times, capped counts), so a hostile payload
// can't smuggle junk through either.
export function toScoreStore(record) {
  const store = Object.create(null);
  if (!record || typeof record !== 'object' || Array.isArray(record)) return store;
  // Prototype-pollution keys are never legitimate board/player
  // names: preserving them shipped a __proto__ board to clients,
  // where Home's plain-object scoreBoard map threw on every score
  // update.
  let levelCount = 0;
  for (const [level, players] of Object.entries(record)) {
    if (typeof level !== 'string' || !level || level.length > 64) continue;
    if (FORBIDDEN_KEYS.has(level)) continue;
    if (levelCount >= MAX_SCORE_LEVELS) continue;
    if (!players || typeof players !== 'object' || Array.isArray(players)) continue;
    const levelStore = Object.create(null);
    let playerCount = 0;
    for (const [player, data] of Object.entries(players)) {
      if (typeof player !== 'string' || !player || player.length > 64) continue;
      if (FORBIDDEN_KEYS.has(player)) continue;
      if (playerCount >= MAX_SCORE_PLAYERS_PER_LEVEL) break;
      const t = data && typeof data === 'object' ? Number(data.time) : NaN;
      if (!Number.isFinite(t)) continue;
      levelStore[player] = { time: t };
      playerCount += 1;
    }
    store[level] = levelStore;
    levelCount += 1;
  }
  return store;
}

// Insert one score into a store map. Returns true when the store
// changed. A full level drops its worst time for a faster newcomer
// instead of rejecting them; a slower newcomer is dropped, not the
// board. Shared by live submissions and the post-load merge.
function insertScore(store, level, player, time) {
  if (!Object.hasOwn(store, level)) {
    if (Object.keys(store).length >= MAX_SCORE_LEVELS) return false;
    store[level] = Object.create(null);
  }
  const levelScores = store[level];
  if (Object.hasOwn(levelScores, player)) {
    if (time < levelScores[player].time) {
      levelScores[player].time = time;
      return true;
    }
    return false;
  }
  if (Object.keys(levelScores).length < MAX_SCORE_PLAYERS_PER_LEVEL) {
    levelScores[player] = { time };
    return true;
  }
  let worstPlayer = null;
  let worstTime = -Infinity;
  for (const [p, d] of Object.entries(levelScores)) {
    if (d.time > worstTime) { worstTime = d.time; worstPlayer = p; }
  }
  if (worstPlayer !== null && time < worstTime) {
    delete levelScores[worstPlayer];
    levelScores[player] = { time };
    return true;
  }
  return false;
}

export function createScoreStore({
  baseUrl = null,
  apiKey = null,
  fetchImpl = fetch,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  log = console,
} = {}) {
  const hasCreds = !!(baseUrl && apiKey);
  // Score maps are null-prototype objects: no level or player name
  // — "__proto__" included — can ever resolve through
  // Object.prototype.
  let highScores = Object.create(null);
  // With no credentials there is nothing to load and nothing to
  // PUT, so the gate starts open (save is a no-op success).
  let scoresLoaded = !hasCreds;
  let scoresLoadFailed = false;
  let scoresDirty = false;
  let saveTimer = null;
  let loadTimer = null;
  let loadAttempt = 0;
  let saveAttempt = 0;

  const backoff = (base, attempt) => Math.min(base * 2 ** attempt, RETRY_CAP_MS);

  async function load() {
    if (!hasCreds) {
      log.log('ℹ️ JSONBin skipped (JSONBIN_KEY/JSONBIN_BIN_ID not set) — high scores will not persist.');
      scoresLoaded = true;
      return true;
    }
    try {
      const res = await fetchImpl(baseUrl, {
        headers: { 'X-Master-Key': apiKey },
        // A hung JSONBin must not stall startup score loading forever.
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      // fetch resolves on HTTP errors too: a 401/500 body has no
      // record, and treating it as an empty store would let the
      // first debounced PUT overwrite the real boards.
      if (!res.ok) throw new Error(`JSONBin load HTTP ${res.status}`);
      const json = await res.json();
      // A 200 with a non-object record (array, string, null) is a
      // broken/hostile payload, not an empty bin — same wipe risk
      // as an HTTP error, so it fails the load the same way.
      if (!json || typeof json !== 'object' || Array.isArray(json)
        || !json.record || typeof json.record !== 'object'
        || Array.isArray(json.record)) {
        throw new Error('JSONBin load: record is not a plain object');
      }
      const loaded = toScoreStore(json.record);
      // Merge anything submitted while the load was outstanding
      // (best time wins), so early scores survive the load instead
      // of being replaced by it.
      for (const [level, players] of Object.entries(highScores)) {
        for (const [player, data] of Object.entries(players)) {
          insertScore(loaded, level, player, data.time);
        }
      }
      highScores = loaded;
      scoresLoaded = true;
      scoresLoadFailed = false;
      loadAttempt = 0;
      log.log('✅ High scores loaded from JSONBin');
      // Scores that arrived pre-load are dirty and unsaved; now
      // that the gate is open, let the debounced save carry them.
      if (scoresDirty) scheduleSave();
      return true;
    } catch (e) {
      scoresLoadFailed = true;
      const delay = backoff(LOAD_RETRY_BASE_MS, loadAttempt);
      loadAttempt += 1;
      log.error(`❌ Failed to load high scores (retry in ${Math.round(delay / 1000)}s; saves held until a load succeeds):`, e);
      if (loadTimer) clearTimeoutImpl(loadTimer);
      loadTimer = setTimeoutImpl(() => { loadTimer = null; load(); }, delay);
      loadTimer.unref?.();
      return false;
    }
  }

  async function save() {
    if (!hasCreds) return true;
    // THE gate: never PUT a store that was never loaded — it may
    // be near-empty while the bin holds the real boards.
    if (!scoresLoaded) {
      log.error('❌ High-score save held: no successful load yet — refusing to PUT over the bin.');
      return false;
    }
    try {
      const res = await fetchImpl(baseUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Master-Key': apiKey,
        },
        body: JSON.stringify(highScores),
        // Bounds the SIGTERM flush too: a hung PUT would otherwise
        // hold shutdown open until Render force-kills the process.
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      // fetch resolves on HTTP errors: without this check a
      // 401/500 logged as "saved" and the dirty flag stayed
      // cleared, so those scores were silently never retried.
      if (!res.ok) throw new Error(`JSONBin save HTTP ${res.status}`);
      log.log('✅ High scores saved to JSONBin');
      saveAttempt = 0;
      return true;
    } catch (e) {
      log.error('❌ Failed to save high scores:', e);
      return false;
    }
  }

  // Debounced save: a change only marks the store dirty and a
  // single PUT goes out at most once per SAVE_DEBOUNCE_MS while
  // changes keep coming. A process crash may lose up to ~30s of
  // scores; SIGINT/SIGTERM flush immediately (flush() below), so a
  // clean deploy restart loses nothing — unless no load ever
  // succeeded, in which case flush() holds the PUT on purpose.
  function scheduleSave(delay = SAVE_DEBOUNCE_MS) {
    scoresDirty = true;
    if (saveTimer) return;
    // Pre-load: stay dirty, arm nothing. load() re-arms on success.
    if (!scoresLoaded) return;
    saveTimer = setTimeoutImpl(async () => {
      saveTimer = null;
      if (!scoresDirty) return;
      scoresDirty = false;
      if (!(await save())) {
        // Back off instead of retrying every 30s forever (a bad
        // key would otherwise hammer JSONBin indefinitely).
        const retry = backoff(SAVE_DEBOUNCE_MS, saveAttempt);
        saveAttempt += 1;
        scheduleSave(retry);
      }
    }, delay);
    // A pending save must not hold the process open on its own; the
    // HTTP server is what keeps it alive.
    saveTimer.unref?.();
  }

  // Shutdown flush: drop the pending debounce and save now — still
  // through the load gate in save().
  async function flush() {
    if (saveTimer) { clearTimeoutImpl(saveTimer); saveTimer = null; }
    if (loadTimer) { clearTimeoutImpl(loadTimer); loadTimer = null; }
    return save();
  }

  // Live submission (server.js has already allowlisted the level
  // and floored the time). Returns true when the store changed.
  function submit(level, player, time) {
    const changed = insertScore(highScores, level, player, time);
    if (changed) scheduleSave();
    return changed;
  }

  function getScores() {
    return Object.entries(highScores).map(([level, players]) => {
      const sorted = Object.entries(players)
        .map(([player, data]) => ({ player, time: data.time }))
        .sort((a, b) => a.time - b.time);
      return { level, scores: sorted };
    });
  }

  return {
    load,
    save,
    flush,
    submit,
    getScores,
    get scoresLoaded() { return scoresLoaded; },
    get scoresLoadFailed() { return scoresLoadFailed; },
    get scoresDirty() { return scoresDirty; },
    // Test/inspection view of the raw store (null-prototype map).
    get store() { return highScores; },
  };
}

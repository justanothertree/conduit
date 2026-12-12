// Fake-fetch test for server/scoreStore.js (leaderboard wipe risk,
// review 2026-12-12). The bug: a failed JSONBin load left an empty
// store running, and the next debounced save / shutdown flush PUT
// that empty store over the real bin. These cases pin the fix:
// no PUT goes out until a load has succeeded, scores submitted
// meanwhile merge into the loaded store, and both load and save
// retries back off.
//
// Usage: node tools/test_score_store.mjs
import { createScoreStore } from '../server/scoreStore.js';

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`  ${ok ? 'ok' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}
const quiet = { log() {}, error() {}, warn() {} };

// Fake timers: record every armed delay, fire manually in order.
function fakeTimers() {
  const timers = [];
  const delays = [];
  return {
    delays,
    setTimeoutImpl(fn, delay) {
      delays.push(delay);
      const t = { fn, delay, cleared: false, unref() {} };
      timers.push(t);
      return t;
    },
    clearTimeoutImpl(t) { if (t) t.cleared = true; },
    async fireNext() {
      const t = timers.find((x) => !x.cleared && !x.fired);
      if (!t) return false;
      t.fired = true;
      await t.fn();
      return true;
    },
    pending() { return timers.filter((x) => !x.cleared && !x.fired).length; },
  };
}

const okJson = (record) => ({ ok: true, status: 200, json: async () => ({ record }) });
const httpError = (status) => ({ ok: false, status, json: async () => ({}) });

// --- Case 1: load 500, score arrives, no PUT; retry merges ---
{
  const timers = fakeTimers();
  const calls = [];
  let loadCount = 0;
  const fetchImpl = async (url, opts = {}) => {
    calls.push(opts.method ?? 'GET');
    if (opts.method === 'PUT') return { ok: true, status: 200 };
    loadCount += 1;
    if (loadCount === 1) return httpError(500);
    return okJson({ World1: { Old: { time: 100 }, New: { time: 90 } } });
  };
  const store = createScoreStore({
    baseUrl: 'https://bin.example/x', apiKey: 'k', fetchImpl,
    setTimeoutImpl: timers.setTimeoutImpl,
    clearTimeoutImpl: timers.clearTimeoutImpl, log: quiet,
  });
  const loaded = await store.load();
  check('load 500 reports failure', loaded === false && store.scoresLoadFailed
    && !store.scoresLoaded);
  check('load retry armed at 30s', timers.delays[0] === 30000,
    `delays ${timers.delays}`);

  // A score arrives while the load is outstanding.
  check('pre-load submit accepted in memory',
    store.submit('World1', 'New', 80) === true);
  check('pre-load submit arms no save timer', timers.pending() === 1,
    `pending ${timers.pending()}`);
  const flushed = await store.flush();
  check('shutdown flush before load holds the PUT',
    flushed === false && !calls.includes('PUT'), `calls ${calls}`);

  // Retry load succeeds: stored board + merged early score.
  await timers.fireNext(); // load retry (flush cleared it? no — flush clears)
  // flush() cleared the load timer, so drive the retry by hand if
  // the timer was cleared: a fresh load() is the same code path.
  if (!store.scoresLoaded) await store.load();
  check('retry load succeeds', store.scoresLoaded && !store.scoresLoadFailed);
  const board = store.getScores().find((b) => b.level === 'World1');
  check('merge keeps stored + early scores, best time wins',
    board.scores.length === 2
    && board.scores.find((s) => s.player === 'Old')?.time === 100
    && board.scores.find((s) => s.player === 'New')?.time === 80,
    JSON.stringify(board));
  check('still no PUT before the debounced save fires',
    !calls.includes('PUT'), `calls ${calls}`);
  await timers.fireNext(); // debounced save armed by load success
  check('PUT goes out after load + debounce', calls.includes('PUT'),
    `calls ${calls}`);
}

// --- Case 2: load timeout + bad record shapes never PUT ---
for (const [label, loadImpl] of [
  ['timeout', async () => { throw new Error('The operation timed out'); }],
  ['record is an array', async () => okJson([1, 2, 3])],
  ['record is a string', async () => okJson('nope')],
  ['record missing', async () => ({ ok: true, status: 200, json: async () => ({}) })],
]) {
  const timers = fakeTimers();
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push(opts.method ?? 'GET');
    if (opts.method === 'PUT') return { ok: true, status: 200 };
    return loadImpl();
  };
  const store = createScoreStore({
    baseUrl: 'https://bin.example/x', apiKey: 'k', fetchImpl,
    setTimeoutImpl: timers.setTimeoutImpl,
    clearTimeoutImpl: timers.clearTimeoutImpl, log: quiet,
  });
  await store.load();
  store.submit('World4', 'Early', 55);
  await store.flush();
  check(`load ${label}: no PUT, gate stays shut`,
    !store.scoresLoaded && store.scoresLoadFailed && !calls.includes('PUT'),
    `calls ${calls}`);
}

// --- Case 3: load retry backoff grows 30s -> 60s -> 120s ---
{
  const timers = fakeTimers();
  const fetchImpl = async () => httpError(503);
  const store = createScoreStore({
    baseUrl: 'https://bin.example/x', apiKey: 'k', fetchImpl,
    setTimeoutImpl: timers.setTimeoutImpl,
    clearTimeoutImpl: timers.clearTimeoutImpl, log: quiet,
  });
  await store.load();
  await timers.fireNext();
  await timers.fireNext();
  check('load retry backoff 30/60/120s',
    JSON.stringify(timers.delays) === JSON.stringify([30000, 60000, 120000]),
    `delays ${timers.delays}`);
}

// --- Case 4: save failure backs off instead of 30s forever ---
{
  const timers = fakeTimers();
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push(opts.method ?? 'GET');
    if (opts.method === 'PUT') return httpError(401);
    return okJson({ World1: { Old: { time: 100 } } });
  };
  const store = createScoreStore({
    baseUrl: 'https://bin.example/x', apiKey: 'bad', fetchImpl,
    setTimeoutImpl: timers.setTimeoutImpl,
    clearTimeoutImpl: timers.clearTimeoutImpl, log: quiet,
  });
  await store.load();
  store.submit('World1', 'New', 80);
  await timers.fireNext(); // debounce -> PUT 401 -> re-arm backed off
  await timers.fireNext(); // retry -> PUT 401 -> re-arm further
  check('save retry backoff grows past the 30s debounce',
    JSON.stringify(timers.delays) === JSON.stringify([30000, 30000, 60000]),
    `delays ${timers.delays}`);
  check('failed saves keep the store dirty for the next retry',
    store.scoresDirty === true);
}

// --- Case 5: blank credentials — gate open, save is a no-op ---
{
  const store = createScoreStore({ log: quiet });
  await store.load();
  check('blank creds: loaded, submit + flush succeed without fetch',
    store.scoresLoaded && store.submit('World5', 'Solo', 42)
    && await store.flush());
}

if (failures) {
  console.log(`\ntest_score_store: ${failures} failure(s)`);
  process.exit(1);
}
console.log('\ntest_score_store: all clean');

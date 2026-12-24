#!/usr/bin/env node
// PB ghost replay tests (pbGhost.js): versioned/clamped
// storage with corruption guards, per-date pruning, PB-only
// replacement, and the session lifecycle (record, playback
// moves, toggle, partial/cancel) with fake Recorder/Ghost
// classes — the real Phaser classes are exercised in smoke.
import assert from 'node:assert/strict';
import {
  PB_GHOST_STORAGE_KEY, PB_GHOST_VERSION, PB_GHOST_MAX_SAMPLES,
  PB_GHOST_MAX_ENTRIES, PB_GHOST_MAX_DAILY_DATES,
  dailyMapPbGhostKey, sanitizePbGhostEntry, loadPbGhostStore,
  pbGhostEnabled, setPbGhostEnabled, getPbGhost, recordPbGhost,
  PbGhostSession,
} from '../src/things/pbGhost.js';

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}
const runOf = (n, x0 = 100) => ({
  x: Array.from({ length: n }, (_, i) => x0 + i * 10),
  y: Array.from({ length: n }, () => 1080),
  f: '0'.repeat(n),
});

// --- Keys ----------------------------------------------------
ok(dailyMapPbGhostKey('2026-12-24') === 'dailymap:2026-12-24',
  'daily key per date');
ok(dailyMapPbGhostKey('2026-2-4') === null, 'unpadded date rejected');
ok(dailyMapPbGhostKey('garbage') === null, 'garbage date rejected');

// --- Corruption guards ----------------------------------------
{
  const s = fakeStorage({ [PB_GHOST_STORAGE_KEY]: '{not json' });
  const store = loadPbGhostStore(s);
  ok(store.enabled === true && !Object.keys(store.ghosts).length,
    'corrupt JSON degrades to defaults');
}
{
  const s = fakeStorage({
    [PB_GHOST_STORAGE_KEY]: JSON.stringify({ v: 99, enabled: false }),
  });
  ok(loadPbGhostStore(s).enabled === true,
    'wrong version degrades to defaults');
}
{
  const s = fakeStorage({
    [PB_GHOST_STORAGE_KEY]: JSON.stringify({
      v: PB_GHOST_VERSION, enabled: 'yes',
      ghosts: {
        'arena:rush:standard': { timeMs: 60000, savedAt: 1, ...runOf(10) },
        'bad key!': { timeMs: 1, savedAt: 1, ...runOf(2) },
        'arena:practice:boss9:p1:standard': {
          timeMs: -5, savedAt: 1, ...runOf(2),
        },
        'dailymap:2026-12-24': {
          timeMs: 30000, savedAt: 1, x: [1, 'x'], y: [1, 2], f: '00',
        },
      },
    }),
  });
  const store = loadPbGhostStore(s);
  ok(store.enabled === true, 'non-boolean enabled defaults on');
  ok(Object.keys(store.ghosts).length === 1
    && store.ghosts['arena:rush:standard'].timeMs === 60000,
    'bad keys/entries dropped, good entry kept');
}
ok(sanitizePbGhostEntry({
  timeMs: 1000, x: runOf(PB_GHOST_MAX_SAMPLES + 1).x,
  y: runOf(PB_GHOST_MAX_SAMPLES + 1).y,
  f: '0'.repeat(PB_GHOST_MAX_SAMPLES + 1),
}) === null, 'oversized recording rejected (sample clamp)');
ok(sanitizePbGhostEntry({
  timeMs: 999999999, savedAt: -3, ...runOf(3),
}).timeMs === 86400000, 'timeMs clamped');
ok(sanitizePbGhostEntry({
  timeMs: 1000, x: [100000], y: [0], f: '0',
}) === null, 'out-of-range coordinate rejected');

// --- Toggle persistence ---------------------------------------
{
  const s = fakeStorage();
  ok(pbGhostEnabled(s) === true, 'toggle defaults on');
  setPbGhostEnabled(false, s);
  ok(pbGhostEnabled(s) === false, 'toggle off persists');
  setPbGhostEnabled(true, s);
  ok(pbGhostEnabled(s) === true, 'toggle on persists');
}

// --- PB-only replacement --------------------------------------
{
  const s = fakeStorage();
  const key = 'arena:practice:boss9:p1:standard';
  ok(recordPbGhost(key, runOf(100), 10000, s, 1000).saved,
    'first ghost saved');
  const slower = recordPbGhost(key, runOf(200), 20000, s, 2000);
  ok(!slower.saved && slower.reason === 'not-faster-than-stored',
    'slower finish never overwrites');
  ok(getPbGhost(key, s).timeMs === 10000, 'stored ghost unchanged');
  ok(!recordPbGhost(key, runOf(100), 10000, s, 3000).saved,
    'equal time does not replace');
  ok(recordPbGhost(key, runOf(50), 5000, s, 4000).saved,
    'faster (PB) finish replaces');
  ok(getPbGhost(key, s).timeMs === 5000, 'stored ghost is the PB');
  ok(!recordPbGhost('bad key!', runOf(10), 1000, s).saved,
    'bad key refused');
  ok(!recordPbGhost(key, { x: [], y: [], f: '' }, 1000, s).saved,
    'empty recording refused');
}

// --- Pruning: daily dates, entry cap --------------------------
{
  const s = fakeStorage();
  for (let d = 1; d <= 12; d++) {
    const date = `2026-12-${String(d).padStart(2, '0')}`;
    recordPbGhost(dailyMapPbGhostKey(date), runOf(10), 30000, s, d);
  }
  const store = loadPbGhostStore(s);
  const dates = Object.keys(store.ghosts).sort();
  ok(dates.length === PB_GHOST_MAX_DAILY_DATES,
    'daily ghosts capped per date family');
  ok(dates[0] === 'dailymap:2026-12-06'
    && dates.at(-1) === 'dailymap:2026-12-12',
    'oldest daily dates pruned, newest kept');
}
{
  const s = fakeStorage();
  for (let i = 0; i < PB_GHOST_MAX_ENTRIES + 10; i++) {
    recordPbGhost(`arena:custom:boss${i}-boss9-boss14:standard`,
      runOf(5), 60000, s, i);
  }
  const store = loadPbGhostStore(s);
  ok(Object.keys(store.ghosts).length === PB_GHOST_MAX_ENTRIES,
    'total entries capped');
  ok(store.ghosts['arena:custom:boss49-boss9-boss14:standard'],
    'newest entry survives the cap');
}

// --- Session lifecycle with fakes -----------------------------
class FakeRecorder {
  constructor(scene, maxSamples) {
    this.scene = scene;
    this.maxSamples = maxSamples;
    this.samples = [];
    this.capped = false;
  }
  sample(t) {
    // Gap-fill like TimeTrialRecorder: one sample per 10Hz
    // index crossed, so coverage matches the clock.
    const index = Math.floor(t * 10);
    if (index <= (this.lastIndex ?? -1)) return;
    for (let i = (this.lastIndex ?? -1) + 1; i <= index; i++) {
      if (this.samples.length >= this.maxSamples) {
        this.capped = true;
        return;
      }
      this.samples.push(i / 10);
    }
    this.lastIndex = index;
  }
  toBestRun(time) {
    if (this.capped || !this.samples.length) return null;
    const n = this.samples.length;
    return { time, startX: 100, startY: 1080, ...runOf(n) };
  }
}
class FakeGhost {
  constructor(scene, run, opts) {
    this.scene = scene;
    this.run = run;
    this.opts = opts;
    this.active = true;
    this.x = run.x[0];
    this.y = run.y[0];
  }
  // Mirror TimeTrialGhost.preUpdate's clock sync (10Hz lerp
  // simplified to the sample index).
  preUpdate() {
    const t = this.opts.clock();
    const i = Math.min(Math.floor(t * 10), this.run.x.length - 1);
    this.x = this.run.x[i];
    this.y = this.run.y[i];
  }
  destroy() { this.active = false; this.scene = null; }
  setName(name) { this.name = name; }
}

{
  const s = fakeStorage();
  const key = 'arena:rush:standard';
  recordPbGhost(key, runOf(100, 300), 10000, s, 1); // 10s PB
  let clock = 0;
  const scene = { player: { x: 100, y: 1080 } };
  const session = new PbGhostSession({
    scene, key, clock: () => clock,
    Recorder: FakeRecorder, Ghost: FakeGhost, storage: s,
  });
  session.tick();
  ok(session.ghost && session.ghost.pbGhost === true
    && session.ghost.name === 'pb-ghost',
    'playback shadow spawns, marked visual-only');
  ok(session.ghost.body === undefined && session.ghost.netId === undefined,
    'shadow has no physics body / netId');
  const x0 = session.ghost.x;
  clock = 2;
  session.tick();
  session.ghost.preUpdate();
  ok(session.ghost.x > x0, 'playback moves with the clock');
  ok(session.recorder.samples.length >= 2, 'recording samples');
  // Toggle off mid-run: shadow down, recording continues.
  session.setEnabled(false);
  ok(session.ghost === null, 'toggle off hides the shadow');
  clock = 3;
  session.tick();
  ok(session.ghost === null && session.recorder.samples.length >= 3,
    'recording continues while hidden');
  session.setEnabled(true);
  session.tick();
  ok(session.ghost !== null, 'toggle on brings the shadow back');
  // Slower finish (not PB): never overwrites.
  clock = 12;
  const res = session.finish(12000, false);
  ok(!res.saved && res.reason === 'not-pb', 'non-PB finish refused');
  ok(getPbGhost(key, s).timeMs === 10000, 'ghost unchanged after loss');
  ok(session.ghost === null, 'shadow down at finish');
}
{
  // PB finish replaces; partial cancel saves nothing.
  const s = fakeStorage();
  const key = dailyMapPbGhostKey('2026-12-24');
  recordPbGhost(key, runOf(600), 60000, s, 1);
  let clock = 0;
  const scene = { player: { x: 100, y: 1080 } };
  const mk = () => new PbGhostSession({
    scene, key, clock: () => clock,
    Recorder: FakeRecorder, Ghost: FakeGhost, storage: s,
  });
  const partial = mk();
  clock = 5;
  partial.tick();
  partial.cancel();
  ok(getPbGhost(key, s).timeMs === 60000,
    'partial/cancelled run never overwrites');
  const winner = mk();
  for (clock = 0; clock <= 30; clock += 0.5) winner.tick();
  const res = winner.finish(30000, true);
  ok(res.saved && getPbGhost(key, s).timeMs === 30000,
    'PB finish replaces the stored ghost');
  // Shadow vanishes once the clock passes the PB time.
  const chaser = mk();
  clock = 31;
  chaser.tick();
  ok(chaser.ghost === null, 'shadow gone past PB time (no recreate)');
  // Disabled in storage: no shadow at all.
  setPbGhostEnabled(false, s);
  const off = mk();
  clock = 1;
  off.tick();
  ok(off.ghost === null, 'persisted off means no shadow');
}
{
  // Capped / incomplete recordings never replace.
  const s = fakeStorage();
  const key = 'arena:daily:2026-12-24:standard';
  recordPbGhost(key, runOf(100), 10000, s, 1);
  const scene = { player: { x: 0, y: 0 } };
  const late = new PbGhostSession({
    scene, key, clock: () => 9,
    Recorder: FakeRecorder, Ghost: FakeGhost, storage: s,
    record: false,
  });
  const res = late.finish(9000, true);
  ok(!res.saved && res.reason === 'no-recording',
    'resumed-without-recording PB does not replace');
  ok(getPbGhost(key, s).timeMs === 10000, 'ghost kept');
}

console.log(`test_pb_ghost: ${passed} checks passed`);

#!/usr/bin/env node
// Validator tests: node tools/test_map_validation.mjs
// Covers the 2564402 review: CPU caps/budget (stacked portals and
// fans must finish fast), layer geometry rejection, door wiring,
// moving-platform rest surfaces, profanity whole-word matching, and
// the showcase map still validating quickly.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateMapStructure, checkFinishReachable, containsProfanity,
  FINISH_BOX, SPAWN_ALLOWLIST, ENEMY_SPAWN_NAMES,
} from '../server/mapValidation.js';

const here = dirname(fileURLToPath(import.meta.url));
let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

function blankMap(width = 40, height = 30) {
  const blank = () => new Array(width * height).fill(0);
  const walls = blank();
  for (let x = 0; x < width; x++) walls[(height - 2) * width + x] = 157;
  const layer = (id, name, data) => ({
    data, height, id, name, opacity: 1, type: 'tilelayer',
    visible: true, width, x: 0, y: 0,
  });
  return {
    width, height, tilewidth: 32, tileheight: 32,
    orientation: 'orthogonal', infinite: false,
    layers: [
      layer(1, 'layer1', blank()),
      layer(2, 'layer2', blank()),
      {
        draworder: 'topdown', id: 3, name: 'objects', opacity: 1,
        type: 'objectgroup', visible: true, x: 0, y: 0,
        objects: [
          { name: 'spawnPlayer', x: 64, y: (height - 4) * 32 },
          { name: 'spawnFinishLine', x: (width - 4) * 32, y: (height - 4) * 32 },
        ],
      },
      layer(4, 'walls', walls),
      layer(5, 'walls2', blank()),
    ],
  };
}
const objectsOf = (m) => m.layers.find((l) => l.name === 'objects').objects;
const prop = (name, value) => ({ name, value });

ok('profanity: spicy/peacock pass, real profanity blocked', () => {
  assert.equal(containsProfanity('spicy'), false);
  assert.equal(containsProfanity('peacock'), false);
  assert.equal(containsProfanity('Spicy Peacock Run'), false);
  assert.equal(containsProfanity('fuck'), true);
  assert.equal(containsProfanity('sh1t'), true);
  assert.equal(containsProfanity('f.u.c.k'), true);
  assert.equal(containsProfanity('motherfucker'), true);
});

ok('layer offset/parallax/infinite/orientation rejected', () => {
  for (const mutate of [
    (m) => { m.layers[3].offsetx = 32; },
    (m) => { m.layers[3].offsety = -16; },
    (m) => { m.layers[3].parallaxx = 0.5; },
    (m) => { m.layers[3].infinite = true; },
    (m) => { m.orientation = 'isometric'; },
    (m) => { m.infinite = true; },
  ]) {
    const m = blankMap();
    mutate(m);
    assert.ok(validateMapStructure(m).error, 'expected rejection');
  }
  assert.ok(!validateMapStructure(blankMap()).error);
});

ok('flipped tile gids validate stripped, stored preserved', () => {
  // Milestone A fix 8: Tiled flip flags in the top 3 bits.
  const m = blankMap();
  const walls = m.layers.find((l) => l.name === 'walls').data;
  const flipped = (157 ^ 0x80000000) >>> 0;
  walls[10 * 40 + 10] = flipped;
  walls[10 * 40 + 11] = (157 ^ 0xe0000000) >>> 0;
  const res = validateMapStructure(m);
  assert.ok(!res.error, res.error);
  assert.equal(walls[10 * 40 + 10], flipped,
    'original flipped gid preserved in stored map');
  // Signed int32 form from older editor flips also validates.
  walls[10 * 40 + 10] = 157 ^ 0x80000000;
  assert.ok(!validateMapStructure(m).error);
  // Base gid past the tilesheet still rejects, flags or not.
  walls[10 * 40 + 10] = (901 ^ 0x80000000) >>> 0;
  assert.match(validateMapStructure(m).error, /unknown tile id/);
});

ok('door wiring: link needs switch/plate, key door needs key', () => {
  let m = blankMap();
  objectsOf(m).push({ name: 'spawnDoor', x: 320, y: 800,
    properties: [prop('link', 'a')] });
  assert.match(validateMapStructure(m).error, /no switch/);

  m = blankMap();
  objectsOf(m).push(
    { name: 'spawnSwitch', x: 160, y: 800, properties: [prop('link', 'a')] },
    { name: 'spawnDoor', x: 320, y: 800, properties: [prop('link', 'a')] });
  assert.ok(!validateMapStructure(m).error);

  m = blankMap();
  objectsOf(m).push({ name: 'spawnDoor', x: 320, y: 800,
    properties: [prop('key', 'gold')] });
  assert.match(validateMapStructure(m).error, /no matching key/);

  m = blankMap();
  objectsOf(m).push(
    { name: 'spawnKey', x: 160, y: 800, properties: [prop('link', 'gold')] },
    { name: 'spawnDoor', x: 320, y: 800, properties: [prop('key', 'gold')] });
  assert.ok(!validateMapStructure(m).error);
});

ok('caps: objects/portals/boosters', () => {
  let m = blankMap(200, 200);
  for (let i = 0; i < 2001; i++) {
    objectsOf(m).push({ name: 'spawnCoin', x: 64, y: 64 });
  }
  assert.match(validateMapStructure(m).error, /too many objects/);

  m = blankMap();
  for (let i = 0; i < 65; i++) {
    objectsOf(m).push({ name: 'spawnPortal', x: 160, y: 800,
      properties: [prop('index', i + 1), prop('otherPortal', 9999)] });
  }
  assert.match(validateMapStructure(m).error, /too many portals/);

  m = blankMap();
  for (let i = 0; i < 129; i++) {
    objectsOf(m).push({ name: 'spawnBooster', x: 160, y: 800 });
  }
  assert.match(validateMapStructure(m).error, /too many fan boosters/);
});

// The review's CPU cases: ~5000 stacked portals with missing
// partners (was 32.7s) and ~5000 fans over a pit (was 19.4s).
// Caps reject them structurally; also time the BFS at the caps.
ok('CPU: stacked portals/fans finish under 2s', () => {
  for (const [name, extra] of [
    ['spawnPortal', (i) => [prop('index', i + 1), prop('otherPortal', 99999)]],
    ['spawnBooster', () => [prop('power', 1400)]],
  ]) {
    const m = blankMap(200, 200);
    // Bottomless pit: no floor except a spawn ledge.
    const walls = m.layers.find((l) => l.name === 'walls').data;
    walls.fill(0);
    for (let x = 0; x < 10; x++) walls[190 * 200 + x] = 157;
    objectsOf(m)[0].y = 186 * 32;
    objectsOf(m)[1].x = 190 * 32;
    objectsOf(m)[1].y = 186 * 32;
    for (let i = 0; i < 5000; i++) {
      objectsOf(m).push({ name, x: 160, y: 186 * 32, rotation: 0,
        properties: extra(i) });
    }
    const t0 = Date.now();
    const checked = validateMapStructure(m);
    if (!checked.error) checkFinishReachable(checked);
    const ms = Date.now() - t0;
    assert.ok(checked.error, `${name} stack should hit a cap`);
    assert.ok(ms < 2000, `${name} stack took ${ms}ms`);
    console.log(`  ${name} x5000: ${ms}ms (${checked.error})`);
  }

  // At-cap BFS: 64 portals + 128 fans near the route.
  const m = blankMap(200, 60);
  for (let i = 0; i < 64; i++) {
    objectsOf(m).push({ name: 'spawnPortal', x: 160 + i * 32, y: 55 * 32,
      properties: [prop('index', i + 1), prop('otherPortal', 99999)] });
  }
  for (let i = 0; i < 128; i++) {
    objectsOf(m).push({ name: 'spawnBooster', x: 160 + i * 32, y: 55 * 32,
      rotation: 0, properties: [prop('power', 1400)] });
  }
  const checked = validateMapStructure(m);
  assert.ok(!checked.error, checked.error);
  const t0 = Date.now();
  const result = checkFinishReachable(checked);
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `at-cap BFS took ${ms}ms`);
  console.log(`  at-cap BFS: ${ms}ms reachable=${result.reachable}`);
});

ok('budget: tiny budget reports timedOut', () => {
  const checked = validateMapStructure(blankMap(200, 200));
  const result = checkFinishReachable(checked, { budgetMs: 0 });
  assert.equal(result.timedOut, true);
});

ok('vertical moving platform is not a wall; ride edge works', () => {
  // Finish on a high ledge only reachable by riding a vertical
  // platform up from the floor.
  const m = blankMap(40, 40);
  const walls = m.layers.find((l) => l.name === 'walls').data;
  for (let x = 28; x < 40; x++) walls[20 * 40 + x] = 157; // high ledge
  objectsOf(m)[1].x = 34 * 32;
  objectsOf(m)[1].y = 17 * 32;
  objectsOf(m).push({ name: 'spawnMovingPlatform', x: 26 * 32 + 16,
    y: 37 * 32 + 16,
    properties: [prop('dx', 2), prop('dy', -17), prop('width', 3)] });
  const checked = validateMapStructure(m);
  assert.ok(!checked.error, checked.error);
  assert.equal(checkFinishReachable(checked).reachable, true);
});

ok('showcase map validates fast and BFS-reachable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conduit-showcase-'));
  const out = join(dir, 'showcase-map.json');
  execFileSync('python3', [join(here, 'gen_showcase.py'), out],
    { stdio: 'pipe' });
  const map = JSON.parse(readFileSync(out, 'utf8'));
  const t0 = Date.now();
  const checked = validateMapStructure(map);
  assert.ok(!checked.error, checked.error);
  const result = checkFinishReachable(checked);
  const ms = Date.now() - t0;
  assert.equal(result.reachable, true);
  assert.ok(ms < 2000, `showcase validation took ${ms}ms`);
  console.log(`  showcase: ${ms}ms`);
});

ok('finish box is the pole, not the sprite: no through-wall finish', () => {
  // Full-height wall; finish 2 tiles behind it. The old 256px box
  // overlapped the spawn side (and the old atFinish radius counted
  // standing next to the wall); the 32px pole box must not.
  const m = blankMap(40, 30);
  const walls = m.layers.find((l) => l.name === 'walls').data;
  for (let y = 0; y < 28; y++) walls[y * 40 + 20] = 157;
  objectsOf(m)[1].x = 22 * 32;
  objectsOf(m)[1].y = 26 * 32;
  const checked = validateMapStructure(m);
  assert.ok(!checked.error, checked.error);
  assert.equal(checkFinishReachable(checked).reachable, false);
  // Same map without the wall: walking into the pole finishes.
  for (let y = 0; y < 28; y++) walls[y * 40 + 20] = 0;
  assert.equal(
    checkFinishReachable(validateMapStructure(m)).reachable, true);
});

ok('FINISH_BOX identical in finishLine.js and mapValidation.js', () => {
  const client = readFileSync(
    join(here, '..', 'src', 'things', 'finishLine.js'), 'utf8');
  const m = client.match(
    /FINISH_BOX = \{ w: (\d+), h: (\d+), bottom: (\d+) \}/);
  assert.ok(m, 'client FINISH_BOX not found');
  assert.deepEqual(
    { w: Number(m[1]), h: Number(m[2]), bottom: Number(m[3]) },
    FINISH_BOX);
  // Taller than a full jump's 144.5px rise: no flying over it.
  assert.ok(FINISH_BOX.h > 144.5);
  assert.equal(FINISH_BOX.w, 32); // 1 tile: no through-wall touches
});

ok('jump arc through the pole counts as finishing', () => {
  // 8-tile pit, pole centred over it. No grounded spot overlaps the
  // pole (pit edges are 4 tiles away, far side unreachable), so the
  // only finish is the jump trajectory crossing the pole mid-flight.
  const m = blankMap(40, 30);
  const walls = m.layers.find((l) => l.name === 'walls').data;
  for (let x = 18; x < 26; x++) walls[28 * 40 + x] = 0;
  objectsOf(m)[1].x = 22 * 32;
  objectsOf(m)[1].y = 26 * 32;
  const checked = validateMapStructure(m);
  assert.ok(!checked.error, checked.error);
  assert.equal(checkFinishReachable(checked).reachable, true);
});

ok('new bosses 5-7: allowlisted both sides, test arenas publish-valid', () => {
  const client = readFileSync(join(here, '..', 'src', 'scenes', '_basegame.js'), 'utf8');
  for (const name of ['spawnBoss5', 'spawnBoss6', 'spawnBoss7', 'spawnBoss8']) {
    assert.ok(SPAWN_ALLOWLIST.has(name), `${name} missing from server allowlist`);
    assert.ok(client.includes(`'${name}'`), `${name} missing from client allowlist`);
  }
  for (const f of ['boss5-choreographer', 'boss6-ritualist', 'boss7-duelist']) {
    const m = JSON.parse(readFileSync(join(here, 'boss_arenas', `${f}.json`), 'utf8'));
    const checked = validateMapStructure(m);
    assert.ok(!checked.error, `${f}: ${checked.error}`);
    assert.equal(checkFinishReachable(checked).reachable, true, `${f}: finish unreachable`);
  }
});

ok('tall maps: height to 400 within area cap, beyond rejected', () => {
  // Josh-style tower sizes publish: 97x350 (Level 8) and the
  // 200x400 area ceiling (Level 1); wider/taller/over-area reject.
  assert.ok(!validateMapStructure(blankMap(97, 350)).error);
  assert.ok(!validateMapStructure(blankMap(200, 400)).error);
  assert.match(validateMapStructure(blankMap(201, 100)).error, /width/);
  assert.match(validateMapStructure(blankMap(100, 401)).error, /height/);
  const over = blankMap(200, 400);
  over.width = 200; over.height = 400;
  // Area cap is exactly 200x400, so shrink a dimension to prove the
  // area check itself fires only above it (401 height covers it).
  assert.ok(!validateMapStructure(over).error);
});

ok('Yalo bosses 9-13: allowlisted both sides, test arenas publish-valid', () => {
  const client = readFileSync(join(here, '..', 'src', 'scenes', '_basegame.js'), 'utf8');
  for (const name of ['spawnBoss9', 'spawnBoss10', 'spawnBoss11', 'spawnBoss12', 'spawnBoss13']) {
    assert.ok(SPAWN_ALLOWLIST.has(name), `${name} missing from server allowlist`);
    assert.ok(client.includes(`'${name}'`), `${name} missing from client allowlist`);
  }
  for (const f of ['boss9-sniper', 'boss10-flip', 'boss11-conductor', 'boss12-decoy', 'boss13-reshuffler']) {
    for (const suffix of ['', '-editor']) {
      const m = JSON.parse(readFileSync(join(here, 'boss_arenas', `${f}${suffix}.json`), 'utf8'));
      const checked = validateMapStructure(m);
      assert.ok(!checked.error, `${f}${suffix}: ${checked.error}`);
      assert.equal(checkFinishReachable(checked).reachable, true, `${f}${suffix}: finish unreachable`);
    }
  }
});

ok('race mode: enemies/bosses rejected, hazards legal, modes validated', () => {
  const setMode = (m, value) => {
    m.properties = [{ name: 'mode', type: 'string', value }];
    return m;
  };
  const add = (m, name) => {
    objectsOf(m).push({ name, x: 320, y: 800 });
    return m;
  };
  // Race + enemy / boss: exact error.
  assert.equal(
    validateMapStructure(add(setMode(blankMap(), 'race'), 'spawnDuck')).error,
    'race maps cannot contain enemies or bosses');
  assert.equal(
    validateMapStructure(add(setMode(blankMap(), 'race'), 'spawnBoss9')).error,
    'race maps cannot contain enemies or bosses');
  // Every enemy/boss name is banned in race maps.
  for (const name of ENEMY_SPAWN_NAMES) {
    assert.match(
      validateMapStructure(add(setMode(blankMap(), 'race'), name)).error,
      /race maps cannot contain/, name);
  }
  // Every boss spawn the allowlist knows must be in the race ban
  // set — spawnBoss15 shipped in the allowlist + editor mirror but
  // not here or in _basegame, so race maps could carry the
  // Floodwarden (found Day 117). Deriving from the allowlist means
  // the next boss fails this test until it's banned too.
  for (const name of SPAWN_ALLOWLIST) {
    if (/^spawnBoss\d*$/.test(name) || name === 'spawnMiniboss') {
      assert.ok(ENEMY_SPAWN_NAMES.has(name),
        `${name} allowlisted but not banned from race maps`);
    }
  }
  // Race + lasers/spikes (and other traversal) accepted.
  const race = setMode(blankMap(), 'race');
  add(race, 'spawnLaser');
  add(race, 'spawnSpikes');
  add(race, 'spawnBooster');
  const raceChecked = validateMapStructure(race);
  assert.ok(!raceChecked.error, raceChecked.error);
  assert.equal(raceChecked.mode, 'race');
  // Adventure unchanged: absent mode and explicit adventure both
  // allow enemies; boss mode allows bosses.
  const absent = validateMapStructure(add(blankMap(), 'spawnDuck'));
  assert.ok(!absent.error, absent.error);
  assert.equal(absent.mode, 'adventure');
  const explicit = validateMapStructure(
    add(setMode(blankMap(), 'adventure'), 'spawnDuck'));
  assert.ok(!explicit.error, explicit.error);
  assert.equal(explicit.mode, 'adventure');
  const boss = validateMapStructure(
    add(setMode(blankMap(), 'boss'), 'spawnBoss9'));
  assert.ok(!boss.error, boss.error);
  assert.equal(boss.mode, 'boss');
  // Unknown mode value and malformed properties rejected.
  assert.match(
    validateMapStructure(setMode(blankMap(), 'deathmatch')).error,
    /unknown map mode/);
  const malformed = blankMap();
  malformed.properties = { mode: 'race' };
  assert.match(validateMapStructure(malformed).error, /properties malformed/);
  // Enemy set mirrors exist game- and editor-side, and match the
  // server set exactly — extract each mirror's set literal rather
  // than searching the whole file, so a name that merely appears
  // in a palette list can't pass for being in the ban set.
  for (const f of ['src/scenes/_basegame.js', 'src/domStuff/editor.js']) {
    const src = readFileSync(join(here, '..', f), 'utf8');
    const block = src.match(/ENEMY_SPAWN_NAMES = new Set\(\[([\s\S]*?)\]\)/);
    assert.ok(block, `${f} mirror missing`);
    const mirror = [...block[1].matchAll(/'(spawn[A-Za-z0-9]+)'/g)]
      .map((m) => m[1]).sort();
    assert.deepEqual(mirror, [...ENEMY_SPAWN_NAMES].sort(),
      `${f} ENEMY_SPAWN_NAMES mirror drifted from server set`);
  }
});

ok('spawn sets: no duplicate entries in any mirror', () => {
  // Sets swallow duplicates silently, so a doubled name (spawnBoss15
  // shipped twice in _basegame's SPAWN_ALLOWLIST, found Day 118)
  // is invisible to every membership check above. Extract each set
  // literal from source and require the raw list to be dup-free.
  for (const f of ['server/mapValidation.js', 'src/scenes/_basegame.js',
    'src/domStuff/editor.js']) {
    const src = readFileSync(join(here, '..', f), 'utf8');
    for (const setName of ['SPAWN_ALLOWLIST', 'ENEMY_SPAWN_NAMES']) {
      const block = src.match(
        new RegExp(`${setName} = new Set\\(\\[([\\s\\S]*?)\\]\\)`));
      if (!block) continue; // editor only mirrors ENEMY_SPAWN_NAMES
      const names = [...block[1].matchAll(/'(spawn[A-Za-z0-9]+)'/g)]
        .map((m) => m[1]);
      assert.equal(new Set(names).size, names.length,
        `${f} ${setName} has duplicate entries`);
    }
  }
});

console.log(`\n${passed} validator tests passed`);

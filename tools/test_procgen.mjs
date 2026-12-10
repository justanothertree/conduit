#!/usr/bin/env node
// Procedural generator + map lint tests (Part 19 D3 C5/C2/C3;
// item 5 bigger procgen). 500 seeds: structure valid,
// validator BFS reachable, lint clean, generation <200ms,
// same seed => identical hash. Plus: 50 chunks grouped into
// 5 biomes (every biome x type cell filled, unique ids),
// biome bands by row with matching tile palettes + enemy
// pools, danger/density scaling with depth (curve pinned and
// sampled over seeds), daily seed format. Also:
// published-geometry towers in tools/tall-maps (if present)
// must FAIL lint; archetype similarity rule.
import { existsSync, readFileSync } from 'node:fs';
import {
  generateProcMap, procMapHash, CHUNKS, BIOMES, biomeForRow,
  procDanger, dailyProcSeed, PROC_ROWS, CHUNK_H,
} from '../src/things/procgen.js';
import {
  validateMapStructure, checkFinishReachable, SPAWN_ALLOWLIST,
} from '../server/mapValidation.js';
import { lintMap, archetypeSimilarity } from './map_lint.mjs';

let passed = 0;
const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };
const ok = (cond, msg) => { if (!cond) fail(msg); passed++; };

// --- Chunk library: 40+ chunks, grouped into biomes ---------
ok(CHUNKS.length >= 40, `40+ chunks (got ${CHUNKS.length})`);
ok(BIOMES.length === 5, '5 biomes');
ok(new Set(CHUNKS.map((c) => c.id)).size === CHUNKS.length,
  'chunk ids unique');
for (let b = 0; b < BIOMES.length; b++) {
  const mine = CHUNKS.filter((c) => c.biome === b);
  ok(mine.length >= 8, `${BIOMES[b].id} has 8+ chunks`);
  for (let t = 0; t < 4; t++) {
    ok(mine.some((c) => c.type === t),
      `${BIOMES[b].id} has a type ${t} chunk`);
  }
  for (const name of BIOMES[b].enemies) {
    ok(SPAWN_ALLOWLIST.has(name), `${name} is spawnable`);
  }
}
for (const c of CHUNKS) {
  for (const [px, py, pw] of c.platforms) {
    ok(px >= 2 && px + pw <= 22 && py >= 5 && py <= 11,
      `${c.id} platform clear of doorways/floor`);
  }
  for (const [kind, sx] of c.slots) {
    ok(sx >= 3 && sx <= 20, `${c.id} slot ${kind} inside chunk`);
    ok(kind !== 'L' || c.biome >= 3,
      `${c.id} lasers only in slate/ember`);
  }
}

// --- Biome bands + danger curve ------------------------------
const band = Array.from({ length: PROC_ROWS },
  (_, r) => biomeForRow(r));
ok(band[0] === 0 && band[PROC_ROWS - 1] === BIOMES.length - 1,
  'rows descend stone -> ember');
ok(band.every((b, i) => i === 0 || b >= band[i - 1]),
  'biome bands never go back up');
ok(new Set(band).size === BIOMES.length, 'every biome appears');
const dTop = procDanger(0), dBot = procDanger(PROC_ROWS - 1);
ok(dTop.extraEnemyChance === 0 && dBot.extraEnemyChance > 0.3,
  'extra enemies scale with depth');
ok(dBot.secondEnemyChance > 0 && dTop.secondEnemyChance === 0,
  'second extra enemy only deep');
ok(dBot.extraSpikeChance > dTop.extraSpikeChance,
  'extra spikes scale with depth');
ok(dBot.spikeWidth > dTop.spikeWidth
  && dBot.spikeDamage > dTop.spikeDamage,
  'spikes get wider/harder with depth');
for (let r = 1; r < PROC_ROWS; r++) {
  ok(procDanger(r).extraEnemyChance
    >= procDanger(r - 1).extraEnemyChance,
  `danger monotonic at row ${r}`);
}

// --- Daily seed ----------------------------------------------
ok(dailyProcSeed(new Date(Date.UTC(2026, 11, 9)))
  === 'daily-2026-12-09', 'daily seed is the UTC date');
ok(/^#proc=[A-Za-z0-9_-]{1,32}$/.test(`#proc=${dailyProcSeed()}`),
  'daily seed fits the #proc route');

// --- 500 seeds: valid, reachable, lint clean, deterministic --
const ENEMIES = new Set(BIOMES.flatMap((b) => b.enemies));
let maxMs = 0;
let topEnemies = 0, botEnemies = 0, topSpikes = 0, botSpikes = 0;
let lasers = 0, maxObjects = 0;
const gidsSeen = new Set();
for (let seed = 1; seed <= 500; seed++) {
  const t0 = performance.now();
  const map = generateProcMap(seed);
  maxMs = Math.max(maxMs, performance.now() - t0);
  const checked = validateMapStructure(map);
  ok(!checked.error, `seed ${seed} structure: ${checked.error}`);
  const r = checkFinishReachable(checked);
  ok(r.reachable && !r.timedOut, `seed ${seed} BFS reachable`);
  const lint = lintMap(map, `proc-${seed}`);
  ok(!lint.errors.length, `seed ${seed} lint: ${lint.errors[0]}`);
  ok(procMapHash(generateProcMap(seed)) === procMapHash(map),
    `seed ${seed} identical hash`);
  const objects = map.layers.find((l) => l.objects).objects;
  maxObjects = Math.max(maxObjects, objects.length);
  for (const o of objects) {
    const row = Math.floor((o.y / 32 - 2) / CHUNK_H);
    const top = row < PROC_ROWS / 2;
    if (ENEMIES.has(o.name)) {
      // Enemy type must come from its row's biome pool.
      ok(BIOMES[biomeForRow(row)].enemies.includes(o.name),
        `seed ${seed} ${o.name} in biome row ${row}`);
      if (top) topEnemies++; else botEnemies++;
    } else if (o.name === 'spawnSpikes') {
      if (top) topSpikes++; else botSpikes++;
    } else if (o.name === 'spawnLaser') {
      lasers++;
      ok(biomeForRow(row) >= 3, `seed ${seed} laser only deep`);
    }
  }
  if (seed <= 20) {
    const walls = map.layers.find((l) => l.name === 'walls').data;
    for (const gid of walls) if (gid) gidsSeen.add(gid);
  }
}
ok(maxMs < 200, `generation under 200ms (max ${maxMs.toFixed(1)}ms)`);
ok(procMapHash(generateProcMap('daily')) !== procMapHash(generateProcMap(1)),
  'different seeds differ');
ok(procMapHash(generateProcMap(dailyProcSeed()))
  === procMapHash(generateProcMap(dailyProcSeed())),
  'daily seed deterministic');
// Density scaling sampled over the 500 seeds: bottom half of
// the map carries clearly more enemies and spikes than top.
ok(botEnemies > topEnemies * 1.3,
  `enemy density scales (top ${topEnemies}, bottom ${botEnemies})`);
ok(botSpikes > topSpikes,
  `spike density scales (top ${topSpikes}, bottom ${botSpikes})`);
ok(lasers > 0, 'deep biomes place lasers');
ok(maxObjects < 2000, `object count sane (max ${maxObjects})`);
for (const b of BIOMES) {
  ok(gidsSeen.has(b.gid), `${b.id} palette gid ${b.gid} used`);
}

// Old published-geometry towers fail lint (proof the check
// works); regenerated ones are checked by the generator run.
for (const f of ['tools/tall-maps/the-long-climb.json',
                 'tools/boss9-maps/the-long-sightline.json']) {
  if (existsSync(f)) {
    const lint = lintMap(JSON.parse(readFileSync(f, 'utf8')), f);
    ok(lint.errors.length > 0, `${f} (old geometry) fails lint`);
  }
}

ok(archetypeSimilarity(
  ['a', 'b', 'c', 'd', 'e', 'f'], ['a', 'x', 'y', 'z', 'w', 'v']).ok,
  'similarity: 1/6 same passes');
ok(!archetypeSimilarity(
  ['a', 'b', 'c', 'd', 'e', 'f'], ['a', 'b', 'c', 'd', 'x', 'y']).ok,
  'similarity: 4/6 same fails');

console.log(`test_procgen: ${passed} checks passed `
  + `(500 seeds, ${CHUNKS.length} chunks/${BIOMES.length} biomes, `
  + `enemies top ${topEnemies} vs bottom ${botEnemies}, `
  + `max gen ${maxMs.toFixed(1)}ms)`);

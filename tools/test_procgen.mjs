#!/usr/bin/env node
// Procedural generator + map lint tests (Part 19 D3 C5/C2/C3).
// 500 seeds: structure valid, validator BFS reachable, lint
// clean, generation <200ms, same seed => identical hash.
// Also: published-geometry towers in tools/tall-maps (if
// present) must FAIL lint; archetype similarity rule.
import { existsSync, readFileSync } from 'node:fs';
import { generateProcMap, procMapHash, CHUNKS } from '../src/things/procgen.js';
import {
  validateMapStructure, checkFinishReachable,
} from '../server/mapValidation.js';
import { lintMap, archetypeSimilarity } from './map_lint.mjs';

let passed = 0;
const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };
const ok = (cond, msg) => { if (!cond) fail(msg); passed++; };

ok(CHUNKS.length === 12, '12 chunks');
for (let t = 0; t < 4; t++) {
  ok(CHUNKS.filter((c) => c.type === t).length === 3,
    `3 variants of chunk type ${t}`);
}

let maxMs = 0;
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
}
ok(maxMs < 200, `generation under 200ms (max ${maxMs.toFixed(1)}ms)`);
ok(procMapHash(generateProcMap('daily')) !== procMapHash(generateProcMap(1)),
  'different seeds differ');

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
  + `(500 seeds, max gen ${maxMs.toFixed(1)}ms)`);

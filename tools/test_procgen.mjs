#!/usr/bin/env node
// Procedural generator + map lint tests (Part 19 D3 C5/C2/C3;
// item 5 bigger procgen; Part 4 flow overhaul). 500 seeds:
// structure valid, validator BFS reachable, lint clean,
// generation <200ms, same seed => identical hash, and the
// forward-flow audit clean (serpentine route: no revisits, no
// backtrack segments, reversals only at row-edge bends, drop
// shafts aligned, corridor unblocked, checkpoints ordered)
// with hazard-on-route coverage (every room threatened, every
// hazard on the floor route, no platform bypass over it).
// Plus: 50 chunks grouped into 5 biomes (every biome x type
// cell filled, unique ids), biome bands by row with matching
// tile palettes + enemy pools, danger/density scaling with
// depth (curve pinned and sampled over seeds), a year of
// daily dates audited, combat-feel/LOS presence in daily
// rooms. Pillar 6: 4 archetypes rotating across seeds/days
// with distinct topology/palette/ecosystem, authored
// switch-gate / ambush / timed-corridor set-pieces and
// risk/reward loops, proven by the flow solver over 1000+
// seeds (500 full-check + 500 solver-sweep + 365 daily):
// finish/shard/switches/plates reachable, every gate opened,
// zero trap/dead-end cells, rise <= 2, headroom >= 3, stair
// tread >= 3. Also:
// published-geometry towers in tools/tall-maps (if present)
// must FAIL lint; archetype similarity rule.
import { existsSync, readFileSync } from 'node:fs';
import {
  generateProcMap, procMapHash, CHUNKS, BIOMES, biomeForRow,
  procDanger, dailyProcSeed, PROC_ROWS, PROC_COLS, CHUNK_H,
  auditProcMap, procLayout, PACING_STAGES, procPacingStage,
  ELITE_ENEMIES, DAILY_ROSTER_THEMES, dailyThemeForDateKey,
  PROC_ARCHETYPES, procArchetypeForSeed, procArchetypeForDateKey,
  solveProcMap, CHUNK_W, FINALE_BOSSES, FINALE_EXCLUDED,
  finaleForSeed, PROC_AGGRO_CAP_PX,
} from '../src/things/procgen.js';
import {
  validateMapStructure, checkFinishReachable, SPAWN_ALLOWLIST,
} from '../server/mapValidation.js';
import { lintMap, archetypeSimilarity } from './map_lint.mjs';
import { finaleDraftOffer, applyFinaleDraftPick,
  finaleDraftCardDef, isRunWeaponCard, isRunRelicCard,
  sanitizeRunWeapon } from '../src/things/runDraft.js';

let passed = 0;
const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };
const ok = (cond, msg) => { if (!cond) fail(msg); passed++; };

// --- Chunk library: 40+ chunks, grouped into biomes ---------
ok(CHUNKS.length >= 40, `40+ chunks (got ${CHUNKS.length})`);
ok(BIOMES.length === 5, '5 biomes');
ok(BIOMES[3].enemies.includes('spawnTick'),
  'Tick in slate procgen pool (Clockwright signature)');
ok(BIOMES[4].enemies.includes('spawnGloam'),
  'Gloam in ember procgen pool (Lamplighter signature)');
ok(BIOMES[2].enemies.includes('spawnLatch'),
  'Latch in rust procgen pool (Gatewright signature)');
ok(BIOMES[3].enemies.includes('spawnClapper'),
  'Clapper in slate procgen pool (Tollkeeper signature)');
ok(BIOMES[4].enemies.includes('spawnMirrorling'),
  'Mirrorling in ember procgen pool (Mirrorwright signature)');
for (const spawn of ['spawnClapper', 'spawnMirrorling', 'spawnLatch']) {
  ok(ELITE_ENEMIES.some((e) => e.spawn === spawn),
    `${spawn} in climax/mini elite pool`);
}
// Milestone 5: M1 snap enemies in procgen pools by depth.
for (const spawn of ['spawnKite', 'spawnAnvil', 'spawnMetronome',
    'spawnPrism', 'spawnUrchin', 'spawnGimbal', 'spawnPlumb',
    'spawnTrestle', 'spawnAbacus', 'spawnPennant', 'spawnSluice',
    'spawnTrowel', 'spawnKiln']) {
  ok(BIOMES.some((b) => b.enemies.includes(spawn))
    && PROC_ARCHETYPES.some((a) => a.ecosystem.includes(spawn))
    && SPAWN_ALLOWLIST.has(spawn),
  `${spawn} in biome + ecosystem procgen pools`);
}
ok(ELITE_ENEMIES.some((e) => e.spawn === 'spawnAnvil'),
  'Anvil in climax/mini elite pool');
ok(ELITE_ENEMIES.some((e) => e.spawn === 'spawnTrestle'),
  'Trestle in climax/mini elite pool');
ok(ELITE_ENEMIES.some((e) => e.spawn === 'spawnKiln'),
  'Kiln in climax/mini elite pool');
// Finale roster: arena-proven subset of boss2-39, exclusions
// documented, together covering boss2-39 exactly once.
{
  const covered = [...FINALE_BOSSES, ...FINALE_EXCLUDED]
    .map((b) => b.spawn).sort();
  const expected = Array.from({ length: 38 },
    (_, i) => `spawnBoss${i + 2}`).sort();
  ok(JSON.stringify(covered) === JSON.stringify(expected),
    'finale roster + exclusions cover boss2-39 exactly');
  ok(FINALE_BOSSES.length === 27
    && FINALE_EXCLUDED.every((b) => b.reason.length > 10),
  '27 arena-proven finale bosses, exclusions documented');
  for (const b of FINALE_BOSSES) {
    ok(SPAWN_ALLOWLIST.has(b.spawn), `${b.spawn} finale spawnable`);
  }
  ok(finaleForSeed('daily-2027-01-01').spawn
      === finaleForSeed('daily-2027-01-01').spawn,
    'finale boss deterministic per seed/date');
  // Milestone B: the annex finale is a boss MODULE object and
  // clearing it grants a finale draft hand (weapon/relic/heal)
  // for the rest of the run. Daily maps carry the same module;
  // the draft exclusion itself is scene-level (smoke).
  for (const seed of ['finale-mod-1', 'daily-2027-01-01']) {
    const map = generateProcMap(seed);
    const audit = auditProcMap(map, seed);
    ok(audit.finale.module && audit.finale.bossMatchesSeed
      && audit.finale.optional,
    `seed ${seed} finale is an optional boss module`);
    const objs = map.layers.find((l) => l.name === 'objects').objects;
    const mod = objs.find((o) => o.name === 'spawnCoopModule');
    const props = Object.fromEntries(
      (mod.properties || []).map((pr) => [pr.name, pr.value]));
    ok(props.module === 'boss' && props.finale === true
      && props.boss === finaleForSeed(seed).key
      && props.width === 32 && props.height === 20,
    `seed ${seed} finale module props (boss/finale/size)`);
    ok(!validateMapStructure(map).error,
      `seed ${seed} proc map with finale module passes server validation`);
  }
  const offer = finaleDraftOffer({
    seedKey: 'finale-mod-1', weapons: ['shurikan', 'sword'],
    runRelics: [], equipped: [],
  });
  ok(offer.length === 3
    && offer.filter(isRunWeaponCard).length === 1
    && offer.filter(isRunRelicCard).length === 1
    && offer.some((k) => k.startsWith('draft_')),
  `finale draft hand is weapon+relic+heal (${offer.join(',')})`);
  ok(JSON.stringify(offer) === JSON.stringify(finaleDraftOffer({
    seedKey: 'finale-mod-1', weapons: ['shurikan', 'sword'],
    runRelics: [], equipped: [],
  })), 'finale draft hand deterministic per seed/run state');
  const weaponCard = offer.find(isRunWeaponCard);
  ok(!['runweapon_shurikan', 'runweapon_sword'].includes(weaponCard),
    'finale weapon card is never an equipped weapon');
  const applied = applyFinaleDraftPick([], weaponCard);
  ok(applied.weapon
    && sanitizeRunWeapon(applied.weapon) === applied.weapon
    && finaleDraftCardDef(weaponCard).weapon === applied.weapon,
  'finale weapon pick applies + card def agrees');
  ok(applyFinaleDraftPick([], 'runweapon_dragon') === null
    && applyFinaleDraftPick([], 'nope') === null
    && sanitizeRunWeapon('dragon') === null,
  'forged finale picks/weapons rejected');
  const relicApplied = applyFinaleDraftPick([],
    offer.find(isRunRelicCard));
  ok(relicApplied.runRelics.length === 1
    && relicApplied.weapon === null,
  'finale relic pick grants a run relic');
}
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
      `${c.id} platform clear of route corridor/floor`);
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

// --- Archetypes (Pillar 6) -----------------------------------
ok(PROC_ARCHETYPES.length === 4
  && PROC_ARCHETYPES.map((a) => a.id).join()
    === 'spire,gauntlet,citadel,labyrinth',
  'four archetypes: spire/gauntlet/citadel/labyrinth');
ok(new Set(PROC_ARCHETYPES.map((a) => `${a.cols}x${a.rows}`)).size
    === 4,
  'archetype topologies distinct (grid aspect/bend cadence)');
for (const a of PROC_ARCHETYPES) {
  ok(a.biomeBands.length === a.rows
    && a.biomeBands.every((b) => b >= 0 && b < BIOMES.length),
  `${a.id} biome-band palette covers its ${a.rows} rows`);
  ok(new Set(a.biomeBands).size >= 4,
    `${a.id} palette spans 4+ biomes`);
  for (const name of a.ecosystem) {
    ok(SPAWN_ALLOWLIST.has(name),
      `${a.id} ecosystem ${name} is spawnable`);
  }
  ok(a.gates >= 1 && a.ambushes >= 1 && a.timed >= 1
    && (a.loops === 'all' || a.loops >= 2),
  `${a.id} plans gate+ambush+timed set-pieces and loops`);
}
{
  // Daily rotation: consecutive UTC days always change
  // archetype, period 4, every archetype returns.
  const seq = [];
  for (let d = 0; d < 8; d++) {
    const key = new Date(Date.UTC(2027, 0, 1 + d))
      .toISOString().slice(0, 10);
    seq.push(procArchetypeForDateKey(key).id);
    ok(procArchetypeForSeed(`daily-${key}`).id === seq[d],
      `daily ${key} archetype from seed matches date key`);
    ok(dailyThemeForDateKey(key).archetype.id === seq[d],
      `daily ${key} theme announces its archetype`);
  }
  ok(seq.every((id, i) => i === 0 || id !== seq[i - 1]),
    'consecutive daily archetypes always differ');
  ok(seq.slice(0, 4).join() === seq.slice(4).join()
    && new Set(seq).size === 4,
  'daily archetype rotation has period 4, all four appear');
  ok(procArchetypeForDateKey('2026-02-30') === null,
    'no archetype for impossible dates');
  // Ordinary seeds hash across all four archetypes.
  const counts = {};
  for (let seed = 1; seed <= 400; seed++) {
    const id = procArchetypeForSeed(seed).id;
    counts[id] = (counts[id] ?? 0) + 1;
  }
  ok(Object.values(counts).every((n) => n >= 50),
    `seed archetype spread ${JSON.stringify(counts)}`);
  const direct = solveProcMap(generateProcMap('daily-2027-01-01'));
  ok(direct.finishReachable && direct.trapCells === 0,
    'solveProcMap direct export proves a daily map');
}

// --- Daily seed ----------------------------------------------
ok(dailyProcSeed(new Date(Date.UTC(2026, 11, 9)))
  === 'daily-2026-12-09', 'daily seed is the UTC date');
ok(/^#proc=[A-Za-z0-9_-]{1,32}$/.test(`#proc=${dailyProcSeed()}`),
  'daily seed fits the #proc route');

// --- 500 seeds: valid, reachable, lint clean, deterministic --
const ENEMIES = new Set([
  ...BIOMES.flatMap((b) => b.enemies),
  ...PROC_ARCHETYPES.flatMap((a) => a.ecosystem),
  ...ELITE_ENEMIES.map((e) => e.spawn),
  ...DAILY_ROSTER_THEMES.flatMap((t) => t.enemies),
]);
const ELITES = new Set(ELITE_ENEMIES.map((e) => e.spawn));
// Pacing arc shape: stages appear in flow order, never revisit
// an earlier stage, and every stage is present on the route.
{
  const seq = Array.from({ length: PROC_COLS * PROC_ROWS },
    (_, o) => procPacingStage(o).id);
  const order = PACING_STAGES.map((s) => s.id);
  ok(order.join() === 'warmup,mixed,gauntlet,climax,finish',
    'pacing arc is warmup->mixed->gauntlet->climax->finish');
  ok(seq.every((id, i) => i === 0
    || order.indexOf(id) >= order.indexOf(seq[i - 1])),
  'pacing stages never go backwards along the route');
  ok(new Set(seq).size === order.length,
    'every pacing stage present on the route');
  for (const e of ELITE_ENEMIES) {
    ok(SPAWN_ALLOWLIST.has(e.spawn), `${e.spawn} elite is spawnable`);
  }
  for (const t of DAILY_ROSTER_THEMES) {
    for (const name of t.enemies) {
      ok(SPAWN_ALLOWLIST.has(name), `${t.id} roster ${name} spawnable`);
    }
  }
}
let maxMs = 0;
let topEnemies = 0, botEnemies = 0, topSpikes = 0, botSpikes = 0;
let topLasers = 0, botLasers = 0;
let lasers = 0, maxObjects = 0;
let hazardChunks = 0, totalChunks = 0, minHazardChunks = Infinity;
let dualCells = 0, dualEligible = 0, minVariety = Infinity;
let maxEnemies = 0;
const newEnemyTotals = {};
const finaleBossesSeen = new Set();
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
  ok(lint.stats.optionalBosses === 1,
    `seed ${seed} finale linted as optional, not required`);
  ok(procMapHash(generateProcMap(seed)) === procMapHash(map),
    `seed ${seed} identical hash`);
  // Forward flow + hazard-on-route audit (Part 4): the route
  // never revisits or backtracks, bends only at row edges,
  // every room carries a threat, every hazard is on the floor
  // route with no platform bypass, corridor + checkpoints sane.
  const audit = auditProcMap(map, seed);
  const arch = procArchetypeForSeed(seed);
  ok(audit.archetype.id === arch.id
    && audit.routeCells === arch.cols * arch.rows
    && audit.revisits === 0 && audit.backtrackSegments === 0
    && audit.edgeReversals === arch.rows - 1,
  `seed ${seed} ${arch.id} forward flow (no backtrack/revisits)`);
  ok(audit.dropAlignments === arch.rows - 1
    && audit.straySlabGaps === 0 && audit.corridorBlocked === 0,
  `seed ${seed} drop shafts aligned, corridor clear`);
  ok(audit.coinsInSolid === 0,
    `seed ${seed} zero treasure coins in solid walls (${audit.coinsInSolid})`);
  // Set-pieces + loops placed per archetype plan, wiring matched.
  ok(audit.setPieces.doors
      === arch.gates + arch.ambushes + arch.timed
    && audit.setPieces.plates === arch.ambushes
    && audit.setPieces.timedSwitches === arch.timed
    && audit.setPieces.switches === arch.gates + arch.timed
    && audit.setPieces.shards === 1
    && audit.setPieces.linksMatched,
  `seed ${seed} ${arch.id} set-pieces `
  + JSON.stringify(audit.setPieces));
  ok(audit.loopRooms >= (arch.loops === 'all' ? 4 : arch.loops),
    `seed ${seed} risk/reward loop rooms ${audit.loopRooms}`);
  // Flow solver proof: gates solvable, shard/switches/plates
  // reachable, zero dead ends, clearance rules on the path.
  const solver = audit.solver;
  ok(solver.finishReachable && solver.shardReachable
    && solver.switchesReachable && solver.platesReachable
    && solver.gatesOpened === solver.links
    && solver.doors === audit.setPieces.doors,
  `seed ${seed} solver: finish/shard/switch/plate reachable, `
  + `gates ${solver.gatesOpened}/${solver.links} opened`);
  ok(solver.trapCells === 0 && solver.deadEndCells === 0
    && solver.maxRise <= 2 && solver.minHeadroom >= 3
    && audit.stairMinTread >= 3
    && solver.pathReversals === arch.rows - 1,
  `seed ${seed} solver: zero dead ends, rise ${solver.maxRise}, `
  + `headroom ${solver.minHeadroom}, tread ${audit.stairMinTread}, `
  + `path reversals ${solver.pathReversals} = row bends only`);
  ok(audit.chunksWithThreat === audit.chunksTotal - audit.restRooms
    && audit.chunksWithEnemy === audit.chunksTotal - audit.restRooms,
  `seed ${seed} every non-rest room threatened`);
  // Milestone 5 beats/signage/fairness/placement/finale.
  ok(audit.restRooms === 3 && audit.restCellsClean
    && audit.maxHighRun <= 6 && audit.restGapMax <= 6
    && audit.checkpointGapMaxTiles <= 96,
  `seed ${seed} 3 clean rest beats, max high run ${audit.maxHighRun}, `
  + `rest gap ${audit.restGapMax}, checkpoint gap `
  + `${audit.checkpointGapMaxTiles} tiles`);
  ok(audit.signCounts.rest === 3
    && audit.signCounts.drop === arch.rows - 1
    && audit.signCounts.continue === arch.rows - 1
    && audit.signCounts.finale >= 2,
  `seed ${seed} main-path signage ${JSON.stringify(audit.signCounts)}`);
  const hf = audit.hazardFairness;
  ok(hf.gapViolations === 0 && hf.minGap >= 3
    && hf.pocketViolations === 0
    && hf.checkpointViolations === 0
    && hf.enemyViolations === 0
    && hf.laserMinOff >= 1600 && hf.laserMaxOn <= 1850,
  `seed ${seed} hazard fairness ${JSON.stringify(hf)}`);
  const ep = audit.enemyPlacement;
  ok(ep.crossRowAggro === 0 && ep.longRangeInPocket === 0
    && ep.enemiesInCover === 0
    && ep.maxFirstSightPx <= PROC_AGGRO_CAP_PX
    && ep.pointBlankSight === 0 && ep.minFirstSightPx >= 160
    && ep.separationViolations === 0 && ep.minEnemySep >= 3
    && ep.checkpointViolations === 0
    && ep.maxEffectiveRange <= PROC_AGGRO_CAP_PX
    && ep.totalEnemies < 48,
  `seed ${seed} on-screen placement ${JSON.stringify(ep)}`);
  const fin = audit.finale;
  ok(fin.bossMatchesSeed && fin.optional && fin.reachable
    && fin.portalPairLinked && fin.portalPastFinish
    && fin.returnPortalInAnnex
    && fin.interiorW === 34 && fin.interiorH === 32
    && fin.rewardShard && fin.rewardCoins >= 3,
  `seed ${seed} optional finale ${JSON.stringify(fin)}`);
  ok(audit.hazardsTotal > 0
    && audit.hazardsOnRoute === audit.hazardsTotal
    && audit.platformOverHazard === 0
    && audit.threatsOverShaft === 0,
  `seed ${seed} hazards on route, no platform bypass/shaft threats`);
  ok(audit.checkpointsOrdered && audit.spawnAtRouteStart
    && audit.finishAtRouteEnd,
  `seed ${seed} checkpoints ordered, spawn/finish at route ends`);
  // Flow/quality linter (Pillar 4): pacing arc content, zero
  // dead-end cutoffs / forced backtracking, main-path hazards,
  // enemy variety, dual-line presence.
  ok(audit.deadEndCutoffs === 0 && audit.offRouteCells === 0,
    `seed ${seed} zero dead-end cutoffs/off-route cells`);
  for (const st of PACING_STAGES) {
    ok(audit.stages[st.id].cells > 0,
      `seed ${seed} stage ${st.id} present`);
  }
  ok(audit.stages.gauntlet.hazardCells
      >= audit.stages.gauntlet.cells
        - audit.stages.gauntlet.restCells
    && audit.stages.climax.hazardCells
      >= audit.stages.climax.cells
        - audit.stages.climax.restCells,
  `seed ${seed} gauntlet+climax hazards on the flow line`);
  ok(audit.stages.warmup.enemies <= audit.stages.warmup.cells * 1.34
    && audit.stages.climax.enemies / audit.stages.climax.cells
      > audit.stages.warmup.enemies / audit.stages.warmup.cells,
  `seed ${seed} warm-up calm, climax denser`);
  ok(audit.stages.mixed.enemies
      >= (audit.stages.mixed.cells
        - audit.stages.mixed.restCells) * 2
    && audit.stages.mixed.distinctEnemies >= 3,
  `seed ${seed} mixed stage: 2+/room, 3+ enemy types`);
  ok(audit.enemyVariety >= 8 && audit.climaxElite >= 1,
    `seed ${seed} enemy variety ${audit.enemyVariety}, climax elite`);
  ok(audit.dualLineCells >= 3,
    `seed ${seed} dual-line rooms ${audit.dualLineCells}`);
  for (const [k, v] of Object.entries(
      audit.enemyPlacement.newEnemyCounts)) {
    newEnemyTotals[k] = (newEnemyTotals[k] ?? 0) + v;
  }
  finaleBossesSeen.add(audit.finale.boss);
  dualCells += audit.dualLineCells;
  dualEligible += audit.dualLineEligible;
  minVariety = Math.min(minVariety, audit.enemyVariety);
  hazardChunks += audit.chunksWithHazard;
  totalChunks += audit.chunksTotal;
  minHazardChunks = Math.min(minHazardChunks, audit.chunksWithHazard);
  const objects = map.layers.find((l) => l.objects).objects;
  maxObjects = Math.max(maxObjects, objects.length);
  maxEnemies = Math.max(maxEnemies,
    objects.filter((o) => ENEMIES.has(o.name)).length);
  const routeOrder = new Map(procLayout(seed).route
    .map((c) => [`${c.row},${c.col}`, c.order]));
  for (const o of objects) {
    const row = Math.min(arch.rows - 1, Math.max(0,
      Math.floor((o.y / 32 - 2) / CHUNK_H)));
    const col = Math.min(arch.cols - 1,
      Math.floor(o.x / 32 / CHUNK_W));
    const order = routeOrder.get(`${row},${col}`) ?? 0;
    const top = order < arch.cols * arch.rows / 2;
    if (ENEMIES.has(o.name)) {
      // Enemy type from its row's biome pool, the archetype
      // ecosystem overlay, or the elite pool.
      ok(BIOMES[arch.biomeBands[row]].enemies.includes(o.name)
        || arch.ecosystem.includes(o.name)
        || ELITES.has(o.name),
        `seed ${seed} ${o.name} in ${arch.id} row ${row} pool`);
      if (top) topEnemies++; else botEnemies++;
    } else if (o.name === 'spawnSpikes') {
      if (top) topSpikes++; else botSpikes++;
    } else if (o.name === 'spawnLaser') {
      lasers++;
      if (top) topLasers++; else botLasers++;
      ok(arch.biomeBands[row] >= 3,
        `seed ${seed} laser only deep`);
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
// Density scaling sampled over the 500 seeds by route half
// (archetypes have different row counts): the deeper half of
// the route carries clearly more enemies and spikes.
ok(botEnemies > topEnemies * 1.15,
  `enemy density scales (route top half ${topEnemies}, `
  + `bottom half ${botEnemies})`);
// Deep hazards convert to lasers (slate/ember), so density
// scaling is measured on total floor hazards, not spikes alone.
ok(botSpikes + botLasers > (topSpikes + topLasers) * 1.3,
  `hazard density scales (top ${topSpikes + topLasers}, `
  + `bottom ${botSpikes + botLasers})`);
// Hazard-on-route coverage across all 500 seeds: most rooms
// carry a spike bed / laser on the route, every map has a
// solid floor of them, and enemy count stays under the
// multiplayer broadcast cap the danger curve is sized for.
ok(hazardChunks / totalChunks >= 0.6,
  `hazard room coverage ${(hazardChunks / totalChunks).toFixed(2)} >= 0.60`);
ok(minHazardChunks >= 6,
  `every map has 6+ hazard rooms (min ${minHazardChunks})`);
ok(maxEnemies < 48, `enemy count under MP cap (max ${maxEnemies})`);
ok(lasers > 0, 'deep biomes place lasers');
ok(dualCells / dualEligible >= 0.65,
  `dual-line presence rate ${(dualCells / dualEligible).toFixed(2)} `
  + '>= 0.65 of eligible rooms');
ok(minVariety >= 8, `min enemy variety per map ${minVariety} >= 8`);
ok(maxObjects < 2000, `object count sane (max ${maxObjects})`);
// Pre-Milestone-B enemies keep the original >=100 floor;
// Milestone B's four share pools with more types, so their
// justified floor is >=60 (still proves real placement).
for (const spawn of ['spawnKite', 'spawnAnvil', 'spawnMetronome',
    'spawnPrism', 'spawnUrchin', 'spawnGimbal', 'spawnPlumb',
    'spawnTrestle', 'spawnAbacus']) {
  ok((newEnemyTotals[spawn] ?? 0) >= 100,
    `${spawn} placed across 500 seeds (${newEnemyTotals[spawn]})`);
}
for (const spawn of ['spawnPennant', 'spawnSluice',
    'spawnTrowel', 'spawnKiln']) {
  ok((newEnemyTotals[spawn] ?? 0) >= 60,
    `${spawn} placed across 500 seeds (${newEnemyTotals[spawn]})`);
}
ok(finaleBossesSeen.size === FINALE_BOSSES.length,
  `all ${FINALE_BOSSES.length} finale bosses rotate across seeds`);
for (const b of BIOMES) {
  ok(gidsSeen.has(b.gid), `${b.id} palette gid ${b.gid} used`);
}

// Solver sweep: 500 more seeds (1000 total with the full-check
// loop above, plus 365 daily dates below) proven solvable by
// the flow solver alone — set-pieces, loops, zero dead ends.
{
  const archCounts = {};
  for (let seed = 501; seed <= 1000; seed++) {
    const map = generateProcMap(seed);
    const audit = auditProcMap(map, seed);
    const solver = audit.solver;
    archCounts[audit.archetype.id] =
      (archCounts[audit.archetype.id] ?? 0) + 1;
    ok(solver.finishReachable && solver.shardReachable
      && solver.switchesReachable && solver.platesReachable
      && solver.gatesOpened === solver.links
      && solver.trapCells === 0 && solver.deadEndCells === 0
      && solver.maxRise <= 2 && solver.minHeadroom >= 3
      && audit.stairMinTread >= 3
      && audit.corridorBlocked === 0
      && audit.platformOverHazard === 0
      && audit.setPieces.linksMatched
      && audit.setPieces.shards === 1
      && audit.restRooms === 3 && audit.maxHighRun <= 6
      && audit.hazardFairness.gapViolations === 0
      && audit.hazardFairness.enemyViolations === 0
      && audit.hazardFairness.checkpointViolations === 0
      && audit.enemyPlacement.crossRowAggro === 0
      && audit.enemyPlacement.enemiesInCover === 0
      && audit.enemyPlacement.separationViolations === 0
      && audit.enemyPlacement.checkpointViolations === 0
      && audit.restGapMax <= 6
      && audit.checkpointGapMaxTiles <= 96
      && solver.pathReversals === audit.archetype.rows - 1
      && audit.finale.optional && audit.finale.reachable
      && audit.finale.bossMatchesSeed,
    `solver sweep seed ${seed} ${audit.archetype.id} solvable, `
    + 'zero dead ends, fair hazards, optional finale');
    if (seed % 100 === 0) {
      ok(procMapHash(generateProcMap(seed)) === procMapHash(map),
        `solver sweep seed ${seed} deterministic`);
    }
  }
  ok(Object.keys(archCounts).length === 4
    && Object.values(archCounts).every((n) => n >= 80),
  `solver sweep covers all archetypes ${JSON.stringify(archCounts)}`);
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

// A year of Daily Maps: every date's map flows forward with
// hazards on route, and consecutive days differ.
{
  let dailyHazardChunks = 0, dailyChunks = 0, prevHash = null;
  let prevArch = null;
  const dailyArchCounts = {};
  for (let d = 0; d < 365; d++) {
    const key = new Date(Date.UTC(2027, 0, 1 + d))
      .toISOString().slice(0, 10);
    const seed = `daily-${key}`;
    const map = generateProcMap(seed);
    const audit = auditProcMap(map, seed);
    ok(audit.backtrackSegments === 0 && audit.revisits === 0
      && audit.chunksWithThreat
        === audit.chunksTotal - audit.restRooms
      && audit.hazardsOnRoute === audit.hazardsTotal
      && audit.platformOverHazard === 0
      && audit.threatsOverShaft === 0
      && audit.corridorBlocked === 0,
    `daily ${key} forward flow + hazards on route`);
    const hash = procMapHash(map);
    ok(hash !== prevHash, `daily ${key} differs from previous day`);
    const theme = dailyThemeForDateKey(key);
    ok(theme && audit.theme?.hudLine === theme.hudLine
      && theme.lines.length === 6
      && theme.finale.spawn === audit.finale.boss
      && theme.archetype.id === audit.archetype.id
      && audit.archetype.id !== prevArch,
    `daily ${key} archetype rotates, theme announced`);
    prevArch = audit.archetype.id;
    dailyArchCounts[prevArch] = (dailyArchCounts[prevArch] ?? 0) + 1;
    ok(audit.solver.finishReachable && audit.solver.shardReachable
      && audit.solver.gatesOpened === audit.solver.links
      && audit.solver.trapCells === 0
      && audit.setPieces.shards === 1
      && audit.setPieces.linksMatched,
    `daily ${key} solver proof (gates, shard, zero dead ends)`);
    ok(audit.finishElite >= 1 && audit.climaxElite >= 1
      && audit.deadEndCutoffs === 0
      && audit.restRooms === 3 && audit.maxHighRun <= 6
      && audit.hazardFairness.gapViolations === 0
      && audit.hazardFairness.pocketViolations === 0
      && audit.hazardFairness.enemyViolations === 0
      && audit.enemyPlacement.crossRowAggro === 0
      && audit.enemyPlacement.longRangeInPocket === 0
      && audit.enemyPlacement.enemiesInCover === 0
      && audit.enemyPlacement.separationViolations === 0
      && audit.enemyPlacement.checkpointViolations === 0
      && audit.restGapMax <= 6
      && audit.checkpointGapMaxTiles <= 96
      && audit.solver.pathReversals === audit.archetype.rows - 1
      && audit.finale.optional && audit.finale.reachable
      && audit.finale.portalPastFinish,
    `daily ${key} mini + climax elite, rest beats, fair `
    + 'hazards, optional deterministic finale');
    if (theme.hazardSurge.level >= 1) {
      ok(audit.stages.mixed.hazardCells
          >= audit.stages.mixed.cells
            - audit.stages.mixed.restCells,
        `daily ${key} hazard surge covers mixed rooms`);
    }
    prevHash = hash;
    dailyHazardChunks += audit.chunksWithHazard;
    dailyChunks += audit.chunksTotal;
  }
  ok(dailyHazardChunks / dailyChunks >= 0.6,
    'daily hazard room coverage >= 0.60 over a year');
  ok(Object.keys(dailyArchCounts).length === 4
    && Object.values(dailyArchCounts).every((n) => n >= 85),
  `year of dailies rotates archetypes ${JSON.stringify(dailyArchCounts)}`);
  // Route shape: start edge is seeded (both directions occur),
  // direction alternates every row.
  const dirsSeen = new Set();
  for (let seed = 1; seed <= 50; seed++) {
    const { dirs } = procLayout(seed);
    dirsSeen.add(dirs[0]);
    ok(dirs.every((dir, i) => i === 0 || dir === -dirs[i - 1]),
      `seed ${seed} row direction alternates at bends`);
  }
  ok(dirsSeen.size === 2, 'both serpentine start directions occur');
}

// Combat feel + wall LOS present in Daily rooms (Part 2 system):
// ProceduralLevel is a BaseGame scene and its enemies are the
// biome-pool BaseEnemy spawns, so hit flash/spark/tick and the
// LOS initiation gate apply by construction. Pin the wiring and
// the LOS rule itself against a fake wall layer.
{
  const sceneSrc = readFileSync(
    new URL('../src/scenes/ProceduralLevel.js', import.meta.url), 'utf8');
  ok(/extends BaseGame/.test(sceneSrc),
    'ProceduralLevel extends BaseGame (combat feel wiring)');
  const enemySrc = readFileSync(
    new URL('../src/things/_baseEnemy.js', import.meta.url), 'utf8');
  ok(enemySrc.includes('onEnemyHit') && enemySrc.includes('hasLineOfSight'),
    'biome enemies carry hit feel + LOS gate');
  const { hasLineOfSight, firstWallHit } =
    await import('../src/things/combatFeel.js');
  const wallScene = { walls: { getTileAtWorldXY: (x) =>
    (x >= 160 && x < 192 ? { index: 157 } : null) } };
  ok(!hasLineOfSight(wallScene, 32, 100, 320, 100)
    && firstWallHit(wallScene, 32, 100, 320, 100) !== null,
    'LOS blocked by a solid wall tile (cover works in daily halls)');
  ok(hasLineOfSight(wallScene, 32, 100, 128, 100),
    'LOS clear with no wall between');
  // Close range: a 70px segment crossing the one 32px tile is
  // blocked (the old <48px clear + 20px end-skip let it through),
  // and the truncation point lands before the wall face.
  const closeHit = firstWallHit(wallScene, 141, 100, 211, 100);
  ok(!hasLineOfSight(wallScene, 141, 100, 211, 100)
    && closeHit !== null && closeHit.x < 160,
    'LOS blocked by a thin wall at close range (70px segment)');
  ok(hasLineOfSight(wallScene, 32, 100, 72, 100),
    'LOS clear on a short segment with no wall between');
  // Hugging the wall face on the same side must not self-block,
  // even if a centre grazes 2px inside the tile edge.
  ok(hasLineOfSight(wallScene, 158, 100, 90, 100)
    && hasLineOfSight(wallScene, 90, 100, 162, 100),
    'LOS clear with an endpoint hugging the wall face');
}

console.log(`test_procgen: ${passed} checks passed `
  + `(1000 solver seeds + 365 daily dates, ${CHUNKS.length} chunks/`
  + `${BIOMES.length} biomes, hazard rooms `
  + `${(hazardChunks / totalChunks).toFixed(2)}, dual-line `
  + `${(dualCells / dualEligible).toFixed(2)} of eligible, `
  + `min variety ${minVariety}, enemies top `
  + `${topEnemies} vs bottom ${botEnemies}, `
  + `max gen ${maxMs.toFixed(1)}ms)`);

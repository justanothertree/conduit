// Editor play-test loop tests (Part 3): palette completeness vs
// the spawn registry, inline validation messages, and the full
// in-page loop in headless Chromium at 360px portrait — search,
// place, play from cursor, ghost recording, P snap-back with
// map/camera/palette/undo preserved, play from spawn, race-mode
// restrictions. Hermetic like smoke: builds with a dead server URL.
//
// Usage: node tools/test_editor.mjs [--no-build]
// Exit 0 = clean, 1 = failures, 2 = setup missing.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';
import {
  computeClearance, extractRegion, pasteRegion, flipRegion,
  flipClipboard, STAMPS, applyStamp, generateStarterBlueprint,
  computeDesignOverlay, analyzeGhost, AGGRO_RANGES,
  WIRE_ENEMY_TYPES, WIRE_BOSS_TYPES, wireObjects, unwireObject,
  listWires, wireColor, parseEncounterWaves, formatEncounterWaves,
  BIOMES, mapBiome, applyBiome, autoTrimDecor, computeFlowStats,
  stampSpec, transformSpec, applyTemplateSpec, clipboardToSpec,
  moduleRotationBlock,
  sanitizeUserTemplate, parseUserTemplates, serializeUserTemplates,
  USER_TEMPLATE_CAPS, STUDIO_RACE_BANNED,
  MODULE_KEYS, MODULE_BOSS_BEARING, MODULE_CAPS,
} from '../src/domStuff/editorTools.js';
import {
  SNAP_TELEGRAPHS, RECT_BOSS_TELEGRAPHS, OLDER_BOSS_TELEGRAPHS,
  GATEWRIGHT, LAMPLIGHTER, EXAMINER, gatewrightBands,
  lamplighterPools, examinerPattern, telegraphPreviewFor,
  telegraphPhaseAt, tidegateBands, TIDEGATE_TIERS,
  meridianWalls, greenhouseVines, observatorySteps,
} from '../src/things/telegraphDefs.js';
import { COOP_EDITOR_TEMPLATES, coopAnchorForRect,
  MODULE_KEYS as RUNTIME_MODULE_KEYS,
  MODULE_BOSS_BEARING as RUNTIME_BOSS_BEARING,
} from '../src/things/coopEncounters.js';
import { AmbushTrigger, EncounterZone, CoopModule, PuzzleDoor,
  puzzleSnapshot, applyPuzzleSnapshot }
  from '../src/things/puzzlePieces.js';
import {
  validateMapStructure,
  parseEncounterWaves as serverParseWaves,
  WIRE_ENEMY_TYPES as serverWireEnemies,
  WIRE_BOSS_TYPES as serverWireBosses,
  MODULE_KEYS as serverModuleKeys,
  MODULE_BOSS_BEARING as serverBossBearing,
} from '../server/mapValidation.js';

const REPO = new URL('..', import.meta.url).pathname;
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log(`  ok ${msg}`); };

// ---------- static palette/registry audit ----------
console.log('palette vs registry:');
const editorSrc = readFileSync(join(REPO, 'src/domStuff/editor.js'), 'utf8');
const baseSrc = readFileSync(join(REPO, 'src/scenes/_basegame.js'), 'utf8');
const serverSrc = readFileSync(join(REPO, 'server/mapValidation.js'), 'utf8');

const paletteBlock = editorSrc.match(/const OBJECT_TYPES = \[([\s\S]*?)\n\];/)[1];
const palette = [...paletteBlock.matchAll(
  /\['(spawn[A-Za-z0-9]+)', '([^']+)', '[^']+', '([^']+)'/g)]
  .map((m) => ({ name: m[1], label: m[2], tag: m[3] }));
const paletteNames = palette.map((p) => p.name);
ok(new Set(paletteNames).size === paletteNames.length, 'palette names unique');
ok(new Set(palette.map((p) => p.tag)).size === palette.length,
  'palette marker tags unique (no ST/SP collisions)');

const allowlist = (src) => new Set(
  [...src.match(/SPAWN_ALLOWLIST = new Set\(\[([\s\S]*?)\]\)/)[1]
    .matchAll(/'(spawn[A-Za-z0-9]+)'/g)].map((m) => m[1]));
const clientAllow = allowlist(baseSrc);
const serverAllow = allowlist(serverSrc);
for (const name of clientAllow) {
  ok(paletteNames.includes(name), `${name} placeable in palette`);
}
for (const name of paletteNames) {
  ok(clientAllow.has(name) && serverAllow.has(name),
    `${name} in client+server registries`);
}
for (const label of ['Bellcrab', 'Strider', 'Spool', 'Cinder', 'Tick', 'Gloam',
  'Clapper', 'Mirrorling', 'Latch',
  'Glasswright', 'Clockwright', 'Lamplighter', 'Tollkeeper',
  'Mirrorwright', 'Gatewright', 'Checkerboard King', 'Moonkeeper',
  'Carouselle', 'Furnace Heart', 'Starweaver', 'Examiner', 'Loomweaver',
  'Floodwarden', 'Bellwright', 'Orrery', 'Counterweight', 'Sniper',
  'Sunman']) {
  ok(palette.some((p) => p.label === label), `${label} browsable by label`);
}

const catBlock = editorSrc.match(/const OBJECT_CATEGORIES = \[([\s\S]*?)\n\];/)[1];
const categories = {};
for (const m of catBlock.matchAll(/\['(\w+)', \[([\s\S]*?)\]\]/g)) {
  categories[m[1]] = [...m[2].matchAll(/'(spawn[A-Za-z0-9]+)'/g)].map((x) => x[1]);
}
const categorised = Object.values(categories).flat();
ok(categorised.length === paletteNames.length
  && new Set(categorised).size === paletteNames.length
  && paletteNames.every((n) => categorised.includes(n)),
  'every palette object in exactly one category');

const enemySet = new Set(
  [...editorSrc.match(/ENEMY_SPAWN_NAMES = new Set\(\[([\s\S]*?)\]\)/)[1]
    .matchAll(/'(spawn[A-Za-z0-9]+)'/g)].map((m) => m[1]));
const enemyPalette = [...categories.Enemies, ...categories.Bosses].sort();
assert.deepEqual(enemyPalette, [...enemySet].sort());
passed++; console.log('  ok race ban set == Enemies+Bosses palette');
ok(enemySet.has('spawnBoss15'), 'Floodwarden (spawnBoss15) banned in race maps');
ok(enemySet.has('spawnBoss20') && enemySet.has('spawnBoss21')
  && enemySet.has('spawnTick') && enemySet.has('spawnGloam'),
  'Clockwright/Lamplighter/Tick/Gloam banned in race maps');
ok(enemySet.has('spawnBoss22') && enemySet.has('spawnBoss23')
  && enemySet.has('spawnBoss24') && enemySet.has('spawnClapper')
  && enemySet.has('spawnMirrorling') && enemySet.has('spawnLatch'),
  'Tollkeeper/Mirrorwright/Gatewright + signatures banned in race maps');
ok(['spawnBoss25','spawnBoss26','spawnBoss27','spawnBoss28','spawnBoss29','spawnBoss30']
  .every((n) => enemySet.has(n)),
  'six crazy bosses banned in race maps');

// Start clearance wiring: cursor and spawn starts in EditorLevel
// must go through the clearance helper (the browser loop below
// drives both embedded cases end to end).
const editorLevelSrc = readFileSync(
  join(REPO, 'src/scenes/EditorLevel.js'), 'utf8');
ok(/export function findClearEditorStart/.test(editorLevelSrc)
  && (editorLevelSrc.match(/_clearEditorStart\(/g) ?? []).length >= 3,
  'cursor + spawn starts clearance-checked in EditorLevel');

// ---------- maker's playground (pure, node) ----------
console.log("maker's playground:");
function blankMap(w = 80, h = 40) {
  const layer = (id, name) => ({
    data: new Array(w * h).fill(0), height: h, id, name,
    opacity: 1, type: 'tilelayer', visible: true, width: w, x: 0, y: 0,
  });
  return {
    width: w, height: h, nextobjectid: 1,
    layers: [layer(1, 'layer1'), layer(2, 'layer2'),
      { id: 3, name: 'objects', type: 'objectgroup', objects: [] },
      layer(4, 'walls'), layer(5, 'walls2')],
  };
}
const objsOf = (m) => m.layers.find((l) => l.name === 'objects').objects;
const propVal = (o, n) => (o.properties || []).find((p) => p.name === n)?.value;
const ENEMIES = new Set([...enemySet]);

for (const stamp of STAMPS) {
  const m = blankMap();
  const res = applyStamp(m, stamp.id, 5, 5, { enemyNames: ENEMIES });
  ok(res.added > 0 && res.tiles > 0, `${stamp.label} stamp places tiles+objects`);
  ok(computeClearance(m).size === 0,
    `${stamp.label} stamp is clearance-clean on empty ground`);
}
{
  const m = blankMap();
  applyStamp(m, 'switch-gate', 5, 5, { enemyNames: ENEMIES });
  const sw = objsOf(m).find((o) => o.name === 'spawnSwitch');
  const door = objsOf(m).find((o) => o.name === 'spawnDoor');
  ok(propVal(sw, 'link') && propVal(sw, 'link') === propVal(door, 'link'),
    'switch-gate stamp switch+door share a link');
  applyStamp(m, 'switch-gate', 40, 5, { enemyNames: ENEMIES });
  const links = objsOf(m).filter((o) => o.name === 'spawnSwitch')
    .map((o) => propVal(o, 'link'));
  ok(new Set(links).size === 2, 'second switch-gate gets a fresh link id');
  const race = blankMap();
  const res = applyStamp(race, 'boss-room', 5, 5,
    { race: true, enemyNames: ENEMIES });
  ok(res.stripped === 1
    && !objsOf(race).some((o) => ENEMIES.has(o.name)),
    'boss-room stamp strips the boss in race mode');
  const adv = blankMap();
  applyStamp(adv, 'boss-room', 5, 5, { enemyNames: ENEMIES });
  ok(objsOf(adv).some((o) => o.name === 'spawnBoss20'),
    'boss-room stamp places Clockwright');
  const arena = blankMap();
  applyStamp(arena, 'arena', 5, 5, { enemyNames: ENEMIES });
  ok(objsOf(arena).some((o) => o.name === 'spawnTick'),
    'arena stamp places a Tick');
}
{
  // Copy/paste wiring: links, portals, checkpoints, shards and
  // the spawn singleton all remap instead of colliding.
  const m = blankMap();
  const put = (name, tx, ty, props = null, rotation = 0) => {
    const o = { height: 32, id: m.nextobjectid++, name, rotation,
      type: '', visible: true, width: 32,
      x: tx * 32 + 16, y: ty * 32 + 16 };
    if (props) o.properties = props;
    objsOf(m).push(o);
    return o;
  };
  const P = (name, type, value) => ({ name, type, value });
  put('spawnPlayer', 2, 2);
  put('spawnSwitch', 5, 5, [P('link', 'string', 'a'), P('duration', 'int', 0)]);
  put('spawnDoor', 8, 5, [P('link', 'string', 'a'), P('height', 'int', 4)]);
  put('spawnPortal', 5, 8, [P('index', 'int', 1), P('otherPortal', 'int', 2)]);
  put('spawnPortal', 8, 8, [P('index', 'int', 2), P('otherPortal', 'int', 1)]);
  put('spawnCheckpoint', 6, 8, [P('index', 'int', 0)]);
  put('spawnShard', 7, 8, [P('id', 'string', 'custom-1')]);
  m.layers.find((l) => l.name === 'walls').data[6 * 80 + 6] = 157;
  const clip = extractRegion(m, { x0: 4, y0: 4, x1: 9, y1: 9 });
  ok(clip.w === 6 && clip.objects.length === 6, 'region copy captures objects');
  const res = pasteRegion(m, clip, 30, 20, { enemyNames: ENEMIES });
  ok(res.added === 6, 'paste lands every copied object');
  const switches = objsOf(m).filter((o) => o.name === 'spawnSwitch');
  const doors = objsOf(m).filter((o) => o.name === 'spawnDoor');
  ok(propVal(switches[1], 'link') !== 'a'
    && propVal(switches[1], 'link') === propVal(doors[1], 'link'),
    'pasted switch+door relink to each other, not the originals');
  const portals = objsOf(m).filter((o) => o.name === 'spawnPortal');
  ok(propVal(portals[2], 'index') === 3
    && propVal(portals[2], 'otherPortal') === 4
    && propVal(portals[3], 'index') === 4
    && propVal(portals[3], 'otherPortal') === 3,
    'pasted portal pair gets fresh consecutive indices');
  const cps = objsOf(m).filter((o) => o.name === 'spawnCheckpoint');
  ok(propVal(cps[1], 'index') === 1, 'pasted checkpoint index continues');
  const shards = objsOf(m).filter((o) => o.name === 'spawnShard');
  ok(propVal(shards[1], 'id') !== propVal(shards[0], 'id'),
    'pasted shard gets a fresh id');
  ok(m.layers.find((l) => l.name === 'walls').data[22 * 80 + 32] === 157,
    'paste lands tiles at the offset');
  // Spawn singleton: pasting a spawn moves it, never duplicates.
  const spawnClip = extractRegion(m, { x0: 2, y0: 2, x1: 2, y1: 2 });
  pasteRegion(m, spawnClip, 50, 30, { enemyNames: ENEMIES });
  const spawns = objsOf(m).filter((o) => o.name === 'spawnPlayer');
  ok(spawns.length === 1 && spawns[0].x === 50 * 32 + 16,
    'pasted spawn moves the singleton');
  // Race paste strips enemies.
  const raceClip = extractRegion(m, { x0: 4, y0: 4, x1: 9, y1: 9 });
  const raceRes = pasteRegion(m, raceClip, 60, 5,
    { race: true, enemyNames: ENEMIES });
  ok(raceRes.stripped === 0, 'race paste of puzzle pieces strips nothing');
}
{
  // Flip in place: tiles mirror, booster aim mirrors, platform
  // travel flips, links stay wired to the same objects.
  const m = blankMap();
  const walls = m.layers.find((l) => l.name === 'walls').data;
  walls[5 * 80 + 5] = 157;
  const booster = { height: 32, id: 1, name: 'spawnBooster', rotation: 90,
    type: '', visible: true, width: 32, x: 6 * 32 + 16, y: 5 * 32 + 16,
    properties: [{ name: 'power', type: 'int', value: 1000 }] };
  const platform = { height: 32, id: 2, name: 'spawnMovingPlatform',
    rotation: 0, type: '', visible: true, width: 32,
    x: 7 * 32 + 16, y: 8 * 32 + 16,
    properties: [{ name: 'dx', type: 'int', value: 6 },
      { name: 'dy', type: 'int', value: -2 }] };
  objsOf(m).push(booster, platform);
  m.nextobjectid = 3;
  flipRegion(m, { x0: 5, y0: 5, x1: 9, y1: 9 }, 'h');
  ok(walls[5 * 80 + 9] === ((157 ^ 0x80000000) >>> 0)
    && walls[5 * 80 + 5] === 0,
    'flip mirrors tiles and toggles the Tiled flip flag');
  // Milestone A fix 8: flipped gids stay unsigned through
  // extract/flip (signed |0 made them negative and the
  // server rejected the map), and the server validates the
  // stripped base gid while preserving the stored value.
  ok(walls[5 * 80 + 9] > 0x80000000,
    'flipped gid is unsigned, not negative');
  const flipClip = extractRegion(m, { x0: 9, y0: 5, x1: 9, y1: 5 });
  ok(flipClip.layers.walls[0] === ((157 ^ 0x80000000) >>> 0),
    'extractRegion preserves unsigned flipped gid');
  flipClipboard(flipClip, 'h');
  ok(flipClip.layers.walls[0] === 157,
    'flipClipboard toggles the flag back to the base gid');
  ok(booster.x === 8 * 32 + 16 && booster.rotation === -90,
    'flip mirrors booster position and aim (right -> left)');
  ok(propVal(platform, 'dx') === -6 && propVal(platform, 'dy') === -2,
    'flip H negates platform dx only');
  const clip = extractRegion(m, { x0: 5, y0: 5, x1: 9, y1: 9 });
  flipClipboard(clip, 'v');
  ok(clip.objects.find((o) => o.name === 'spawnMovingPlatform')
    .properties.find((p) => p.name === 'dy').value === 2,
    'flip V on the clipboard negates platform dy');
}
{
  const a = generateStarterBlueprint('test-seed');
  const b = generateStarterBlueprint('test-seed');
  const c = generateStarterBlueprint('other-seed');
  ok(JSON.stringify(a) === JSON.stringify(b),
    'blueprint is deterministic per seed');
  ok(JSON.stringify(a) !== JSON.stringify(c), 'blueprint varies by seed');
  const names = objsOf(a).map((o) => o.name);
  ok(names.includes('spawnPlayer') && names.includes('spawnFinishLine'),
    'blueprint has spawn and finish');
  ok(names.some((n) => ENEMIES.has(n))
    && names.includes('spawnSpikes'),
    'blueprint has enemies and hazards');
}
{
  // Design overlay: reach, unreachable ledge, blind drop, LOS.
  const m = blankMap(60, 40);
  const walls = m.layers.find((l) => l.name === 'walls').data;
  for (let x = 0; x < 30; x++) walls[20 * 60 + x] = 157;   // main floor
  for (let x = 40; x < 46; x++) walls[38 * 60 + x] = 157;  // pit bottom
  for (let x = 5; x < 9; x++) walls[10 * 60 + x] = 157;    // high ledge
  walls[19 * 60 + 20] = 157; walls[18 * 60 + 20] = 157;    // LOS wall
  walls[17 * 60 + 20] = 157; walls[16 * 60 + 20] = 157;
  objsOf(m).push(
    { name: 'spawnPlayer', x: 3 * 32 + 16, y: 19 * 32 + 16, id: 1 },
    { name: 'spawnTurret', x: 15 * 32 + 16, y: 19 * 32 + 16, id: 2 },
    { name: 'spawnBoss20', x: 25 * 32 + 16, y: 19 * 32 + 16, id: 3 });
  const ov = computeDesignOverlay(m, ENEMIES);
  ok(ov.reach.has('10,20'), 'overlay marks the spawn floor reachable');
  ok(ov.unreachable.some((s) => s.y === 10),
    'overlay flags the 10-high ledge unreachable by plain jump');
  ok(ov.blindDrops.some((d) => d.x === 30 && d.drop > 8),
    'overlay flags the deep pit edge as a blind drop');
  const turret = ov.aggro.find((a) => a.name === 'spawnTurret');
  ok(turret && turret.range === AGGRO_RANGES.spawnTurret,
    'turret aggro uses its fire range');
  // Ray 0 points due right, straight at the wall column.
  ok(turret.polygon[0][0] <= 20 * 32 + 16,
    'aggro/LOS polygon is truncated by the wall');
  const boss = ov.aggro.find((a) => a.name === 'spawnBoss20');
  ok(boss && boss.boss && boss.range > 450,
    'boss aggro is the wide arena ring');
}
{
  const slow = Array.from({ length: 40 }, (_, i) => [100 + (i % 3), 100]);
  const run = Array.from({ length: 20 }, (_, i) => [100 + i * 30, 100]);
  const ghost = [...run, ...slow, ['d', 700, 100], null,
    [100, 100], null, [900, 100]];
  const analysis = analyzeGhost(ghost);
  ok(analysis.deaths.some((d) => !d.inferred && d.x === 700),
    'ghost analysis finds the explicit death marker');
  ok(analysis.deaths.some((d) => d.inferred),
    'ghost analysis infers a legacy death/teleport break');
  ok(analysis.slowdowns.length >= 1
    && analysis.slowdowns[0].seconds >= 2,
    'ghost analysis highlights the slowdown');
}


// ---------- Editor Studio (Pillar 5, pure + server) ----------
console.log('editor studio (wiring/encounter/biome/flow):');
{
  // Mirror audit: enemy/boss type lists agree across editorTools,
  // puzzlePieces runtime and server validation.
  const puzzleSrc = readFileSync(
    join(REPO, 'src/things/puzzlePieces.js'), 'utf8');
  const typeList = (src, name) => new Set(
    [...src.match(new RegExp(`${name} = (?:new Set\\()?\\[([\\s\\S]*?)\\]`))[1]
      .matchAll(/'([a-z][a-z0-9]*)'/g)].map((m) => m[1]));
  assert.deepEqual([...typeList(puzzleSrc, 'WIRE_ENEMY_TYPES')].sort(),
    [...WIRE_ENEMY_TYPES].sort());
  passed++; console.log('  ok wire enemy types mirror editorTools<->puzzlePieces');
  assert.deepEqual([...serverWireEnemies].sort(), [...WIRE_ENEMY_TYPES].sort());
  passed++; console.log('  ok wire enemy types mirror editorTools<->server');
  assert.deepEqual([...serverWireBosses].sort(), [...WIRE_BOSS_TYPES].sort());
  passed++; console.log('  ok wire boss types mirror editorTools<->server');
  for (const b of ['boss25', 'boss26', 'boss27', 'boss28',
      'boss29', 'boss30', 'boss31', 'boss32', 'boss33',
      'boss34', 'boss35', 'boss36', 'boss37', 'boss38', 'boss39']) {
    ok(WIRE_BOSS_TYPES.includes(b) && serverWireBosses.has(b),
      `wire boss types include ${b} (editor + server)`);
    ok(!parseEncounterWaves(b).error
      && !serverParseWaves(b).error,
      `encounter waves accept ${b} (editor + server)`);
  }
  for (const e of ['kite', 'anvil', 'metronome', 'prism', 'urchin',
      'gimbal', 'plumb', 'trestle', 'abacus', 'pennant', 'sluice',
      'trowel', 'kiln']) {
    ok(WIRE_ENEMY_TYPES.includes(e) && serverWireEnemies.has(e),
      `wire enemy types include ${e} (editor + server)`);
    ok(!parseEncounterWaves(e).error
      && !serverParseWaves(e).error,
      `encounter waves accept ${e} (editor + server)`);
  }
  ok(categories.Puzzle.includes('spawnSpawner')
    && categories.Puzzle.includes('spawnAmbushTrigger')
    && categories.Puzzle.includes('spawnEncounterZone'),
  'studio pieces in Puzzle palette category');
  ok(!enemySet.has('spawnSpawner'),
    'studio pieces not in enemy set (separate race ban)');
}
{
  const P = (name, type, value) => ({ name, type, value });
  const m = blankMap();
  const put = (name, tx, ty, props = null) => {
    const o = { height: 32, id: m.nextobjectid++, name, rotation: 0,
      type: '', visible: true, width: 32,
      x: tx * 32 + 16, y: ty * 32 + 16 };
    if (props) o.properties = props;
    objsOf(m).push(o);
    return o;
  };
  const sw = put('spawnSwitch', 5, 5, [P('link', 'string', 'a')]);
  const door = put('spawnDoor', 8, 5, [P('key', 'string', 'gold')]);
  const spawner = put('spawnSpawner', 11, 5,
    [P('enemy', 'string', 'tick'), P('count', 'int', 3)]);
  const spikes = put('spawnSpikes', 14, 5, [P('width', 'int', 2)]);
  const res = wireObjects(m, sw.id, spawner.id);
  ok(res.link === 'a' && propVal(spawner, 'link') === 'a',
    'wire switch->spawner shares the source link');
  const res2 = wireObjects(m, sw.id, door.id);
  ok(res2.convertedKeyDoor && propVal(door, 'link') === 'a'
    && propVal(door, 'key') === undefined,
  'wiring a key door converts it to a link door');
  const ambush = put('spawnAmbushTrigger', 20, 5,
    [P('width', 'int', 12), P('height', 'int', 8)]);
  const res3 = wireObjects(m, ambush.id, spikes.id);
  ok(/^wire-\d+$/.test(res3.link)
    && propVal(ambush, 'link') === propVal(spikes, 'link'),
  'wire ambush->spikes mints a fresh shared link');
  ok(wireObjects(m, spawner.id, door.id).error,
    'target cannot drive a wire');
  ok(wireObjects(m, sw.id, sw.id).error, 'cannot wire to itself');
  const wires = listWires(m);
  ok(wires.length === 2
    && wires.find((w) => w.link === 'a').targets.length === 2,
  'listWires groups sources/targets by link');
  ok(wireColor('a') === wireColor('a') && wireColor('a').startsWith('#'),
    'wire colour deterministic');
  ok(unwireObject(m, spawner.id) && !propVal(spawner, 'link')
    && !unwireObject(m, spawner.id),
  'unwire removes the link exactly once');
}
{
  const parsed = parseEncounterWaves('duck:3,turret;boss9;tick:2');
  ok(!parsed.error && parsed.waves.length === 3
    && parsed.total === 7 && parsed.bosses === 1,
  'waves spec parses groups/waves/boss');
  ok(formatEncounterWaves(parsed.waves) === 'duck:3,turret;boss9;tick:2',
    'waves spec round-trips');
  for (const [spec, why] of [
    ['', 'empty'], ['nope:2', 'unknown type'], ['duck:13', 'count cap'],
    ['duck:12,bat:1', 'per-wave cap'],
    ['duck:12;duck:12;duck:12', 'total cap'],
    ['boss9:2', 'boss count'], ['boss9;boss10;boss11', 'boss total cap'],
    ['duck;duck;duck;duck;duck;duck', 'wave cap'],
    ['duck<script>', 'junk token'],
  ]) {
    ok(!!parseEncounterWaves(spec).error, `waves spec rejects ${why}`);
    ok(!!serverParseWaves(spec).error, `server waves parser rejects ${why}`);
  }
  ok(!serverParseWaves('duck:3;boss20').error,
    'server waves parser accepts a valid spec');
}
{
  // Biome: geometry preserved, flip flags kept, idempotent,
  // trim only on decor layer, user decor survives, re-trim on
  // biome switch.
  const m = blankMap(40, 24);
  const walls = m.layers.find((l) => l.name === 'walls').data;
  const decor = m.layers.find((l) => l.name === 'layer2').data;
  for (let x = 0; x < 40; x++) walls[20 * 40 + x] = 157;
  walls[19 * 40 + 5] = 157 | 0x80000000; // flipped wall
  walls[18 * 40 + 8] = 219;              // grass-top art: keep
  decor[19 * 40 + 10] = 533;             // user decor: keep
  const solidBefore = walls.map((g) => (g ? 1 : 0)).join('');
  const res = applyBiome(m, 'crystal');
  ok(res.changed > 0 && mapBiome(m) === 'crystal',
    'biome applies + records on map');
  ok(walls.map((g) => (g ? 1 : 0)).join('') === solidBefore,
    'biome preserves solid geometry exactly');
  ok((walls[19 * 40 + 5] & 0x80000000) !== 0
    && BIOMES.crystal.walls.includes(walls[19 * 40 + 5] & 0x1fffffff),
  'biome re-skin keeps Tiled flip flags');
  ok(walls[18 * 40 + 8] === 219, 'biome leaves non-plain wall art alone');
  const again = applyBiome(m, 'crystal');
  ok(again.changed === 0, 'biome re-apply is idempotent');
  ok(applyBiome(m, 'nope') === null, 'unknown biome rejected');
  const trim = autoTrimDecor(m, 'crystal');
  ok(trim.changed > 0 && decor[19 * 40 + 10] === 533,
    'auto-trim adds decor, preserves user decor');
  ok(walls.map((g) => (g ? 1 : 0)).join('') === solidBefore,
    'auto-trim preserves geometry');
  const trimGids = new Set(Object.values(BIOMES).map((b) => b.trim));
  ok(decor.some((g) => g === BIOMES.crystal.trim),
    'trim uses the biome trim gid');
  autoTrimDecor(m, 'ember');
  ok(decor.some((g) => g === BIOMES.ember.trim)
    && !decor.some((g) => g === BIOMES.crystal.trim),
  'switching biome re-trims old trim cells');
  ok(decor.every((g) => !g || g === 533 || trimGids.has(g)),
    'trim writes only trim gids');
}
{
  // Flow stats: estimate, density, warnings, plain-jump label.
  const m = blankMap(60, 40);
  const walls = m.layers.find((l) => l.name === 'walls').data;
  for (let x = 0; x < 30; x++) walls[20 * 60 + x] = 157;
  for (let x = 40; x < 46; x++) walls[38 * 60 + x] = 157;
  for (let x = 5; x < 9; x++) walls[10 * 60 + x] = 157;
  const put = (name, tx, ty, props = null) => {
    const o = { height: 32, id: m.nextobjectid++, name, rotation: 0,
      type: '', visible: true, width: 32,
      x: tx * 32 + 16, y: ty * 32 + 16 };
    if (props) o.properties = props;
    objsOf(m).push(o);
    return o;
  };
  put('spawnPlayer', 2, 19);
  put('spawnFinishLine', 28, 19);
  for (let i = 0; i < 9; i++) put('spawnDuck', 6 + i, 19);
  put('spawnSpawner', 24, 19,
    [{ name: 'link', type: 'string', value: 'orphan' }]);
  const flow = computeFlowStats(m, ENEMIES);
  ok(flow.estSeconds > 10, `flow est clear time (${flow.estSeconds}s)`);
  ok(flow.enemyCount === 9 && flow.hottestWindow === 9,
    'flow counts enemies + hottest window');
  ok(flow.densityPer100Surfaces > 0, 'flow density computed');
  ok(flow.blindDrops >= 1 && flow.unreachableSurfaces >= 1,
    'flow flags blind drops + unreachable surfaces');
  ok(flow.warnings.some((w) => w.includes('plain jump'))
    && flow.warnings.some((w) => w.includes('enemy spike'))
    && flow.warnings.some((w) => w.includes('orphan')),
  'flow warnings cover reachability, spike, orphan wire');
  ok(flow.model.includes('plain-jump'), 'flow model labelled plain-jump');
}
{
  // Server structure validation for studio content.
  const studioMap = (objects, mode = null, biome = null) => {
    const m = blankMap(60, 30);
    const walls = m.layers.find((l) => l.name === 'walls').data;
    for (let x = 0; x < 60; x++) walls[28 * 60 + x] = 157;
    m.tilewidth = 32; m.tileheight = 32; m.orientation = 'orthogonal';
    for (const layer of m.layers) {
      layer.opacity = 1; layer.visible = true; layer.x = 0; layer.y = 0;
      if (layer.type === 'tilelayer') { layer.width = 60; layer.height = 30; }
    }
    objsOf(m).push(...objects);
    const props = [];
    if (mode) props.push({ name: 'mode', type: 'string', value: mode });
    if (biome) props.push({ name: 'biome', type: 'string', value: biome });
    if (props.length) m.properties = props;
    return m;
  };
  const P = (name, type, value) => ({ name, type, value });
  const O = (id, name, tx, ty, props = null) => {
    const o = { height: 32, id, name, rotation: 0, type: '',
      visible: true, width: 32, x: tx * 32 + 16, y: ty * 32 + 16 };
    if (props) o.properties = props;
    return o;
  };
  const base = [O(1, 'spawnPlayer', 3, 27), O(2, 'spawnFinishLine', 55, 27)];
  const good = studioMap([...base,
    O(3, 'spawnSwitch', 8, 27, [P('link', 'string', 'a')]),
    O(4, 'spawnSpawner', 12, 27,
      [P('link', 'string', 'a'), P('enemy', 'string', 'tick'),
        P('count', 'int', 3), P('interval', 'float', 0.8)]),
    O(5, 'spawnAmbushTrigger', 20, 24,
      [P('link', 'string', 'amb'), P('width', 'int', 12),
        P('height', 'int', 8)]),
    O(6, 'spawnDoor', 28, 27, [P('link', 'string', 'amb')]),
    O(7, 'spawnEncounterZone', 42, 22,
      [P('link', 'string', 'ez'), P('width', 'int', 16),
        P('height', 'int', 10), P('waves', 'string', 'duck:3;boss9')]),
    O(8, 'spawnSpikes', 50, 27,
      [P('link', 'string', 'ez'), P('width', 'int', 2)]),
  ], null, 'crystal');
  ok(!validateMapStructure(good).error,
    'server accepts wired studio map + biome');
  const bad = (objects, mode, biome, why) => {
    const res = validateMapStructure(studioMap(objects, mode, biome));
    ok(!!res.error, `server rejects ${why} (${res.error})`);
  };
  bad([...base, O(3, 'spawnSpawner', 8, 27,
    [P('link', 'string', 'x'), P('enemy', 'string', 'duck')])],
  null, null, 'spawner with no wire source');
  bad([...base,
    O(3, 'spawnSwitch', 8, 27, [P('link', 'string', 'a')]),
    O(4, 'spawnSpawner', 12, 27,
      [P('link', 'string', 'a'), P('enemy', 'string', 'dragon')])],
  null, null, 'spawner unknown enemy');
  bad([...base,
    O(3, 'spawnSwitch', 8, 27, [P('link', 'string', 'a')]),
    O(4, 'spawnSpawner', 12, 27,
      [P('link', 'string', 'a'), P('enemy', 'string', 'boss9'),
        P('count', 'int', 4)])],
  null, null, 'boss spawner count > 1');
  bad([...base, O(3, 'spawnEncounterZone', 20, 22,
    [P('waves', 'string', 'duck:99')])], null, null, 'bad waves spec');
  bad([...base, O(3, 'spawnEncounterZone', 20, 22,
    [P('waves', 'string', 'duck:2'), P('width', 'int', 99)])],
  null, null, 'encounter width over cap');
  bad([...base, ...Array.from({ length: 9 }, (_, i) =>
    O(10 + i, 'spawnEncounterZone', 10 + i * 4, 22,
      [P('waves', 'string', 'duck')]))],
  null, null, 'too many encounter zones');
  bad([...base, O(3, 'spawnSpawner', 8, 27,
    [P('link', 'string', 'a'), P('enemy', 'string', 'duck')])],
  'race', null, 'spawner in race map');
  bad([...base, O(3, 'spawnEncounterZone', 20, 22,
    [P('waves', 'string', 'duck')])], 'race', null,
  'encounter zone in race map');
  bad(base, null, 'lava-world', 'unknown biome');
  // Inverted wired hazard with no source is legal (live while off).
  const inverted = studioMap([...base,
    O(3, 'spawnSpikes', 20, 27,
      [P('link', 'string', 'safe'), P('invert', 'bool', true)])]);
  ok(!validateMapStructure(inverted).error,
    'server accepts inverted wired spikes without source');
}


// ---------- Milestone A fix 6: puzzle co-op logic ----------
console.log('milestone A puzzle encounter/ambush:');
{
  // Mock scene: chainable graphics/text, event registry,
  // sound stub for playSound (document/Phaser globals).
  globalThis.document ??= { visibilityState: 'visible' };
  globalThis.Phaser ??= { Math: { Between: () => 0 } };
  const chain = () => new Proxy({}, {
    get: (t, k) => (k === 'body' ? { enable: false }
      : (...a) => chain()),
  });
  const mockScene = () => {
    const listeners = {};
    return {
      player: { x: 0, y: 0 },
      network: { isHost: () => true, otherPlayers: {} },
      time: { now: 0, delayedCall: () => ({ remove() {} }) },
      events: {
        on: (ev, fn) => { (listeners[ev] ??= []).push(fn); },
        once: (ev, fn) => { (listeners[ev] ??= []).push(fn); },
        off: () => {},
      },
      add: {
        graphics: () => chain(),
        text: () => chain(),
        zone: () => ({ body: { enable: false },
          destroy() {} }),
      },
      physics: { add: {
        existing: () => {},
        collider: () => ({ destroy() {} }),
      } },
      sound: { add: () => ({ play() {}, isPlaying: false }) },
      spawnManager: {
        netEnemies: new Map(),
        spawnWired: (type, x, y, netId) => ({
          x, y, netId, active: true, dead: false }),
      },
    };
  };
  const P = (name, type, value) => ({ name, type, value });
  // Ambush: placed enemy dead but a linked spawner inside
  // the zone has not fired -> must not clear. Then pending
  // spawns / live spawned enemies also block; all dead clears.
  {
    const scene = mockScene();
    const placed = { x: 500, y: 500, netId: 'placed',
      active: true, dead: false };
    scene.spawnManager.netEnemies.set('placed', placed);
    const ambush = new AmbushTrigger(scene, 500, 500, {
      properties: [P('link', 'string', 'amb'),
        P('width', 'int', 12), P('height', 'int', 8)] });
    const spawner = { netKind: 'spawner', link: 'wake',
      cx: 520, cy: 500, fireSeq: 0, pendingSpawns: 0,
      spawned: [] };
    scene.puzzleBus.pieces.push(spawner);
    ambush.step();
    placed.dead = true;
    ambush.step();
    ok(!ambush.cleared,
      'ambush waits for unfired linked spawner in zone');
    const spawned = { x: 520, y: 500, netId: 'spawned1',
      active: true, dead: false };
    spawner.fireSeq = 1;
    spawner.pendingSpawns = 1;
    spawner.spawned = [{ enemy: spawned, netId: 'spawned1' }];
    ambush.step();
    ok(!ambush.cleared,
      'ambush waits for pending spawner batch + live spawn');
    spawner.pendingSpawns = 0;
    spawned.dead = true;
    ambush.step();
    ok(ambush.cleared,
      'ambush clears once every intended enemy is dead');
  }
  // Ambush strays: only initially-placed + own-spawner
  // enemies count. A stray wandering in after the first
  // tick must not hold (or arm) the trigger.
  {
    const scene = mockScene();
    const placed = { x: 500, y: 500, netId: 'placed2',
      active: true, dead: false };
    scene.spawnManager.netEnemies.set('placed2', placed);
    const ambush = new AmbushTrigger(scene, 500, 500, {
      properties: [P('link', 'string', 'amb2'),
        P('width', 'int', 12), P('height', 'int', 8)] });
    ambush.step();
    const stray = { x: 510, y: 500, netId: 'stray',
      active: true, dead: false };
    scene.spawnManager.netEnemies.set('stray', stray);
    placed.dead = true;
    ambush.step();
    ok(ambush.cleared && ambush.tracked.length === 1,
      'ambush ignores stray that wandered in after snapshot');
  }
  {
    const scene = mockScene();
    const ambush = new AmbushTrigger(scene, 500, 500, {
      properties: [P('link', 'string', 'amb3'),
        P('width', 'int', 12), P('height', 'int', 8)] });
    ambush.step(); // empty snapshot
    const stray = { x: 500, y: 500, netId: 'stray2',
      active: true, dead: false };
    scene.spawnManager.netEnemies.set('stray2', stray);
    // Spawner OUTSIDE the zone delivering into it: also not
    // intended (only in-zone spawners are the zone's own).
    scene.puzzleBus.pieces.push({ netKind: 'spawner',
      link: 'wake', cx: 100, cy: 100, fireSeq: 1,
      pendingSpawns: 0,
      spawned: [{ enemy: stray, netId: 'stray2' }] });
    ambush.step();
    stray.dead = true;
    ambush.step();
    ok(!ambush.cleared && ambush.tracked.length === 0,
      'ambush never arms on strays / outside spawner');
  }
  // Encounter: host outside, guest ghost inside -> host
  // starts and locks; both out -> unlocks (no soft-lock).
  {
    const scene = mockScene();
    scene.player = { x: 0, y: 0 };
    scene.network.otherPlayers = {
      guest1: { x: 500, y: 500, isDowned: false } };
    const zone = new EncounterZone(scene, 500, 500, {
      properties: [P('link', 'string', 'ez'),
        P('width', 'int', 20), P('height', 'int', 10),
        P('waves', 'string', 'duck:1')] });
    zone.step(0);
    ok(zone.state === 'active',
      'encounter host starts when guest enters');
    zone.step(100);
    ok(zone.locked === true,
      'encounter barriers lock while guest inside');
    scene.network.otherPlayers.guest1.x = 0;
    scene.network.otherPlayers.guest1.y = 0;
    zone.step(200);
    ok(zone.locked === false,
      'encounter unlocks when both players are out (respawn)');
  }
}

// ---------- Milestone B: encounter modules ----------
console.log('milestone B encounter modules:');
{
  // Mirror audit: module keys/boss-bearing/caps agree across
  // editorTools, coopEncounters runtime and server validation.
  assert.deepEqual([...MODULE_KEYS].sort(),
    [...RUNTIME_MODULE_KEYS].sort());
  passed++; console.log('  ok module keys mirror editorTools<->runtime');
  assert.deepEqual([...serverModuleKeys].sort(),
    [...MODULE_KEYS].sort());
  passed++; console.log('  ok module keys mirror editorTools<->server');
  assert.deepEqual([...MODULE_BOSS_BEARING].sort(),
    [...RUNTIME_BOSS_BEARING].sort());
  assert.deepEqual([...serverBossBearing].sort(),
    [...MODULE_BOSS_BEARING].sort());
  passed++; console.log('  ok boss-bearing modules mirror everywhere');
  ok(MODULE_CAPS.modules === 4 && MODULE_CAPS.bossBearing === 2,
    'module caps 4 total / 2 boss-bearing (provisional)');
  ok(categories.Puzzle.includes('spawnCoopModule'),
    'module in Puzzle palette category');
  ok(STUDIO_RACE_BANNED.has('spawnCoopModule'),
    'modules race-banned (all spawn enemies)');
  ok(COOP_EDITOR_TEMPLATES.every(
    (t) => t.type === 'spawnCoopModule' && t.module === t.encounter),
  'co-op editor templates are module placements');

  const P = (name, type, value) => ({ name, type, value });
  // Every coop/boss template places a real module wired to a
  // door; a second placement gets a fresh link (round-trip).
  for (const [stampId, moduleKey] of [
    ['coop-twin-bells', 'twinBells'],
    ['coop-crossfire-plates', 'crossfirePlates'],
    ['coop-lantern-escort', 'lanternEscort'],
    ['coop-divided-choir', 'dividedChoir'],
    ['coop-torch-relay', 'torchRelay'],
    ['coop-ward-siege', 'wardSiege'],
    ['coop-mirror-hunt', 'mirrorHunt'],
    ['coop-signal-plates', 'signalPlates'],
    ['coop-vault-relay', 'vaultRelay'],
    ['boss-module', 'boss'],
  ]) {
    const m = blankMap(100, 50);
    applyStamp(m, stampId, 5, 5, { enemyNames: new Set() });
    const mod = objsOf(m).find((o) => o.name === 'spawnCoopModule');
    const door = objsOf(m).find((o) => o.name === 'spawnDoor');
    ok(mod && propVal(mod, 'module') === moduleKey
      && door && propVal(mod, 'link') === propVal(door, 'link')
      && propVal(mod, 'width') >= 12 && propVal(mod, 'height') >= 6,
    `${stampId} places ${moduleKey} module wired to exit door`);
    applyStamp(m, stampId, 55, 5, { enemyNames: new Set() });
    const links = objsOf(m)
      .filter((o) => o.name === 'spawnCoopModule')
      .map((o) => propVal(o, 'link'));
    ok(links.length === 2 && new Set(links).size === 2,
      `${stampId} second placement gets a fresh module link`);
  }
  // Rotate 90° is BLOCKED for module templates: 28x12 would
  // become 12x28, outside the server's 12-40 x 6-20 module
  // dims. Dims/footprint stay, reason is player-facing;
  // 180° and flips stay allowed.
  {
    const spec = stampSpec('coop-twin-bells');
    const rot = transformSpec(spec, { rot: 1 });
    const mod = rot.objects.find((o) => o.name === 'spawnCoopModule');
    ok(propVal({ properties: mod.props }, 'width') === 28
      && propVal({ properties: mod.props }, 'height') === 12
      && rot.w === spec.w && rot.h === spec.h,
    '90° rotation blocked: module dims/footprint unchanged');
    ok(/can't rotate 90°/.test(rot.rotationBlocked ?? '')
      && /12–40 wide × 6–20 tall/.test(rot.rotationBlocked)
      && moduleRotationBlock(spec) === rot.rotationBlocked,
    'module rotation block carries the player-facing reason');
    const rot2 = transformSpec(spec, { rot: 2 });
    const mod2 = rot2.objects.find(
      (o) => o.name === 'spawnCoopModule');
    ok(!rot2.rotationBlocked
      && propVal({ properties: mod2.props }, 'width') === 28
      && propVal({ properties: mod2.props }, 'height') === 12,
    '180° rotation still allowed for module templates');
    const m = blankMap(100, 50);
    objsOf(m).push(
      { height: 32, id: 900, name: 'spawnPlayer', rotation: 0,
        type: '', visible: true, width: 32, x: 64, y: 64 },
      { height: 32, id: 901, name: 'spawnFinishLine', rotation: 0,
        type: '', visible: true, width: 32, x: 96, y: 64 });
    m.nextobjectid = 902;
    applyTemplateSpec(m, spec, 5, 5,
      { enemyNames: new Set(), transform: { rot: 1 } });
    const placed = objsOf(m).find(
      (o) => o.name === 'spawnCoopModule');
    ok(propVal(placed, 'width') === 28
      && propVal(placed, 'height') === 12
      && !validateMapStructure(m).error,
    'placing a 90°-rotated module template stays publishable');
  }
  // Fix 5: boss/conduit anchors clamp inside a minimum-height
  // (6-tile = 192px) module; tall modules keep arena offsets.
  {
    const short = coopAnchorForRect(
      { x0: 0, x1: 28 * 32, y0: 0, y1: 192 });
    ok(short.boss.y >= 32 && short.boss.y < 192
      && short.westConduit.y > 0 && short.eastConduit.y > 0
      && short.west.y < 192 && short.lanternY < 192,
    `short module anchors inside rect (boss y=${short.boss.y})`);
    const tall = coopAnchorForRect(
      { x0: 0, x1: 28 * 32, y0: 0, y1: 384 });
    ok(tall.boss.y === 384 - 256
      && tall.westConduit.y === 384 - 192,
    'tall module keeps original boss/conduit offsets');
  }
  // Fix 8 (static half; browser half below): flipped gids
  // survive normalizeMap via >>> 0, never | 0.
  ok(editorSrc.includes('data[i] >>> 0')
    && !editorSrc.includes('data[i] | 0'),
  'editor load/import keeps Tiled flip flags (>>> 0)');
  // Fix 3 (static half): rematch arming refuses module-owned
  // bosses and pooled re-activate clears the stamp/wrapper.
  {
    const baseSrc2 = readFileSync(
      join(REPO, 'src/things/_baseEnemy.js'), 'utf8');
    ok(baseSrc2.includes('this._moduleOwned')
      && baseSrc2.includes("startsWith('module:')")
      && baseSrc2.includes('this._moduleOwned = false'),
    'module-owned bosses get no rematch trigger');
  }
  // Wire tool: module is a source.
  {
    const m = blankMap();
    const put = (name, tx, ty, props = null) => {
      const o = { height: 32, id: m.nextobjectid++, name,
        rotation: 0, type: '', visible: true, width: 32,
        x: tx * 32 + 16, y: ty * 32 + 16 };
      if (props) o.properties = props;
      objsOf(m).push(o);
      return o;
    };
    const mod = put('spawnCoopModule', 10, 10,
      [P('module', 'string', 'twinBells')]);
    const door = put('spawnDoor', 20, 10,
      [P('height', 'int', 4)]);
    const res = wireObjects(m, mod.id, door.id);
    ok(!res.error && propVal(mod, 'link')
      && propVal(mod, 'link') === propVal(door, 'link'),
    'wire module->door shares the clear link');
  }
  // Server validation: good module map accepted; unknown
  // module / bad boss / bad size / caps / race rejected.
  {
    const studioMap = (objects, mode = null) => {
      const m = blankMap(60, 30);
      const walls = m.layers.find((l) => l.name === 'walls').data;
      for (let x = 0; x < 60; x++) walls[28 * 60 + x] = 157;
      m.tilewidth = 32; m.tileheight = 32;
      m.orientation = 'orthogonal';
      for (const layer of m.layers) {
        layer.opacity = 1; layer.visible = true;
        layer.x = 0; layer.y = 0;
        if (layer.type === 'tilelayer') {
          layer.width = 60; layer.height = 30;
        }
      }
      if (mode) {
        m.properties = [{ name: 'mode', type: 'string',
          value: mode }];
      }
      objsOf(m).push(...objects);
      return m;
    };
    const O = (id, name, tx, ty, props = null) => {
      const o = { height: 32, id, name, rotation: 0, type: '',
        visible: true, width: 32, x: tx * 32 + 16,
        y: ty * 32 + 16 };
      if (props) o.properties = props;
      return o;
    };
    const base = [
      O(1, 'spawnPlayer', 2, 27),
      O(2, 'spawnFinishLine', 56, 27),
    ];
    const modObj = (id, tx, moduleKey, extra = []) => O(
      id, 'spawnCoopModule', tx, 20, [
        P('module', 'string', moduleKey),
        P('link', 'string', `m${id}`),
        P('width', 'int', 28), P('height', 'int', 12), ...extra]);
    const good = studioMap([...base, modObj(3, 20, 'twinBells'),
      O(4, 'spawnDoor', 40, 27,
        [P('link', 'string', 'm3'), P('height', 'int', 4)])]);
    ok(!validateMapStructure(good).error,
      'server accepts module + wired door map');
    const bad = (objects, mode, why) => {
      const res = validateMapStructure(studioMap(objects, mode));
      ok(!!res.error, `server rejects ${why} (${res.error})`);
    };
    bad([...base, modObj(3, 20, 'dragon')], null,
      'unknown module');
    bad([...base, modObj(3, 20, 'boss',
      [P('boss', 'string', 'dragon')])], null,
      'module unknown boss type');
    bad([...base, O(3, 'spawnCoopModule', 20, 20, [
      P('module', 'string', 'twinBells'),
      P('width', 'int', 8), P('height', 'int', 12)])], null,
      'module width under minimum');
    bad([...base, O(3, 'spawnCoopModule', 20, 20, [
      P('module', 'string', 'twinBells'),
      P('width', 'int', 28), P('height', 'int', 99)])], null,
      'module height over cap');
    bad([...base,
      ...[0, 1, 2, 3, 4].map((i) => modObj(10 + i, 8 + i * 9,
        'twinBells'))], null, 'too many modules');
    bad([...base,
      modObj(10, 10, 'dividedChoir'),
      modObj(11, 25, 'boss', [P('boss', 'string', 'boss31')]),
      modObj(12, 40, 'boss', [P('boss', 'string', 'boss32')]),
    ], null, 'too many boss-bearing modules');
    bad([...base, modObj(3, 20, 'twinBells')], 'race',
      'module in race map');
    bad([...base, modObj(3, 20, 'boss',
      [P('boss', 'string', 'boss31')])], 'race',
      'boss module in race map');
  }
  // Runtime (mock scene): solo twin bells clear + door wire,
  // choir shield, boss module clear hook, fail/cooldown/retry,
  // guest snapshot parity + adoption.
  {
    globalThis.document ??= { visibilityState: 'visible' };
    globalThis.Phaser ??= { Math: { Between: () => 0 } };
    const chain = () => new Proxy({}, {
      get: (t, k) => (k === 'body' ? { enable: false }
        : (...a) => chain()),
    });
    const mockScene = (host = true) => {
      const listeners = {};
      const scene = {
        scene: { key: 'EditorLevel' },
        player: { x: 0, y: 0, alive: true, downed: false },
        network: { isHost: () => host,
          socket: { connected: true, emit() {} },
          otherPlayers: {} },
        time: { now: 0, delayedCall: () => ({ remove() {} }) },
        events: {
          on: (ev, fn) => { (listeners[ev] ??= []).push(fn); },
          once: (ev, fn) => { (listeners[ev] ??= []).push(fn); },
          off: () => {},
        },
        add: {
          graphics: () => chain(),
          text: () => chain(),
          zone: () => ({ body: { enable: false, reset() {} },
            destroy() {} }),
        },
        physics: { add: {
          existing: () => {},
          collider: () => ({ destroy() {} }),
          overlap: () => ({ destroy() {} }),
        } },
        sound: { add: () => ({ play() {}, isPlaying: false }) },
        tweens: { add: () => ({ stop() {}, isPlaying: () => false }) },
        spawnManager: {
          netEnemies: new Map(),
          spawnWired: (type, x, y, netId) => {
            const e = { x, y, netId, active: true, dead: false,
              health: 100, maxHealth: 100,
              TakeDamage: () => 'hit',
              die() { this.dead = true; this.active = false; },
              deactivate() { this.active = false; } };
            scene.spawnManager.netEnemies.set(netId, e);
            return e;
          },
        },
      };
      return scene;
    };
    const modProps = (moduleKey, extra = []) => ({
      properties: [
        P('module', 'string', moduleKey),
        P('link', 'string', 'mod'),
        P('width', 'int', 28), P('height', 'int', 12), ...extra],
    });
    // Twin bells solo: enter, scaled, two rounds, clear, door.
    {
      const scene = mockScene();
      scene.player.x = 500; scene.player.y = 620;
      const door = new PuzzleDoor(scene, 1100, 620, {
        properties: [P('link', 'string', 'mod'),
          P('height', 'int', 4)] });
      const mod = new CoopModule(scene, 500, 500,
        modProps('twinBells'));
      mod.step(0, 16);
      ok(mod.state === 'active' && mod.coopState.scaled
        && mod.locked, 'twin bells module starts scaled solo + locks');
      const killTarget = (slot) => {
        mod.targetEnemies[slot].dead = true;
        mod.targetEnemies[slot].active = false;
      };
      killTarget('west'); mod.step(100, 16);
      ok(!!mod.targetEnemies.east?.active,
        'solo east bell wakes after west falls');
      killTarget('east'); mod.step(200, 16);
      ok(mod.coopState.round === 2
        && !!mod.targetEnemies.west?.active,
      'twin bells module round 2 respawns bells');
      killTarget('west'); mod.step(300, 16);
      killTarget('east'); mod.step(400, 16);
      ok(mod.state === 'cleared' && !mod.locked
        && door.wantOpen === true,
      'twin bells module clears, unlocks, opens wired door');
    }
    // Divided choir: shield blocks, conduit drops it, boss dies.
    {
      const scene = mockScene();
      scene.player.x = 500; scene.player.y = 620;
      const mod = new CoopModule(scene, 500, 500,
        modProps('dividedChoir'));
      mod.step(0, 16);
      ok(mod.state === 'active' && mod.coopState.shielded
        && mod.bossEnemy?.active,
      'choir module spawns shielded boss');
      ok(mod.bossEnemy.TakeDamage(10) === false,
        'choir shield blocks boss damage in module');
      mod.targetEnemies.west.dead = true;
      mod.targetEnemies.west.active = false;
      mod.step(100, 16);
      ok(mod.coopState.shielded === false
        && mod.bossEnemy.TakeDamage(10) === 'hit',
      'solo conduit break drops module shield');
      mod.bossEnemy.dead = true;
      mod.bossEnemy.active = false;
      mod.step(200, 16);
      ok(mod.state === 'cleared', 'choir module clears on boss death');
    }
    // Boss module + clear hook; fail/cooldown/retry (twin bells
    // timer expiry unlocks, step-out re-arms).
    {
      const scene = mockScene();
      scene.player.x = 500; scene.player.y = 620;
      let hook = 0;
      scene.onCoopModuleCleared = () => { hook++; };
      const mod = new CoopModule(scene, 500, 500,
        modProps('boss', [P('boss', 'string', 'boss31')]));
      mod.step(0, 16);
      ok(mod.state === 'active' && mod.bossEnemy?.active
        && mod.locked, 'boss module starts + locks gates');
      mod.bossEnemy.die();
      mod.step(100, 16);
      ok(mod.state === 'cleared' && hook === 1 && !mod.locked,
        'boss module clears + fires scene hook');
    }
    {
      const scene = mockScene();
      scene.player.x = 500; scene.player.y = 620;
      const mod = new CoopModule(scene, 500, 500,
        modProps('twinBells'));
      mod.step(0, 16);
      mod.coopState.timerMs = 10;
      mod.step(100, 50);
      ok(mod.state === 'cooldown' && !mod.locked,
        'module timeout fails open (no soft-lock)');
      mod.step(200, 16);
      ok(mod.state === 'cooldown',
        'module stays in cooldown while player inside');
      scene.player.x = 0; scene.player.y = 0;
      mod.step(300, 16);
      ok(mod.state === 'idle', 'module re-arms after everyone steps out');
      scene.player.x = 500; scene.player.y = 620;
      mod.step(400, 16);
      ok(mod.state === 'active', 'module retries on re-entry');
    }
    // Guest parity: host snapshot row -> guest module state,
    // objective/roles, barrier lock; forged snapshot clamped;
    // guest adopts when it becomes authority.
    {
      const hostScene = mockScene(true);
      hostScene.player.x = 500; hostScene.player.y = 620;
      hostScene.network.otherPlayers = {
        g1: { x: 700, y: 620, isDowned: false,
          myData: { scene: 'EditorLevel' } } };
      const hostMod = new CoopModule(hostScene, 500, 500,
        modProps('twinBells'));
      hostMod.step(0, 16);
      ok(hostMod.coopState.coop && !hostMod.coopState.scaled,
        'module with partner present runs split-role (not scaled)');
      const rows = puzzleSnapshot(hostScene);
      const row = rows.find((r) => r.kind === 'module');
      ok(row && row.state === 1 && row.m?.key === 'twinBells'
        && row.m.roles.host === 'west'
        && row.m.roles.guest === 'east',
      'host module snapshot row carries roles/objective');
      const guestScene = mockScene(false);
      guestScene.player.x = 700; guestScene.player.y = 620;
      const guestMod = new CoopModule(guestScene, 500, 500,
        modProps('twinBells'));
      applyPuzzleSnapshot(guestScene, rows);
      guestMod.step(100, 16);
      ok(guestMod.state === 'active'
        && guestMod.guestSnap?.objective
          === hostMod.coopState.objective
        && guestMod.locked,
      'guest module parity: active, same objective, gates locked');
      // Forged snapshot: unknown key rejected, numbers clamped.
      guestMod.applyNetState(1, null,
        { key: 'dragon', objective: '<b>x</b>' });
      ok(guestMod.guestSnap.key === 'twinBells',
        'forged module snapshot key rejected on guest');
      guestMod.applyNetState(1, null, {
        key: 'twinBells', phase: 'active', timerMs: 1e12,
        objective: 'x'.repeat(500),
        targets: [{ slot: 'west', x: 1e9, y: -5, hpFrac: 9 }],
      });
      ok(guestMod.guestSnap.timerMs <= 3600000
        && guestMod.guestSnap.objective.length <= 120
        && guestMod.guestSnap.targets[0].hpFrac <= 1,
      'module snapshot numbers/strings clamped on guest');
      // Adoption: guest becomes authority with the live snap.
      applyPuzzleSnapshot(guestScene, rows);
      guestScene.network.isHost = () => true;
      guestScene.network.otherPlayers = {};
      guestMod.step(200, 16);
      ok(!!guestMod.coopState && guestMod.coopState.scaled
        && !!guestMod.targetEnemies.west?.active,
      'guest adopts module scaled after host leaves');
    }
    // Crossfire solo latch charges from one plate.
    {
      const scene = mockScene();
      const mod = new CoopModule(scene, 500, 500,
        modProps('crossfirePlates'));
      scene.player.x = mod.anchor.westPlate.x;
      scene.player.y = mod.anchor.westPlate.y;
      mod.step(0, 16);
      for (let i = 1; i <= 8; i++) mod.step(i * 100, 250);
      ok(mod.coopState.charge > 0
        && mod.coopState.plates[0].occupied,
      'crossfire module solo plate charges the gate');
      scene.player.x = mod.anchor.eastPlate.x;
      scene.player.y = mod.anchor.eastPlate.y;
      const before = mod.coopState.charge;
      for (let i = 9; i <= 12; i++) mod.step(i * 100, 250);
      ok(mod.coopState.charge > before,
        'crossfire latched west + held east keeps charging solo');
    }
    // Lantern escort solo moves east in the ring.
    {
      const scene = mockScene();
      const mod = new CoopModule(scene, 500, 500,
        modProps('lanternEscort'));
      scene.player.x = mod.anchor.lanternStartX;
      scene.player.y = mod.anchor.lanternY;
      mod.step(0, 16);
      const x0 = mod.coopState.lantern.x;
      for (let i = 1; i <= 8; i++) {
        scene.player.x = mod.coopState.lantern.x;
        mod.step(i * 100, 250);
      }
      ok(mod.coopState.lantern.x > x0,
        'lantern module escort ring moves the lantern');
    }
    // Milestone D modules solo: relay deliveries, ward
    // charge, mirror swap (removeTarget despawns lit).
    {
      const scene = mockScene();
      const mod = new CoopModule(scene, 500, 500,
        modProps('torchRelay'));
      scene.player.x = mod.anchor.westPlate.x;
      scene.player.y = mod.anchor.westPlate.y;
      mod.step(0, 16);
      mod.step(100, 16);
      ok(mod.coopState.relay.carrying
        && mod.coopState.relay.needed === 3,
      'torch relay module solo pickup (3 deliveries)');
      scene.player.x = mod.anchor.eastPlate.x;
      scene.player.y = mod.anchor.eastPlate.y;
      mod.step(200, 16);
      ok(mod.coopState.relay.deliveries === 1
        && mod.coopState.relay.from === 'east',
      'torch relay module delivery flips direction');
      // Guest snapshot carries relay state clamped.
      const snap = mod.moduleSnapshotForWire()
        ?? mod.view();
      ok(snap.relay?.deliveries === 1,
        'torch relay snapshot carries deliveries');
    }
    {
      const scene = mockScene();
      const mod = new CoopModule(scene, 500, 500,
        modProps('wardSiege'));
      scene.player.x = mod.coopState?.lantern?.x ?? 500;
      scene.player.y = 620;
      mod.step(0, 16);
      scene.player.x = mod.coopState.lantern.x;
      scene.player.y = mod.coopState.lantern.y;
      for (let i = 1; i <= 8; i++) mod.step(i * 100, 250);
      ok(mod.coopState.charge > 0
        && mod.coopState.lantern.moving,
      'ward siege module ring charges the ward solo');
    }
    {
      const scene = mockScene();
      scene.player.x = 500; scene.player.y = 620;
      const mod = new CoopModule(scene, 500, 500,
        modProps('mirrorHunt'));
      mod.step(0, 16);
      ok(!!mod.targetEnemies.west?.active
        && !mod.targetEnemies.east,
      'mirror hunt module spawns only the lit mirror');
      mod.coopState.windowMs = 10;
      mod.step(100, 50);
      ok(!!mod.targetEnemies.east?.active
        && !mod.targetEnemies.west
        && mod.coopState.targets
            .find((t) => t.slot === 'west').pending,
      'mirror hunt swap despawns lit, wakes other');
    }
    // Milestone B modules solo: signal charge/swap, vault
    // relay deliveries (solo needs no receiver).
    {
      const scene = mockScene();
      const mod = new CoopModule(scene, 500, 500,
        modProps('signalPlates'));
      scene.player.x = mod.anchor.westPlate.x;
      scene.player.y = mod.anchor.westPlate.y;
      mod.step(0, 16);
      for (let i = 1; i <= 8; i++) mod.step(i * 100, 250);
      ok(mod.coopState.charge > 0
        && mod.coopState.lit === 'west'
        && mod.view().lit === 'west',
      'signal plates module lit plate charges solo');
      mod.coopState.windowMs = 10;
      mod.step(1000, 50);
      ok(mod.coopState.lit === 'east'
        && mod.coopState.plates.find((pl) => pl.role === 'east')
            .label.includes('LIT'),
      'signal plates swap moves the lit label east');
    }
    {
      const scene = mockScene();
      const mod = new CoopModule(scene, 500, 500,
        modProps('vaultRelay'));
      scene.player.x = mod.anchor.westPlate.x;
      scene.player.y = mod.anchor.westPlate.y;
      mod.step(0, 16);
      mod.step(100, 16);
      ok(mod.coopState.relay.carrying
        && mod.coopState.relay.needed === 3,
      'vault relay module solo pickup (3 deliveries)');
      scene.player.x = mod.anchor.eastPlate.x;
      scene.player.y = mod.anchor.eastPlate.y;
      mod.step(200, 16);
      ok(mod.coopState.relay.deliveries === 1,
        'vault relay solo delivery needs no receiver');
    }
    // Fix 1: failed module leftovers deactivate (no die(),
    // so no bounty/loot for unkilled enemies).
    {
      const scene = mockScene();
      scene.player.x = 500; scene.player.y = 620;
      const mod = new CoopModule(scene, 500, 500,
        modProps('twinBells'));
      mod.step(0, 16);
      const spies = [];
      const spyOn = (e) => {
        const rec = { die: 0, deactivate: 0 };
        e.die = () => { rec.die++; e.dead = true; };
        e.deactivate = () => { rec.deactivate++; e.active = false; };
        spies.push(rec);
      };
      spyOn(mod.targetEnemies.west);
      const add = { x: 500, y: 600, netId: 'add1',
        active: true, dead: false };
      spyOn(add);
      mod.adds.add(add);
      mod.coopState.timerMs = 10;
      mod.step(100, 50); // timeout -> failed
      ok(mod.state === 'cooldown'
        && spies.every((r) => r.deactivate === 1 && r.die === 0),
      'failed module deactivates leftovers (no bounty die)');
    }
    {
      const scene = mockScene();
      scene.player.x = 500; scene.player.y = 620;
      const mod = new CoopModule(scene, 500, 500,
        modProps('boss', [P('boss', 'string', 'boss31')]));
      mod.step(0, 16);
      let die = 0; let deactivate = 0;
      mod.bossEnemy.die = () => { die++; };
      mod.bossEnemy.deactivate = () => {
        deactivate++; mod.bossEnemy.active = false;
      };
      ok(mod.bossEnemy._moduleOwned === true,
        'module boss stamped module-owned (no rematch)');
      mod.setFailed('time');
      ok(deactivate === 1 && die === 0,
        'failed boss module deactivates boss (no loot die)');
    }
    // Fix 2: pooled choir miniboss — wrapper never stacks,
    // original TakeDamage restored on cleanup.
    {
      const scene = mockScene();
      scene.player.x = 500; scene.player.y = 620;
      let origCalls = 0;
      const pooled = { x: 500, y: 400, netId: 'pool',
        active: true, dead: false, health: 100, maxHealth: 100,
        TakeDamage: () => { origCalls++; return 'hit'; },
        die() { this.dead = true; this.active = false; },
        deactivate() { this.active = false; } };
      const orig = pooled.TakeDamage;
      scene.spawnManager.spawnWired = (type, x, y, netId) => {
        pooled.x = x; pooled.y = y; pooled.netId = netId;
        pooled.active = true; pooled.dead = false;
        return pooled;
      };
      const mod = new CoopModule(scene, 500, 500,
        modProps('dividedChoir'));
      mod.step(0, 16);
      ok(mod.bossEnemy === pooled
        && pooled.TakeDamage(10) === false && origCalls === 0,
      'choir shield wraps pooled miniboss');
      mod.cleanupEntities();
      ok(pooled.TakeDamage === orig,
        'cleanup restores original TakeDamage');
      // Respawn + re-wrap without cleanup in between: still
      // exactly one wrapper over the original.
      mod.spawnChoirBoss();
      mod.spawnChoirBoss();
      mod.coopState.shielded = false;
      ok(pooled.TakeDamage(10) === 'hit' && origCalls === 1,
        'choir wrapper never stacks on pooled reuse');
      mod.coopState.shielded = true;
      ok(pooled.TakeDamage(10) === false && origCalls === 1,
        're-wrapped choir shield still blocks');
    }
  }
}

// ---------- Milestone 4: templates + telegraph preview ----------
console.log('milestone 4 templates/telegraph/user templates:');
{
  const RACE_BANNED = new Set([...ENEMIES, ...STUDIO_RACE_BANNED]);
  const ids = STAMPS.map((t) => t.id);
  for (const id of ['ambush-room', 'encounter-waves', 'boss-arena',
      'timed-corridor', 'spawner-trap', 'coop-twin-bells',
      'coop-crossfire-plates', 'coop-lantern-escort',
      'coop-divided-choir', 'coop-torch-relay',
      'coop-ward-siege', 'coop-mirror-hunt',
      'boss-arena-harrow', 'boss-arena-sievewright',
      'boss-arena-anchorwright', 'boss-module-harrow',
      'boss-module-sievewright', 'boss-module-anchorwright',
      'snap-squad', 'elite-yard', 'coop-signal-plates',
      'coop-vault-relay', 'boss-arena-turnstile',
      'boss-arena-combwright', 'boss-arena-aureole',
      'boss-module-turnstile', 'boss-module-combwright',
      'boss-module-aureole', 'kiln-yard', 'kiln-squad',
      'mixed-elite-yard', 'coop-signal-vault-duo']) {
    ok(ids.includes(id), `template ${id} offered`);
  }
  // Co-op templates cover every M3 encounter template export.
  for (const t of COOP_EDITOR_TEMPLATES) {
    ok(STAMPS.some((st) => st.encounter === t.encounter),
      `co-op template for ${t.encounter} (${t.label})`);
  }
  // Every template: clearance-clean (also asserted for stamps
  // above), objects all palette-legal (old-map format), and a
  // map carrying it passes server structure validation.
  for (const stamp of STAMPS) {
    const spec = stampSpec(stamp.id);
    ok(spec.objects.every((o) => paletteNames.includes(o.name)),
      `${stamp.label} objects are palette-legal`);
    const m = blankMap(90, 45);
    const walls = m.layers.find((l) => l.name === 'walls').data;
    for (let x = 0; x < 90; x++) walls[43 * 90 + x] = 157;
    m.tilewidth = 32; m.tileheight = 32; m.orientation = 'orthogonal';
    for (const layer of m.layers) {
      layer.opacity = 1; layer.visible = true; layer.x = 0; layer.y = 0;
      if (layer.type === 'tilelayer') { layer.width = 90; layer.height = 45; }
    }
    objsOf(m).push(
      { height: 32, id: 900, name: 'spawnPlayer', rotation: 0, type: '',
        visible: true, width: 32, x: 2 * 32 + 16, y: 42 * 32 + 16 },
      { height: 32, id: 901, name: 'spawnFinishLine', rotation: 0,
        type: '', visible: true, width: 32, x: 86 * 32 + 16,
        y: 42 * 32 + 16 });
    m.nextobjectid = 902;
    applyStamp(m, stamp.id, 20, 20, { enemyNames: RACE_BANNED });
    const res = validateMapStructure(m);
    ok(!res.error, `server accepts map with ${stamp.label} template`
      + (res.error ? ` (${res.error})` : ''));
  }
  // Encounter template wiring survives placement + relinking.
  {
    const m = blankMap();
    applyStamp(m, 'encounter-waves', 5, 5, { enemyNames: RACE_BANNED });
    const zone = objsOf(m).find((o) => o.name === 'spawnEncounterZone');
    const door = objsOf(m).find((o) => o.name === 'spawnDoor');
    ok(zone && door && propVal(zone, 'link') === propVal(door, 'link'),
      'encounter-waves zone drives its exit door');
    ok(!parseEncounterWaves(propVal(zone, 'waves')).error
      && !serverParseWaves(propVal(zone, 'waves')).error,
    'encounter-waves spec within editor+server caps');
    applyStamp(m, 'encounter-waves', 45, 5, { enemyNames: RACE_BANNED });
    const links = objsOf(m)
      .filter((o) => o.name === 'spawnEncounterZone')
      .map((o) => propVal(o, 'link'));
    ok(new Set(links).size === 2,
      'second encounter-waves gets a fresh link');
  }
  {
    const m = blankMap();
    applyStamp(m, 'ambush-room', 5, 5, { enemyNames: RACE_BANNED });
    const amb = objsOf(m).find((o) => o.name === 'spawnAmbushTrigger');
    const door = objsOf(m).find((o) => o.name === 'spawnDoor');
    ok(propVal(amb, 'link') === propVal(door, 'link'),
      'ambush-room trigger drives its exit door');
    const inside = objsOf(m).filter((o) => ENEMIES.has(o.name)
      && Math.abs(o.x - amb.x) < propVal(amb, 'width') * 16
      && Math.abs(o.y - amb.y) < propVal(amb, 'height') * 16);
    ok(inside.length >= 3, 'ambush-room enemies start inside the zone');
  }
  {
    const m = blankMap();
    applyStamp(m, 'timed-corridor', 5, 5, { enemyNames: RACE_BANNED });
    const sw = objsOf(m).find((o) => o.name === 'spawnSwitch');
    ok(propVal(sw, 'duration') === 8,
      'timed-corridor switch is timed (8s, provisional)');
  }
  {
    const m = blankMap();
    applyStamp(m, 'coop-crossfire-plates', 5, 5,
      { enemyNames: RACE_BANNED });
    const mod = objsOf(m).find((o) => o.name === 'spawnCoopModule');
    const door = objsOf(m).find((o) => o.name === 'spawnDoor');
    ok(mod && propVal(mod, 'module') === 'crossfirePlates'
      && propVal(mod, 'link') === propVal(door, 'link'),
    'crossfire module drives its exit door wire');
  }
  // Milestone E templates: boss34-36 arenas place the boss,
  // boss modules carry the boss prop wired to the exit,
  // snap-squad waves parse under editor+server caps, elite
  // yard fields all four Milestone C enemies in its zone.
  for (const [stampId, spawn, bossKey] of [
      ['boss-arena-harrow', 'spawnBoss34', 'boss34'],
      ['boss-arena-sievewright', 'spawnBoss35', 'boss35'],
      ['boss-arena-anchorwright', 'spawnBoss36', 'boss36'],
      ['boss-arena-turnstile', 'spawnBoss37', 'boss37'],
      ['boss-arena-combwright', 'spawnBoss38', 'boss38'],
      ['boss-arena-aureole', 'spawnBoss39', 'boss39']]) {
    const m = blankMap();
    applyStamp(m, stampId, 5, 5, { enemyNames: RACE_BANNED });
    ok(objsOf(m).some((o) => o.name === spawn),
      `${stampId} places ${spawn}`);
    const m2 = blankMap();
    applyStamp(m2, stampId.replace('arena', 'module'), 5, 5,
      { enemyNames: RACE_BANNED });
    const mod = objsOf(m2).find((o) => o.name === 'spawnCoopModule');
    const door = objsOf(m2).find((o) => o.name === 'spawnDoor');
    ok(mod && propVal(mod, 'module') === 'boss'
      && propVal(mod, 'boss') === bossKey
      && propVal(mod, 'link') === propVal(door, 'link'),
    `${bossKey} module template wired to its exit door`);
  }
  {
    const m = blankMap();
    applyStamp(m, 'snap-squad', 5, 5, { enemyNames: RACE_BANNED });
    const zone = objsOf(m).find((o) => o.name === 'spawnEncounterZone');
    const waves = propVal(zone, 'waves');
    ok(!parseEncounterWaves(waves).error
      && !serverParseWaves(waves).error
      && ['gimbal', 'plumb', 'abacus', 'trestle']
        .every((k) => waves.includes(k)),
    `snap-squad waves cover gimbal/plumb/abacus/trestle (${waves})`);
    const m2 = blankMap();
    applyStamp(m2, 'elite-yard', 5, 5, { enemyNames: RACE_BANNED });
    const names = objsOf(m2).map((o) => o.name);
    ok(['spawnGimbal', 'spawnPlumb', 'spawnAbacus',
        'spawnTrestle'].every((n) => names.includes(n)),
    'elite-yard fields gimbal+plumb+abacus+trestle');
    const amb = objsOf(m2).find((o) => o.name === 'spawnAmbushTrigger');
    const door = objsOf(m2).find((o) => o.name === 'spawnDoor');
    ok(propVal(amb, 'link') === propVal(door, 'link'),
      'elite-yard ambush drives its exit door');
    const m3 = blankMap();
    applyStamp(m3, 'kiln-yard', 5, 5, { enemyNames: RACE_BANNED });
    const names3 = objsOf(m3).map((o) => o.name);
    ok(['spawnPennant', 'spawnSluice', 'spawnTrowel',
        'spawnKiln'].every((n) => names3.includes(n)),
    'kiln-yard fields pennant+sluice+trowel+kiln');
    // Milestone C templates.
    const m4 = blankMap();
    applyStamp(m4, 'kiln-squad', 5, 5, { enemyNames: RACE_BANNED });
    const zone4 = objsOf(m4).find((o) => o.name === 'spawnEncounterZone');
    const waves4 = propVal(zone4, 'waves');
    ok(!parseEncounterWaves(waves4).error
      && !serverParseWaves(waves4).error
      && ['pennant', 'sluice', 'trowel', 'kiln']
        .every((k) => waves4.includes(k)),
    `kiln-squad waves cover pennant/sluice/trowel/kiln (${waves4})`);
    const door4 = objsOf(m4).find((o) => o.name === 'spawnDoor');
    ok(propVal(zone4, 'link') === propVal(door4, 'link'),
      'kiln-squad zone drives its exit door');
    const m5 = blankMap();
    applyStamp(m5, 'mixed-elite-yard', 5, 5,
      { enemyNames: RACE_BANNED });
    const names5 = objsOf(m5).map((o) => o.name);
    ok(['spawnGimbal', 'spawnPennant', 'spawnPlumb',
        'spawnTrowel', 'spawnTrestle', 'spawnKiln']
        .every((n) => names5.includes(n)),
    'mixed-elite-yard fields snap + kiln enemies together');
    const amb5 = objsOf(m5).find((o) => o.name === 'spawnAmbushTrigger');
    const door5 = objsOf(m5).find((o) => o.name === 'spawnDoor');
    ok(propVal(amb5, 'link') === propVal(door5, 'link'),
      'mixed-elite-yard ambush drives its exit door');
    const m6 = blankMap(100, 40);
    applyStamp(m6, 'coop-signal-vault-duo', 5, 5,
      { enemyNames: RACE_BANNED });
    const mods6 = objsOf(m6).filter((o) => o.name === 'spawnCoopModule');
    const doors6 = objsOf(m6).filter((o) => o.name === 'spawnDoor');
    ok(mods6.length === 2 && doors6.length === 2
      && propVal(mods6[0], 'module') === 'signalPlates'
      && propVal(mods6[1], 'module') === 'vaultRelay'
      && propVal(mods6[0], 'link') === propVal(doors6[0], 'link')
      && propVal(mods6[1], 'link') === propVal(doors6[1], 'link')
      && propVal(mods6[0], 'link') !== propVal(mods6[1], 'link'),
    'signal-vault duo: two modules, each wired to its own door');
    applyStamp(m6, 'coop-signal-vault-duo', 5, 22,
      { enemyNames: RACE_BANNED });
    const links6 = objsOf(m6)
      .filter((o) => o.name === 'spawnCoopModule')
      .map((o) => propVal(o, 'link'));
    ok(links6.length === 4 && new Set(links6).size === 4,
      'second signal-vault duo relinks all four module wires');
  }
  // Race mode strips every template's enemies/bosses/studio
  // pieces (incl. boss31-33 + new enemies).
  for (const stamp of STAMPS) {
    const m = blankMap();
    applyStamp(m, stamp.id, 5, 5,
      { race: true, enemyNames: RACE_BANNED });
    ok(!objsOf(m).some((o) => RACE_BANNED.has(o.name)),
      `${stamp.label} race-strips enemies/bosses/studio pieces`);
  }
  // Flip/rotate transforms.
  {
    const spec = stampSpec('timed-corridor');
    const flipped = transformSpec(spec, { flipH: true });
    const swA = spec.objects.find((o) => o.name === 'spawnSwitch');
    const swB = flipped.objects.find((o) => o.name === 'spawnSwitch');
    ok(swB.tx === spec.w - 1 - swA.tx, 'flipH mirrors object positions');
    const laserA = spec.objects.find((o) => o.name === 'spawnLaser');
    const laserB = flipped.objects.find((o) => o.name === 'spawnLaser');
    ok(laserB.rotation !== laserA.rotation
      || laserA.rotation === 90 || laserA.rotation === -90,
    'flipH mirrors directional aim');
    const rot = transformSpec(spec, { rot: 1 });
    ok(rot.w === spec.h && rot.h === spec.w, 'rotate swaps footprint');
    const gauntlet = transformSpec(stampSpec('gauntlet'), { rot: 1 });
    const plat = gauntlet.objects
      .find((o) => o.name === 'spawnMovingPlatform');
    ok(propVal({ properties: plat.props }, 'dx') === 0
      && propVal({ properties: plat.props }, 'dy') === 4,
    'rotate turns platform travel dx,dy');
    const m = blankMap();
    const res = applyStamp(m, 'switch-gate', 5, 5, {
      enemyNames: RACE_BANNED, transform: { flipH: true, rot: 2 },
    });
    const sw = objsOf(m).find((o) => o.name === 'spawnSwitch');
    const door = objsOf(m).find((o) => o.name === 'spawnDoor');
    ok(res.added > 0 && propVal(sw, 'link') === propVal(door, 'link'),
      'flipped+rotated template places with wiring intact');
    ok(transformSpec(spec, {}).w === spec.w
      && spec.objects.find((o) => o.name === 'spawnSwitch').tx === swA.tx,
    'transform does not mutate the source spec');
  }
  // User templates: clipboard -> spec -> sanitize -> storage
  // round-trip, with caps/allowlists on untrusted data.
  {
    const m = blankMap(40, 24);
    applyStamp(m, 'switch-gate', 4, 4, { enemyNames: RACE_BANNED });
    const clip = extractRegion(m, { x0: 4, y0: 4, x1: 31, y1: 17 });
    const spec = clipboardToSpec(clip, 'My gate');
    ok(spec.w === 28 && spec.tiles.length > 0
      && spec.objects.some((o) => o.name === 'spawnSwitch'),
    'clipboard converts to a sparse template spec');
    const clean = sanitizeUserTemplate(
      { ...spec, id: 'user-1' }, new Set(paletteNames));
    ok(clean && clean.label === 'My gate',
      'user template sanitizes clean');
    const stored = serializeUserTemplates([clean]);
    const back = parseUserTemplates(stored, new Set(paletteNames));
    ok(back.length === 1 && back[0].objects.length === clean.objects.length,
      'user template storage round-trips (versioned)');
    const m2 = blankMap();
    const res = applyTemplateSpec(m2, back[0], 6, 6,
      { enemyNames: RACE_BANNED });
    ok(res.added === clean.objects.length,
      'saved user template places its objects');
    ok(parseUserTemplates('not json', new Set(paletteNames)).length === 0
      && parseUserTemplates('{"v":99,"templates":[]}',
        new Set(paletteNames)).length === 0,
    'corrupt/foreign template storage yields empty shelf');
    const evil = sanitizeUserTemplate({
      id: 'x<script>', label: '<b>Hi</b>' + 'y'.repeat(60),
      w: 10, h: 10,
      tiles: [['walls', 1, 1, 157], ['evil-layer', 1, 1, 157],
        ['walls', 99, 1, 157], ['walls', 2, 2, 99999]],
      objects: [
        { name: 'spawnDuck', tx: 3, ty: 3, rotation: 9999,
          props: [{ name: 'link', type: 'string', value: '<script>' },
            { name: 'ok', type: 'int', value: 3 }] },
        { name: 'spawnDragon', tx: 1, ty: 1 },
        { name: 'spawnText', tx: 4, ty: 4, text: '<b>sign</b>' },
      ],
    }, new Set(paletteNames));
    ok(evil && evil.tiles.length === 1
      && evil.objects.length === 2
      && !evil.label.includes('<')
      && evil.label.length <= USER_TEMPLATE_CAPS.name
      && evil.objects[0].rotation === 360
      && evil.objects[0].props.length === 1
      && !evil.objects[1].text.includes('<'),
    'sanitizer drops bad layers/gids/objects/props, clamps text');
    ok(!sanitizeUserTemplate(
      { w: 999, h: 10, tiles: [], objects: [] }, new Set(paletteNames)),
    'oversized user template rejected');
  }
  // Telegraph preview: exact shared definitions.
  {
    const kite = telegraphPreviewFor('spawnKite', 1000, 1000);
    ok(kite.exact && kite.shapes.length === 2
      && kite.windupMs === SNAP_TELEGRAPHS.kite.windupMs,
    'kite preview exact from shared definition');
    const anvilR = telegraphPreviewFor('spawnAnvil', 1000, 1000, { dir: 1 });
    const anvilL = telegraphPreviewFor('spawnAnvil', 1000, 1000, { dir: -1 });
    ok(anvilR.shapes[0].x0 > 1000 && anvilL.shapes[0].x1 < 1000,
      'anvil drop square follows facing');
    for (const type of ['kite', 'anvil', 'metronome', 'prism', 'urchin',
        'gimbal', 'plumb', 'trestle', 'abacus', 'pennant', 'sluice',
        'trowel', 'kiln']) {
      const name = `spawn${type[0].toUpperCase()}${type.slice(1)}`;
      const pv = telegraphPreviewFor(name, 500, 500);
      ok(pv?.exact && pv.shapes.length >= 1
        && pv.totalMs === pv.windupMs + pv.liveMs + pv.recoilMs,
      `${type} telegraph preview exact with full timing loop`);
    }
    const c0 = telegraphPreviewFor('spawnBoss31', 1000, 1000, { code: 0 });
    const c1 = telegraphPreviewFor('spawnBoss31', 1000, 1000, { code: 1 });
    const safe0 = c0.shapes.find((sh) => sh.kind === 'safeRect');
    const safe1 = c1.shapes.find((sh) => sh.kind === 'safeRect');
    ok(c0.exact && c0.shapes.length === 5 && safe0 && safe1
      && safe0.x0 !== safe1.x0
      && c0.windupMs === RECT_BOSS_TELEGRAPHS.boss31.teleMs[0],
    'boss31 preview: 4 live columns + moving safe column, exact');
    const arch = [0, 1, 2].map((code) =>
      telegraphPreviewFor('spawnBoss32', 1000, 1000, { code })
        .shapes[0].y0);
    ok(new Set(arch).size === 3,
      'boss32 preview cycles low/high/mid shelf tiers');
    const prism = telegraphPreviewFor('spawnBoss33', 1000, 1000,
      { code: 0 });
    ok(prism.exact && prism.shapes.length === 3
      && prism.shapes.every((sh) => sh.kind === 'diamond'),
    'boss33 preview: three exact diamonds');
    const harrow = telegraphPreviewFor('spawnBoss34', 1000, 1000,
      { code: 0 });
    const harrowFlip = telegraphPreviewFor('spawnBoss34', 1000, 1000,
      { code: 1 });
    ok(harrow.exact && harrow.shapes.length === 3
      && harrow.shapes.every((sh) => sh.kind === 'polygon'
        && sh.pts.length === 4)
      && Math.sign(harrow.shapes[0].shift)
        !== Math.sign(harrowFlip.shapes[0].shift),
    'boss34 preview: three exact furrow polygons, slope alternates');
    const sieve = telegraphPreviewFor('spawnBoss35', 1000, 1000,
      { code: 0 });
    const sieveP3 = telegraphPreviewFor('spawnBoss35', 1000, 1000,
      { code: 3 });
    ok(sieve.exact && sieve.shapes.length === 5
      && sieveP3.shapes.length === 7,
    'boss35 preview: exact lattice, phase-3 codes add uprights');
    const anchor = telegraphPreviewFor('spawnBoss36', 1000, 1000,
      { code: 0 });
    const anchorHigh = telegraphPreviewFor('spawnBoss36', 1000, 1000,
      { code: 1 });
    const anchorP3 = telegraphPreviewFor('spawnBoss36', 1000, 1000,
      { code: 2 });
    ok(anchor.exact && anchor.shapes.length === 2
      && anchor.shapes.every((sh) => sh.kind === 'circle')
      && anchorHigh.shapes[0].cy < anchor.shapes[0].cy
      && anchorP3.shapes.length === 3,
    'boss36 preview: exact discs low/high, phase-3 centre disc');
    const turn = telegraphPreviewFor('spawnBoss37', 1000, 1000,
      { code: 0 });
    const turnP3 = telegraphPreviewFor('spawnBoss37', 1000, 1000,
      { code: 4 });
    const turnSafe = turn.shapes.find((sh) => sh.kind === 'safeRect');
    const turnSafeP3 = turnP3.shapes.find(
      (sh) => sh.kind === 'safeRect');
    ok(turn.exact && turn.shapes.length === 5 && turnSafe
      && (turnSafeP3.x1 - turnSafeP3.x0)
        < (turnSafe.x1 - turnSafe.x0),
    'boss37 preview: corner blocks + safe lane, phase-3 narrows');
    const comb = telegraphPreviewFor('spawnBoss38', 1000, 1000,
      { code: 0 });
    const combP3 = telegraphPreviewFor('spawnBoss38', 1000, 1000,
      { code: 3 });
    ok(comb.exact && comb.shapes.length === 5
      && new Set(comb.shapes.map((sh) => sh.y1)).size === 2
      && (combP3.shapes[0].x1 - combP3.shapes[0].x0)
        > (comb.shapes[0].x1 - comb.shapes[0].x0),
    'boss38 preview: long/short teeth, phase-3 widens');
    const aur = telegraphPreviewFor('spawnBoss39', 1000, 1000,
      { code: 0 });
    const aurP3 = telegraphPreviewFor('spawnBoss39', 1000, 1000,
      { code: 2 });
    ok(aur.exact && aur.shapes.length === 1
      && aur.shapes[0].kind === 'ring'
      && aurP3.shapes.length === 2,
    'boss39 preview: exact halo ring, phase-3 second ring');
    // Milestone C: older bosses 21/24/30 exact from shared
    // definitions (runtime delegates; drift audit below).
    const lamp = telegraphPreviewFor('spawnBoss21', 1000, 1000,
      { code: 0 });
    const lampSafe = lamp.shapes.find((sh) => sh.kind === 'safeRect');
    ok(lamp.exact && lamp.codes === 4
      && lamp.windupMs === LAMPLIGHTER.teleMs[0]
      && lamp.liveMs === LAMPLIGHTER.liveMs && lampSafe
      && lampSafe.x1 - lampSafe.x0 === LAMPLIGHTER.poolRadius[0] * 2
      && lampSafe.y1 - lampSafe.y0 === LAMPLIGHTER.poolH,
    'boss21 preview: exact pool cylinder + dark, shared timing');
    const lampPools = lamplighterPools(
      { left: 520, right: 1480, ceilingY: 440, groundTop: 1096 },
      3, 1);
    ok(lampPools.length === 2
      && lampPools[0].r === LAMPLIGHTER.poolRadius[2],
    'boss21 phase-3 second pool from shared definition');
    const gate1 = telegraphPreviewFor('spawnBoss24', 1000, 1000,
      { code: 0 });
    const gate2 = telegraphPreviewFor('spawnBoss24', 1000, 1000,
      { code: 3 });
    ok(gate1.exact && gate1.codes === 6
      && gate1.windupMs === GATEWRIGHT.teleMs[0]
      && gate1.liveMs === GATEWRIGHT.liveMs
      && gate1.shapes.filter((sh) => sh.kind === 'safeRect').length === 1
      && gate2.shapes.filter((sh) => sh.kind === 'safeRect').length === 2,
    'boss24 preview: exact gate bands, P1 single / P2 double');
    const bands = gatewrightBands(
      { left: 0, right: 960, ceilingY: 0, groundTop: 640 }, 2, 0);
    ok(bands.length === 2
      && bands.every((b) => b.gapHalf === GATEWRIGHT.gapHalf),
    'boss24 runtime bands come from the shared table');
    const exam = telegraphPreviewFor('spawnBoss30', 1000, 1000,
      { code: 0 });
    const examSafe = exam.shapes.findIndex(
      (sh) => sh.kind === 'safeRect');
    const pat = examinerPattern(0);
    ok(exam.exact && exam.codes === 6
      && exam.windupMs === EXAMINER.teleMs[0]
      && exam.liveMs === EXAMINER.liveMs
      && exam.shapes.length === 3
      && examSafe === EXAMINER.perms[pat.perm].indexOf(pat.correct),
    'boss30 preview: exact answer zones, safe zone matches prompt');
    ok(OLDER_BOSS_TELEGRAPHS.boss21
      && OLDER_BOSS_TELEGRAPHS.boss24
      && OLDER_BOSS_TELEGRAPHS.boss30
      && OLDER_BOSS_TELEGRAPHS.boss25,
    'older-boss exact table covers boss21/24/25/30');
    // Phase boundaries.
    ok(telegraphPhaseAt(kite, 0).phase === 'telegraph'
      && telegraphPhaseAt(kite, kite.windupMs).phase === 'live'
      && telegraphPhaseAt(kite, kite.windupMs + kite.liveMs).phase
        === 'punish'
      && telegraphPhaseAt(kite, kite.totalMs).phase === 'telegraph',
    'telegraph phases loop telegraph -> live -> punish');
    // Approximate coverage is labelled, never exact.
    for (const name of ['spawnDuck', 'spawnBoss22',
        'spawnBoss9', 'spawnMiniboss', 'spawnTick']) {
      const pv = telegraphPreviewFor(name, 500, 500);
      ok(pv && !pv.exact && pv.note.includes('approximate')
        && pv.shapes.length >= 1,
      `${name} preview present and labelled approximate`);
    }
    // Every palette enemy/boss has a preview.
    for (const name of enemySet) {
      ok(!!telegraphPreviewFor(name, 500, 500),
        `${name} has a telegraph preview`);
    }
    ok(!telegraphPreviewFor('spawnCoin', 0, 0),
      'non-enemy spawn has no telegraph preview');
    // Runtime delegation audit: exact types read the shared
    // table instead of duplicating numbers.
    for (const [file, needle] of [
      ['enemyKite.js', 'SNAP_TELEGRAPHS.kite'],
      ['enemyAnvil.js', 'SNAP_TELEGRAPHS.anvil'],
      ['enemyMetronome.js', 'SNAP_TELEGRAPHS.metronome'],
      ['enemyPrism.js', 'SNAP_TELEGRAPHS.prism'],
      ['enemyUrchin.js', 'SNAP_TELEGRAPHS.urchin'],
      ['enemyBoss31.js', 'RECT_BOSS_TELEGRAPHS.boss31'],
      ['enemyBoss32.js', 'RECT_BOSS_TELEGRAPHS.boss32'],
      ['enemyBoss33.js', 'RECT_BOSS_TELEGRAPHS.boss33'],
      ['enemyGimbal.js', 'SNAP_TELEGRAPHS.gimbal'],
      ['enemyPlumb.js', 'SNAP_TELEGRAPHS.plumb'],
      ['enemyTrestle.js', 'SNAP_TELEGRAPHS.trestle'],
      ['enemyAbacus.js', 'SNAP_TELEGRAPHS.abacus'],
      ['enemyBoss34.js', 'RECT_BOSS_TELEGRAPHS.boss34'],
      ['enemyBoss35.js', 'RECT_BOSS_TELEGRAPHS.boss35'],
      ['enemyBoss36.js', 'RECT_BOSS_TELEGRAPHS.boss36'],
      ['enemyPennant.js', 'SNAP_TELEGRAPHS.pennant'],
      ['enemySluice.js', 'SNAP_TELEGRAPHS.sluice'],
      ['enemyTrowel.js', 'SNAP_TELEGRAPHS.trowel'],
      ['enemyKiln.js', 'SNAP_TELEGRAPHS.kiln'],
      ['enemyBoss37.js', 'RECT_BOSS_TELEGRAPHS.boss37'],
      ['enemyBoss38.js', 'RECT_BOSS_TELEGRAPHS.boss38'],
      ['enemyBoss39.js', 'RECT_BOSS_TELEGRAPHS.boss39'],
      ['enemyBoss21.js', 'LAMPLIGHTER'],
      ['enemyBoss24.js', 'GATEWRIGHT'],
      ['enemyBoss30.js', 'EXAMINER'],
    ]) {
      const src = readFileSync(join(REPO, 'src/things', file), 'utf8');
      ok(src.includes(needle) && src.includes('telegraphDefs.js'),
        `${file} delegates telegraph geometry/timing to shared defs`);
    }
  }
}


// Dec 30 fix 1: every Tidegate band can be HELD standing for
// the whole live window. Body 87.5px tall, rectHits inset 4.
// Standable feet: floor 0, 128 ledges, 192 editor slab,
// 224 arena centre ledge.
{
  const arena = { left: 0, right: 1120, ceilingY: 0, groundTop: 1000 };
  const bodySafe = (code, feet) => {
    const top = 1000 - feet - 87.5, bot = 1000 - feet;
    return !tidegateBands(arena, code)
      .filter((r) => r.kind === 'rect')
      .some((r) => bot - 4 > r.y0 && top + 4 < r.y1);
  };
  const tierFeet = [[0], [128], [192, 224]];
  for (let code = 0; code < 8; code++) {
    const tier = TIDEGATE_TIERS[code % 4];
    for (const feet of tierFeet[tier]) {
      ok(bodySafe(code, feet),
        `tidegate code ${code} tier ${tier} holdable feet ${feet}`);
    }
    for (let t = 0; t < 3; t++) {
      if (t === tier) continue;
      for (const feet of tierFeet[t]) {
        ok(!bodySafe(code, feet),
          `tidegate code ${code} unsafe feet ${feet}`);
      }
    }
  }
}


// Dec 30 bosses 43-45: every code leaves a floor safe spot
// (feet 0, body 87.5 tall) somewhere across the arena.
{
  const arena = { left: 0, right: 1120, ceilingY: 0, groundTop: 1000 };
  for (const [name, fn] of [['meridian', meridianWalls],
      ['greenhouse', greenhouseVines],
      ['observatory', observatorySteps]]) {
    for (let code = 0; code < 6; code++) {
      const danger = fn(arena, code)
        .filter((r) => r.kind === 'rect');
      let safe = false;
      for (let x = 30; x < 1120 && !safe; x += 10) {
        safe = !danger.some((r) => x + 16 > r.x0 && x - 16 < r.x1
          && 996 > r.y0 && 916.5 < r.y1);
      }
      ok(safe, `${name} code ${code} floor safe spot exists`);
    }
  }
}

// ---------- browser loop ----------
const SMOKE_HOME = process.env.CONDUIT_SMOKE_HOME
  || join(homedir(), 'workspace/tools/conduit-smoke');
let chromium;
try {
  const require = createRequire(join(SMOKE_HOME, 'package.json'));
  ({ chromium } = require('playwright-core'));
} catch {
  console.error(`test_editor: playwright-core not found in ${SMOKE_HOME}`);
  process.exit(2);
}
if (!process.argv.includes('--no-build')) {
  console.log('test_editor: building…');
  execFileSync('npm', ['run', 'build'], {
    cwd: REPO, stdio: 'inherit',
    env: { ...process.env, VITE_SERVER_URL: 'wss://127.0.0.1:59999/smoke-dead' },
  });
}
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (path === '/' || path === '.') path = 'index.html';
    const body = await readFile(join(REPO, 'dist', path));
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

function seedMap(objects, mode = null) {
  const width = 60, height = 30;
  const blank = () => new Array(width * height).fill(0);
  const walls = blank();
  for (let x = 0; x < width; x++) walls[(height - 2) * width + x] = 157;
  const layer = (id, name, data) => ({
    data, height, id, name, opacity: 1, type: 'tilelayer',
    visible: true, width, x: 0, y: 0,
  });
  const map = {
    compressionlevel: -1, height, infinite: false, nextlayerid: 6,
    nextobjectid: 99, orientation: 'orthogonal', renderorder: 'right-down',
    tiledversion: '1.10.2', tileheight: 32, tilewidth: 32,
    type: 'map', version: '1.10', width,
    layers: [
      layer(1, 'layer1', blank()), layer(2, 'layer2', blank()),
      {
        draworder: 'topdown', id: 3, name: 'objects', opacity: 1,
        type: 'objectgroup', visible: true, x: 0, y: 0, objects,
      },
      layer(4, 'walls', walls), layer(5, 'walls2', blank()),
    ],
    tilesets: [{
      columns: 30, firstgid: 1, image: 'tilesheet.png',
      imageheight: 960, imagewidth: 960, margin: 0, name: 'tilesheet',
      spacing: 0, tilecount: 900, tileheight: 32, tilewidth: 32,
    }],
  };
  if (mode) map.properties = [{ name: 'mode', type: 'string', value: mode }];
  return map;
}
const obj = (id, name, x, y) => ({
  height: 32, id, name, rotation: 0, type: '', visible: true, width: 32, x, y,
});
const SPAWN = obj(1, 'spawnPlayer', 160, 27 * 32);
const FINISH = obj(2, 'spawnFinishLine', 50 * 32, 27 * 32);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required'],
});
const failures = [];
try {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true,
  });
  const page = await ctx.newPage();
  // Hermetic socket.io (same intercept as smoke): the CDN copy is
  // unreachable from the sandbox and the main bundle imports it.
  await page.route('**cdn.socket.io/**', async (route) => {
    const file = route.request().url().includes('.esm.')
      ? 'socket.io.esm.min.js' : 'socket.io.min.js';
    const body = await readFile(
      join(REPO, 'node_modules/socket.io-client/dist', file));
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack || e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/WebSocket|ERR_CONNECTION_REFUSED|ERR_TUNNEL_CONNECTION_FAILED|onrender|127\.0\.0\.1:59999|favicon/.test(t)) return;
    errors.push(t);
  });

  async function openEditor(map) {
    await page.goto(`${base}/#editor`, { waitUntil: 'load' });
    await page.evaluate((m) => {
      localStorage.setItem('conduit-editor-map', JSON.stringify(m));
      localStorage.removeItem('conduit-editor-ghost');
    }, map);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__conduitEditor, null, { timeout: 15000 });
  }
  const state = () => page.evaluate(() => window.__conduitEditor.state());

  console.log('validation messages:');
  await openEditor(seedMap([]));
  let st = await state();
  ok(st.validation.some((v) => v.includes('No spawn')), 'no-spawn error inline');
  ok(st.validation.some((v) => v.includes('No finish')), 'no-finish warning inline');
  await openEditor(seedMap([SPAWN, FINISH,
    obj(3, 'spawnBoss15', 600, 27 * 32)], 'race'));
  st = await state();
  ok(st.validation.some((v) => v.includes('Race map') && v.includes('Floodwarden')),
    'race + Floodwarden error names the boss');
  await openEditor(seedMap([obj(1, 'spawnPlayer', 160, 28 * 32 + 16), FINISH,
    obj(3, 'spawnPortal', 400, 800),
    { ...obj(4, 'spawnDoor', 500, 800),
      properties: [{ name: 'link', type: 'string', value: 'a' }] }]));
  st = await state();
  ok(st.validation.some((v) => v.includes('Spawn is inside a wall')),
    'spawn-in-wall error inline');
  ok(st.validation.some((v) => v.includes('odd')), 'unpaired portal warning inline');
  ok(st.validation.some((v) => v.includes('no switch')), 'unlinked door warning inline');

  console.log('phone UI + search + place:');
  await openEditor(seedMap([SPAWN, FINISH]));
  st = await state();
  ok(st.validation.some((v) => v.includes('No issues')), 'clean map shows ✓');
  const playBox = await page.locator('[data-act="play"]').boundingBox();
  const cursorBox = await page.locator('[data-act="play-cursor"]').boundingBox();
  ok(playBox && playBox.height >= 44 && playBox.x + playBox.width <= 360,
    'Play reachable 44px+ at 360px');
  ok(cursorBox && cursorBox.height >= 44 && cursorBox.x + cursorBox.width <= 360,
    'Cursor play reachable 44px+ at 360px');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360),
    'no horizontal overflow at 360px');

  await page.locator('.ed-search').fill('bell');
  const bellVisible = await page.evaluate(() => [...document.querySelectorAll('.ed-obj-btn')]
    .filter((b) => !b.hidden).map((b) => b.textContent));
  ok(bellVisible.some((t) => t.includes('Bellcrab'))
    && bellVisible.some((t) => t.includes('Bellwright'))
    && !bellVisible.some((t) => t.includes('Duck')),
    `search "bell" crosses categories (${bellVisible.length} hits)`);
  await page.locator('.ed-search').fill('');
  await page.locator('[data-row="categories"] button', { hasText: 'Enemies' }).click();
  await page.locator('.ed-obj-btn', { hasText: 'Bellcrab' }).click();
  // Palette grew (29 enemies): the canvas can sit below the
  // 740px fold, so scroll it into view before the place click
  // (fixture hardening; placement assertion unchanged).
  await page.locator('canvas.ed-map').scrollIntoViewIfNeeded();
  const canvasBox = await page.locator('canvas.ed-map').boundingBox();
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.7,
    canvasBox.y + canvasBox.height * 0.55);
  st = await state();
  ok(st.map.layers.find((l) => l.name === 'objects').objects
    .some((o) => o.name === 'spawnBellcrab'), 'Bellcrab placed from palette');
  ok(st.undo === 1, 'placement on undo stack');

  console.log('play from cursor -> ghost -> snap-back:');
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.75,
    canvasBox.y + canvasBox.height * 0.4);
  const before = await state();
  await page.evaluate(() => { window.__noReload = 'alive'; });
  await page.keyboard.press('Shift+P');
  await page.waitForFunction(() => {
    const g = window.__conduitGame;
    return g?.scene.isActive('EditorLevel')
      && g.scene.getScene('EditorLevel').playerSpawned;
  }, null, { timeout: 30000 });
  ok(await page.evaluate(() => window.__noReload) === 'alive',
    'entered play-test with zero page reload');
  ok((await page.evaluate(() => location.hash)) === '#editor',
    'hash stays #editor during test');
  const startX = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EditorLevel').player.x);
  ok(startX > SPAWN.x + 100, `cursor start right of spawn (x=${Math.round(startX)})`);
  await page.keyboard.down('d');
  await page.waitForTimeout(900);
  await page.keyboard.up('d');
  const movedX = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EditorLevel').player.x);
  ok(movedX > startX + 40, `player moved in test (${Math.round(startX)}->${Math.round(movedX)})`);
  await page.keyboard.press('p');
  await page.waitForFunction(() =>
    document.getElementById('conduit-editor').style.display !== 'none'
    && !window.__conduitEditor.state().playing, null, { timeout: 10000 });
  const after = await state();
  ok(after.ghost > 5, `ghost recorded (${after.ghost} pts)`);
  ok(JSON.stringify(after.map) === JSON.stringify(before.map), 'map preserved');
  ok(JSON.stringify(after.cam) === JSON.stringify(before.cam), 'camera preserved');
  ok(after.tool === before.tool && after.objectType === before.objectType
    && after.activeCategory === before.activeCategory, 'palette/tool preserved');
  ok(after.undo === before.undo && after.redo === before.redo, 'undo stack preserved');
  ok(await page.evaluate(() => window.__noReload) === 'alive',
    'snap-back with zero page reload');

  await page.keyboard.press('Control+z');
  st = await state();
  ok(!st.map.layers.find((l) => l.name === 'objects').objects
    .some((o) => o.name === 'spawnBellcrab'), 'undo still works after snap-back');
  await page.keyboard.press('Control+Shift+z');
  st = await state();
  ok(st.map.layers.find((l) => l.name === 'objects').objects
    .some((o) => o.name === 'spawnBellcrab'), 'redo still works after snap-back');

  // Milestone E touch loop: one-row top bar (play controls
  // visible at 360px without wrapping), visible template
  // detail text (not tooltip-only), resume-after-return
  // re-enters where the test was left, and the full editor
  // state is byte-identical across play -> return.
  console.log('milestone E touch edit/playtest loop:');
  {
    const bar = await page.evaluate(() => {
      const r = (sel) => document.querySelector(sel)
        .getBoundingClientRect();
      const barEl = document.querySelector('.ed-bar');
      return {
        barH: barEl.getBoundingClientRect().height,
        play: r('[data-act="play"]'),
        cursor: r('[data-act="play-cursor"]'),
        resume: r('[data-act="play-resume"]'),
        resumeDisabled: document.querySelector(
          '[data-act="play-resume"]').disabled,
      };
    });
    ok(bar.barH <= 64,
      `top bar is one row at 360px (${Math.round(bar.barH)}px)`);
    ok([bar.play, bar.cursor, bar.resume].every(
      (r) => r.left >= 0 && r.right <= 361 && r.height >= 44),
    'Play/Cursor/Resume visible one-tap at 360px, 44px+');
    ok(!bar.resumeDisabled,
      'Resume enabled after returning from a play-test');
    st = await state();
    ok(st.resumePoint
      && Math.abs(st.resumePoint.x - movedX) < 120,
    `resume spot recorded on return (x=${st.resumePoint?.x})`);
    await page.locator('[data-row="templates"] button',
      { hasText: 'Boss module: Harrow' }).click();
    st = await state();
    ok(st.stampArmed === 'boss-module-harrow'
      && st.templateDetail.includes('Harrow')
      && st.templateDetail.includes('wired exit')
      && st.templateDetail.includes('Tap the map to place'),
    `armed template detail is visible text (${st.templateDetail.slice(0, 60)}…)`);
    await page.locator('[data-row="templates"] button',
      { hasText: 'Boss module: Harrow' }).click();
    st = await state();
    ok(!st.stampArmed && st.templateDetail === '',
      'disarming clears the visible detail');
    const beforeResume = await state();
    const stateKey = (x) => JSON.stringify({
      map: x.map, cam: x.cam, tool: x.tool,
      objectType: x.objectType, activeCategory: x.activeCategory,
      undo: x.undo, redo: x.redo, region: x.region,
      clipboard: x.clipboard, selected: x.selected,
      stampArmed: x.stampArmed,
      userTemplateArmed: x.userTemplateArmed,
      stampTransform: x.stampTransform,
      userTemplates: x.userTemplates,
    });
    await page.locator('[data-act="play-resume"]').click();
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g?.scene.isActive('EditorLevel')
        && g.scene.getScene('EditorLevel').playerSpawned;
    }, null, { timeout: 30000 });
    const resumeX = await page.evaluate(() =>
      window.__conduitGame.scene.getScene('EditorLevel').player.x);
    ok(Math.abs(resumeX - movedX) < 160,
      `resume re-enters where the test was left (${Math.round(resumeX)} vs ${Math.round(movedX)})`);
    await page.locator('#editor-back-btn').click();
    await page.waitForFunction(() =>
      !window.__conduitEditor.state().playing, null,
      { timeout: 10000 });
    const afterResume = await state();
    ok(stateKey(afterResume) === stateKey(beforeResume),
      'editor state byte-identical across resume -> return');
  }

  console.log('play from spawn + button snap-back + race:');
  await page.locator('[data-act="play"]').click();
  await page.waitForFunction(() => {
    const g = window.__conduitGame;
    return g?.scene.isActive('EditorLevel')
      && g.scene.getScene('EditorLevel').playerSpawned;
  }, null, { timeout: 30000 });
  const spawnX = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EditorLevel').player.x);
  ok(Math.abs(spawnX - SPAWN.x) < 80, `spawn start (x=${Math.round(spawnX)})`);
  await page.locator('#editor-back-btn').click();
  await page.waitForFunction(() =>
    !window.__conduitEditor.state().playing, null, { timeout: 10000 });
  ok(true, 'back button snaps back');

  await page.locator('[data-row="categories"] select[aria-label="Map mode"]')
    .selectOption('race');
  await page.waitForTimeout(300);
  st = await state();
  ok(st.validation.some((v) => v.includes('Race map') && v.includes('Bellcrab')),
    'race mode flags placed Bellcrab inline');
  await page.locator('.ed-search').fill('bell');
  const raceBell = await page.evaluate(() => [...document.querySelectorAll('.ed-obj-btn')]
    .filter((b) => !b.hidden).length);
  ok(raceBell === 0, 'race search hides enemies/bosses');
  await page.locator('.ed-search').fill('');
  await page.locator('[data-row="categories"] select[aria-label="Map mode"]')
    .selectOption('adventure');

  console.log("maker's playground UI:");
  await openEditor(seedMap([SPAWN, FINISH]));
  const designBox = await page.locator('[data-row="maker"] button',
    { hasText: 'Design' }).boundingBox();
  ok(designBox && designBox.height >= 44, 'maker row buttons 44px+ at 360px');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360),
    'no horizontal overflow with maker row at 360px');
  await page.locator('[data-row="tools"] button', { hasText: 'Fit' }).click();
  const tilePoint = async (tx, ty) => {
    const cam = (await state()).cam;
    const box = await page.locator('canvas.ed-map').boundingBox();
    return {
      x: box.x + box.width / 2 + (tx * 32 + 16 - cam.x) * cam.zoom,
      y: box.y + box.height / 2 + (ty * 32 + 16 - cam.y) * cam.zoom,
    };
  };
  const clickTile = async (tx, ty) => {
    const pt = await tilePoint(tx, ty);
    await page.mouse.click(pt.x, pt.y);
  };
  // Stamp placement + undo/redo.
  await page.locator('[data-row="templates"] button',
    { hasText: 'Combat arena' }).click();
  st = await state();
  ok(st.stampArmed === 'arena', 'arena stamp armed');
  await clickTile(10, 5);
  st = await state();
  const stamped = st.map.layers.find((l) => l.name === 'objects').objects;
  ok(stamped.some((o) => o.name === 'spawnTick')
    && stamped.some((o) => o.name === 'spawnTurret'),
    'arena stamp placed Tick + Turret');
  ok(st.undo === 1 && !st.stampArmed, 'stamp placement on undo stack');
  await page.keyboard.press('Control+z');
  st = await state();
  ok(!st.map.layers.find((l) => l.name === 'objects').objects
    .some((o) => o.name === 'spawnTick'), 'stamp undone');
  await page.keyboard.press('Control+Shift+z');
  st = await state();
  ok(st.map.layers.find((l) => l.name === 'objects').objects
    .some((o) => o.name === 'spawnTick'), 'stamp redone');
  // Region drag-select, copy, paste, flip.
  await page.locator('[data-row="tools"] button',
    { hasText: 'Region' }).click();
  const dragFrom = await tilePoint(10, 5);
  const dragTo = await tilePoint(22, 19);
  await page.mouse.move(dragFrom.x, dragFrom.y);
  await page.mouse.down();
  await page.mouse.move(dragTo.x, dragTo.y, { steps: 8 });
  await page.mouse.up();
  st = await state();
  ok(st.region && st.region.w === 13 && st.region.h === 15,
    `region drag-selected (${st.region?.w}x${st.region?.h})`);
  await page.locator('[data-row="maker"] button',
    { hasText: 'Copy' }).click();
  st = await state();
  ok(st.clipboard && st.clipboard.objects >= 1, 'region copied');
  const ducksBefore = st.map.layers.find((l) => l.name === 'objects')
    .objects.filter((o) => o.name === 'spawnDuck').length;
  await page.locator('[data-row="maker"] button',
    { hasText: 'Paste' }).click();
  await clickTile(40, 5);
  st = await state();
  const ducks = st.map.layers.find((l) => l.name === 'objects').objects
    .filter((o) => o.name === 'spawnDuck');
  ok(ducks.length === ducksBefore + 1, 'paste duplicated the region duck');
  const pastedDuckX = Math.max(...ducks.map((o) => o.x));
  await page.locator('[data-row="maker"] button',
    { hasText: 'Flip ↔' }).click();
  st = await state();
  const flippedDuckX = Math.max(...st.map.layers
    .find((l) => l.name === 'objects').objects
    .filter((o) => o.name === 'spawnDuck').map((o) => o.x));
  ok(flippedDuckX !== pastedDuckX, 'flip mirrored the pasted region');
  await page.keyboard.press('Control+z'); // unflip
  await page.keyboard.press('Control+z'); // unpaste
  st = await state();
  ok(st.map.layers.find((l) => l.name === 'objects').objects
    .filter((o) => o.name === 'spawnDuck').length === ducksBefore,
    'flip and paste both undoable');
  // Design overlay toggle.
  await page.locator('[data-row="maker"] button',
    { hasText: 'Design' }).click();
  st = await state();
  ok(st.showDesign && st.design && st.design.reach > 0
    && st.design.aggro.includes('spawnDuck'),
    'design overlay shows reach + duck aggro');
  await page.locator('[data-row="maker"] button',
    { hasText: 'Design' }).click();
  st = await state();
  ok(!st.showDesign && !st.design, 'design overlay toggles off');
  // Starter blueprint (prompt seed + confirm replace), undoable.
  page.on('dialog', async (d) => {
    await d.accept(d.type() === 'prompt' ? 'test-seed' : undefined);
  });
  await page.locator('[data-row="maker"] button',
    { hasText: 'Blueprint' }).click();
  // Blueprint size is procgen's business (was 96 wide, changed
  // under Master Architect); assert it replaced the 60-wide seed.
  await page.waitForFunction(
    () => window.__conduitEditor.state().map.width !== 60,
    null, { timeout: 10000 });
  st = await state();
  const bpNames = st.map.layers.find((l) => l.name === 'objects')
    .objects.map((o) => o.name);
  ok(bpNames.includes('spawnPlayer') && bpNames.includes('spawnFinishLine'),
    'blueprint generated with spawn + finish');
  await page.keyboard.press('Control+z');
  st = await state();
  ok(st.map.width === 60, 'blueprint undone back to the seed map');
  // Ghost comparison: a stored run with a death + slowdown is
  // analysed on editor load.
  await page.evaluate(() => {
    const pts = [];
    for (let i = 0; i < 20; i++) pts.push([160 + i * 20, 850]);
    for (let i = 0; i < 40; i++) pts.push([560 + (i % 3), 850]);
    pts.push(['d', 700, 850], null, [160, 850]);
    localStorage.setItem('conduit-editor-ghost', JSON.stringify(pts));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__conduitEditor, null,
    { timeout: 15000 });
  st = await state();
  ok(st.ghostDeaths >= 1 && st.ghostSlowdowns >= 1,
    `ghost comparison analysed (deaths=${st.ghostDeaths}, `
    + `slowdowns=${st.ghostSlowdowns})`);

  // Editor Studio UI: wire tool, flow HUD, biome, encounter
  // play-test (lock -> waves -> clear -> snap-back).
  console.log('editor studio UI:');
  {
    const P = (name, type, value) => ({ name, type, value });
    const studioObjs = [
      SPAWN, FINISH,
      { ...obj(3, 'spawnSwitch', 10 * 32 + 16, 27 * 32 + 16),
        properties: [P('link', 'string', 'a'), P('duration', 'int', 0)] },
      { ...obj(4, 'spawnDoor', 20 * 32 + 16, 27 * 32 + 16),
        properties: [P('link', 'string', 'amb'), P('height', 'int', 4)] },
      { ...obj(5, 'spawnSpawner', 25 * 32 + 16, 27 * 32 + 16),
        properties: [P('link', 'string', 'orphan'),
          P('enemy', 'string', 'duck'), P('count', 'int', 2),
          P('interval', 'float', 0.5)] },
      { ...obj(6, 'spawnAmbushTrigger', 14 * 32 + 16, 24 * 32 + 16),
        properties: [P('link', 'string', 'amb'), P('width', 'int', 10),
          P('height', 'int', 6)] },
      obj(7, 'spawnDuck', 14 * 32 + 16, 27 * 32 + 16),
      { ...obj(8, 'spawnEncounterZone', 42 * 32 + 16, 22 * 32 + 16),
        properties: [P('link', 'string', 'ez'), P('width', 'int', 16),
          P('height', 'int', 10),
          P('waves', 'string', 'duck:2;duck:1')] },
    ];
    await openEditor(seedMap(studioObjs));
    st = await state();
    ok(st.validation.some((v) => v.includes('Spawner')
      && v.includes('no wire source')),
    'unwired spawner warned inline');
    ok(await page.evaluate(() =>
      document.documentElement.scrollWidth <= 360),
    'no horizontal overflow with studio row at 360px');
    const studioBtn = await page.locator('[data-row="studio"] button',
      { hasText: 'Apply biome' }).boundingBox();
    ok(studioBtn && studioBtn.height >= 44,
      'studio row buttons 44px+ at 360px');
    // Wire switch -> spawner by tapping both ends.
    await page.locator('[data-row="tools"] button',
      { hasText: 'Fit' }).click();
    await page.locator('[data-row="tools"] button',
      { hasText: 'Wire' }).click();
    await clickTile(10, 27);
    st = await state();
    ok(st.wirePending?.name === 'spawnSwitch',
      'wire tool picks the switch first');
    await clickTile(25, 27);
    st = await state();
    const spawner = st.map.layers.find((l) => l.name === 'objects')
      .objects.find((o) => o.name === 'spawnSpawner');
    ok(!st.wirePending
      && spawner.properties.find((pr) => pr.name === 'link').value === 'a',
    'wire tap pair links spawner to switch circuit');
    ok(st.wires.some((w) => w.link === 'a'
      && w.targets.includes('spawnSpawner'))
      && st.wires.some((w) => w.link === 'amb'
        && w.sources.includes('spawnAmbushTrigger')
        && w.targets.includes('spawnDoor')),
    'wire state lists switch->spawner and ambush->door');
    await page.waitForFunction(() =>
      !window.__conduitEditor.state().validation
        .some((v) => v.includes('Spawner')),
    null, { timeout: 5000 });
    ok(true, 'spawner warning clears once wired');
    await page.keyboard.press('Control+z');
    st = await state();
    ok(st.map.layers.find((l) => l.name === 'objects').objects
      .find((o) => o.name === 'spawnSpawner')
      .properties.find((pr) => pr.name === 'link').value === 'orphan',
    'wiring is undoable');
    await page.keyboard.press('Control+Shift+z');
    // Flow HUD.
    await page.locator('[data-row="studio"] button',
      { hasText: 'Flow' }).click();
    st = await state();
    ok(st.showFlow && st.flow && st.flow.text.includes('plain-jump')
      && st.flow.text.includes('est clear')
      && st.flow.text.includes('density'),
    `flow HUD shows estimate+density (${st.flow?.text.slice(0, 80)}…)`);
    const flowBox = await page.locator('[data-row="flow"]').boundingBox();
    ok(flowBox && flowBox.x >= 0 && flowBox.x + flowBox.width <= 361,
      'flow HUD fits 360px');
    // Biome apply + undo.
    const wallsBefore = JSON.stringify(st.map.layers
      .find((l) => l.name === 'walls').data);
    await page.locator('[data-row="studio"] select')
      .selectOption('crystal');
    await page.locator('[data-row="studio"] button',
      { hasText: 'Apply biome' }).click();
    st = await state();
    ok(st.biome === 'crystal', 'biome recorded on map');
    const wallsAfter = st.map.layers.find((l) => l.name === 'walls').data;
    ok(JSON.stringify(wallsAfter) !== wallsBefore
      && wallsAfter.every((g, i) =>
        (!g) === (!JSON.parse(wallsBefore)[i])),
    'biome re-skins walls, geometry unchanged');
    await page.keyboard.press('Control+z');
    st = await state();
    ok(st.biome === null
      && JSON.stringify(st.map.layers.find((l) => l.name === 'walls').data)
        === wallsBefore,
    'biome apply is undoable');
    await page.keyboard.press('Control+Shift+z');
    // Encounter play-test from the Studio button: locks, waves,
    // clears, unlocks, snap-back.
    await page.locator('[data-row="studio"] button',
      { hasText: 'Encounter' }).click();
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g?.scene.isActive('EditorLevel')
        && g.scene.getScene('EditorLevel').playerSpawned;
    }, null, { timeout: 30000 });
    await page.waitForFunction(() => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const piece = (s.puzzleBus?.pieces ?? [])
        .find((q) => q.netKind === 'encounter');
      return piece && piece.state === 'active' && piece.locked;
    }, null, { timeout: 15000 });
    ok(true, 'encounter starts locked on entry');
    const wave1 = await page.evaluate(() => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      return [...s.spawnManager.netEnemies.keys()]
        .filter((id) => id.startsWith('encounter:')).length;
    });
    ok(wave1 === 2, `encounter wave 1 spawned (${wave1} ducks)`);
    const killWave = () => page.evaluate(() => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      for (const [id, e] of s.spawnManager.netEnemies) {
        if (id.startsWith('encounter:') && e.active && !e.dead) e.die(s.player);
      }
    });
    await killWave();
    await page.waitForFunction(() => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const piece = (s.puzzleBus?.pieces ?? [])
        .find((q) => q.netKind === 'encounter');
      return piece && piece.waveIndex === 1
        && [...s.spawnManager.netEnemies.values()]
          .some((e) => e.netId?.includes(':w1:') && e.active && !e.dead);
    }, null, { timeout: 15000 });
    ok(true, 'encounter wave 2 spawns after wave 1 clears');
    await killWave();
    await page.waitForFunction(() => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const piece = (s.puzzleBus?.pieces ?? [])
        .find((q) => q.netKind === 'encounter');
      return piece && piece.state === 'cleared' && !piece.locked;
    }, null, { timeout: 15000 });
    ok(true, 'encounter clears and unlocks');
    await page.keyboard.press('p');
    await page.waitForFunction(() =>
      !window.__conduitEditor.state().playing, null, { timeout: 10000 });
    ok(true, 'snap-back after encounter test');
    // Runtime wiring: switch -> spawner emits, ambush clear ->
    // door opens. Play from spawn, teleport onto the switch,
    // then kill the duck inside the ambush zone.
    await page.locator('[data-act="play"]').click();
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g?.scene.isActive('EditorLevel')
        && g.scene.getScene('EditorLevel').playerSpawned;
    }, null, { timeout: 30000 });
    await page.evaluate(() => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      s.player.setPosition(10 * 32 + 16, 27 * 32);
    });
    await page.waitForFunction(() => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      return [...s.spawnManager.netEnemies.keys()]
        .some((id) => id.startsWith('spawner:'));
    }, null, { timeout: 15000 });
    ok(true, 'switch touch fires the wired spawner');
    // Kill the placed duck (the ambush's intended enemy;
    // spawner ducks chasing in are strays and no longer
    // adopted). Killing everything alive in the zone too
    // keeps the poll robust under load.
    let ambushCleared = false;
    for (let i = 0; i < 60 && !ambushCleared; i++) {
      ambushCleared = await page.evaluate(() => {
        const s = window.__conduitGame.scene
          .getScene('EditorLevel');
        for (const [id, e] of s.spawnManager.netEnemies) {
          if ((id.startsWith('duck:')
              || id.startsWith('spawner:'))
              && e.active && !e.dead) e.die(s.player);
        }
        // Kill the ambush's tracked set directly too: an
        // adopted spawner duck can be re-registered under a
        // fresh netId between polls (Milestone E hardening;
        // the cleared/door assertion below is unchanged).
        const amb = (s.puzzleBus?.pieces ?? [])
          .find((q) => q.netKind === 'ambush');
        for (const t of amb?.tracked ?? []) {
          if (t.enemy?.active && !t.enemy.dead) {
            t.enemy.die(s.player);
          }
        }
        const door = (s.puzzleBus?.pieces ?? [])
          .find((q) => q.netKind === 'door');
        const ambush = (s.puzzleBus?.pieces ?? [])
          .find((q) => q.netKind === 'ambush');
        return !!(ambush?.cleared && door?.wantOpen);
      });
      if (!ambushCleared) {
        await page.waitForTimeout(500);
      }
    }
    if (!ambushCleared) {
      throw new Error('ambush zone did not clear');
    }
    ok(true, 'ambush zone clear opens the wired door');
    await page.keyboard.press('p');
    await page.waitForFunction(() =>
      !window.__conduitEditor.state().playing, null, { timeout: 10000 });
    ok(true, 'snap-back after wiring runtime test');
  }

  // Publish modal + tile picker are keyboard-modal: editor
  // hotkeys must not fire behind them (P/Delete/Ctrl+Z leaked
  // when focus sat on a button), Tab stays inside, Escape
  // closes and focus returns to the opener.
  console.log('publish/picker overlay keyboard gate:');
  await openEditor(seedMap([SPAWN, FINISH]));
  await page.keyboard.press('e');
  st = await state();
  ok(st.tool === 'erase', 'E sets erase tool before overlays');
  await page.locator('[data-act="publish"]').click();
  ok(await page.evaluate(() =>
    !document.querySelector('.ed-publish-modal').hidden),
  'publish modal opens');
  await page.locator('[data-act="publish-cancel"]').focus();
  await page.keyboard.press('b');
  await page.keyboard.press('p');
  await page.waitForTimeout(300);
  st = await state();
  ok(st.tool === 'erase' && !st.playing,
    'B/P hotkeys gated behind publish modal');
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() =>
    document.activeElement === document.querySelector('[data-pub="title"]')),
  'Tab wraps from last publish control to title');
  await page.keyboard.press('Shift+Tab');
  ok(await page.evaluate(() =>
    document.activeElement
      === document.querySelector('[data-act="publish-cancel"]')),
  'Shift+Tab wraps back to last publish control');
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() =>
    document.querySelector('.ed-publish-modal').hidden
    && document.activeElement
      === document.querySelector('[data-act="publish"]')),
  'Escape closes publish, focus back on Publish');
  await page.locator('[data-row="tools"] button', { hasText: 'Tiles' }).click();
  ok(await page.evaluate(() =>
    !document.querySelector('.ed-picker').hidden
    && document.activeElement
      === document.querySelector('[data-act="picker-close"]')),
  'picker opens with focus on Done');
  await page.keyboard.press('b');
  await page.keyboard.press('Tab');
  st = await state();
  ok(st.tool === 'erase' && await page.evaluate(() =>
    document.activeElement
      === document.querySelector('[data-act="picker-close"]')),
  'hotkeys gated + Tab trapped in picker');
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() =>
    document.querySelector('.ed-picker').hidden
    && document.activeElement.textContent.includes('Tiles')),
  'Escape closes picker, focus back on Tiles');
  await page.keyboard.press('b');
  st = await state();
  ok(st.tool === 'paint', 'hotkeys live again after overlays close');

  // Module placement dialog (one touch sheet, no prompt()):
  // palette -> canvas tap opens it, selects are 44px+, boss
  // select enables only for the boss module, Place inserts
  // an undoable module with the chosen props; Cancel and
  // Escape place nothing and hotkeys stay gated behind it.
  console.log('module placement dialog:');
  await openEditor(seedMap([SPAWN, FINISH]));
  await page.evaluate(() => {
    window.__promptCalls = 0;
    window.prompt = () => { window.__promptCalls++; return null; };
  });
  await page.locator('[data-row="categories"] button',
    { hasText: 'Puzzle' }).click();
  await page.locator('.ed-obj-btn',
    { hasText: 'Encounter module' }).click();
  await page.locator('canvas.ed-map').scrollIntoViewIfNeeded();
  {
    const box = await page.locator('canvas.ed-map').boundingBox();
    await page.mouse.click(box.x + box.width * 0.6,
      box.y + box.height * 0.45);
  }
  const dialog = await page.evaluate(() => {
    const modal = document.querySelector('.ed-module-modal');
    const rects = [...modal.querySelectorAll(
      'select, input, button')]
      .filter((el) => !el.disabled)
      .map((el) => el.getBoundingClientRect().height);
    return {
      open: !modal.hidden,
      minTarget: Math.min(...rects),
      bossDisabled: document.querySelector('[data-mod="boss"]')
        .disabled,
      module: document.querySelector('[data-mod="module"]').value,
      width: document.querySelector('[data-mod="width"]').value,
      height: document.querySelector('[data-mod="height"]').value,
      promptCalls: window.__promptCalls,
    };
  });
  ok(dialog.open && dialog.minTarget >= 44
    && dialog.bossDisabled && dialog.module === 'twinBells'
    && dialog.width === '28' && dialog.height === '12'
    && dialog.promptCalls === 0,
  `module dialog opens, 44px+ selects, no prompt (${JSON.stringify(dialog)})`);
  await page.keyboard.press('p');
  st = await state();
  ok(!st.playing, 'hotkeys gated behind module dialog');
  await page.selectOption('[data-mod="module"]', 'boss');
  ok(await page.evaluate(() =>
    !document.querySelector('[data-mod="boss"]').disabled),
  'boss select enables for boss module');
  await page.selectOption('[data-mod="boss"]', 'boss34');
  await page.selectOption('[data-mod="width"]', '20');
  await page.selectOption('[data-mod="height"]', '8');
  await page.locator('[data-mod="link"]').fill('mod1');
  await page.locator('[data-act="module-place"]').click();
  st = await state();
  const placedMod = st.map.layers.find((l) => l.name === 'objects')
    .objects.find((o) => o.name === 'spawnCoopModule');
  const prop = (o, n) => o?.properties?.find((q) => q.name === n)?.value;
  ok(placedMod && prop(placedMod, 'module') === 'boss'
    && prop(placedMod, 'boss') === 'boss34'
    && prop(placedMod, 'width') === 20
    && prop(placedMod, 'height') === 8
    && prop(placedMod, 'link') === 'mod1' && st.undo === 1,
  'module dialog places chosen boss module (undoable)');
  // Milestone C touch module editing: the placed module is
  // selected, its edit row shows 44px controls, W+ resizes,
  // arrows nudge, Edit reopens the dialog prefilled and
  // saves back onto the same object.
  {
    const row = await page.evaluate(() => {
      const el = document.querySelector('[data-row="module-edit"]');
      const btns = [...el.querySelectorAll('button')];
      return { hidden: el.hidden, labels: btns.map((b) => b.textContent),
        minTarget: Math.min(...btns.map(
          (b) => b.getBoundingClientRect().height)) };
    });
    ok(!row.hidden && row.minTarget >= 44
      && row.labels.some((l) => l.includes('Edit module')),
    `module edit row shows 44px controls (${JSON.stringify(row)})`);
    const modNow = async () => (await state()).map.layers
      .find((l) => l.name === 'objects').objects
      .find((o) => o.name === 'spawnCoopModule');
    await page.locator('[data-row="module-edit"] button',
      { hasText: 'W+' }).click();
    ok(prop(await modNow(), 'width') === 21,
      'module W+ widens by one tile');
    const xBefore = (await modNow()).x;
    await page.locator('[data-row="module-edit"] button',
      { hasText: '→' }).click();
    ok((await modNow()).x === xBefore + 32,
      'module nudge moves one tile right');
    await page.locator('[data-row="module-edit"] button',
      { hasText: 'Edit module' }).click();
    const editDlg = await page.evaluate(() => ({
      open: !document.querySelector('.ed-module-modal').hidden,
      title: document.querySelector('[data-mod="title"]').textContent,
      width: document.querySelector('[data-mod="width"]').value,
      link: document.querySelector('[data-mod="link"]').value,
      save: document.querySelector('[data-act="module-place"]')
        .textContent,
    }));
    ok(editDlg.open && editDlg.title.includes('Edit')
      && editDlg.width === '21' && editDlg.link === 'mod1'
      && editDlg.save.includes('Save'),
    `edit dialog prefilled from module (${JSON.stringify(editDlg)})`);
    await page.locator('[data-mod="link"]').fill('mod2');
    await page.locator('[data-act="module-place"]').click();
    st = await state();
    ok(prop(await modNow(), 'link') === 'mod2'
      && st.map.layers.find((l) => l.name === 'objects').objects
        .filter((o) => o.name === 'spawnCoopModule').length === 1,
    'edit dialog saves onto the same module object');
  }
  // Cancel path places nothing.
  {
    const box = await page.locator('canvas.ed-map').boundingBox();
    await page.mouse.click(box.x + box.width * 0.4,
      box.y + box.height * 0.45);
  }
  await page.locator('[data-act="module-cancel"]').click();
  st = await state();
  ok(st.map.layers.find((l) => l.name === 'objects').objects
    .filter((o) => o.name === 'spawnCoopModule').length === 1,
  'module dialog cancel places nothing');
  // Rotate block in the UI: armed co-op template + R keeps
  // rot 0 and the status line explains why.
  await page.locator('[data-row="templates"] button',
    { hasText: 'Co-op: Twin Bells' }).click();
  // The autosave status refresh can wipe the blocked
  // message between the keypress and the read (observed
  // flake); re-pressing R while rot stays 0 re-blocks, so
  // poll briefly instead of reading once.
  let statusText = '';
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('r');
    statusText = await page.evaluate(() =>
      document.querySelector('.ed-status').textContent);
    if (statusText.includes("can't rotate 90°")) break;
    await page.waitForTimeout(200);
  }
  st = await state();
  ok(st.stampTransform.rot === 0
    && statusText.includes("can't rotate 90°"),
  `rotate blocked with reason in status (${statusText.slice(0, 60)})`);
  await page.keyboard.press('Escape');
  // Flipped tiles survive load: seed a map whose walls carry
  // H/V flip flags, reload, read the editor state back.
  {
    const flipped = seedMap([SPAWN, FINISH]);
    const walls = flipped.layers.find((l) => l.name === 'walls').data;
    walls[5 * 60 + 5] = (0x80000000 | 157) >>> 0;
    walls[5 * 60 + 6] = (0x40000000 | 157) >>> 0;
    await openEditor(flipped);
    st = await state();
    const back = st.map.layers.find((l) => l.name === 'walls').data;
    ok(back[5 * 60 + 5] === ((0x80000000 | 157) >>> 0)
      && back[5 * 60 + 6] === ((0x40000000 | 157) >>> 0),
    'flipped tile gids survive editor load/import');
  }

  // Cursor/spawn starts inside solid tiles: nudged to the nearest
  // clear spot (here: up onto the block), never spawned embedded.
  // Driven through the standalone #editor-play route with the same
  // localStorage stash the editor writes, so the start point is
  // exact instead of mouse/camera dependent. Block: cols 8-24,
  // rows 22-27 (x 256-800, y 704-896) on the seed floor.

  console.log('milestone 4 templates/telegraph/death-resume UI:');
  await openEditor(seedMap([SPAWN, FINISH,
    obj(3, 'spawnKite', 640, 640),
    obj(4, 'spawnBoss31', 1200, 800),
    { ...obj(5, 'spawnSpawner', 900, 500),
      properties: [{ name: 'link', type: 'string', value: 'a' },
        { name: 'enemy', type: 'string', value: 'kite' },
        { name: 'count', type: 'int', value: 2 }] }]));
  await page.evaluate(() => {
    localStorage.removeItem('conduit-editor-user-templates');
    localStorage.removeItem('conduit-editor-resume');
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__conduitEditor,
    null, { timeout: 15000 });
  const templateBtnBox = await page.locator(
    '[data-row="templates"] button', { hasText: 'Encounter waves' })
    .boundingBox();
  ok(templateBtnBox && templateBtnBox.height >= 44,
    'template buttons 44px+ at 360px');
  const canvasH = await page.evaluate(() =>
    document.querySelector('canvas.ed-map').getBoundingClientRect().height);
  ok(canvasH >= 160, `editor canvas keeps min-height (${Math.round(canvasH)}px)`);
  await page.locator('[data-row="tools"] button', { hasText: 'Fit' }).click();
  const tilePt = async (tx, ty) => {
    const cam = (await state()).cam;
    const box = await page.locator('canvas.ed-map').boundingBox();
    return {
      x: box.x + box.width / 2 + (tx * 32 + 16 - cam.x) * cam.zoom,
      y: box.y + box.height / 2 + (ty * 32 + 16 - cam.y) * cam.zoom,
    };
  };
  const clickTile2 = async (tx, ty) => {
    const pt = await tilePt(tx, ty);
    await page.mouse.click(pt.x, pt.y);
  };
  // Arm + flip + rotate + place an encounter template.
  await page.locator('[data-row="templates"] button',
    { hasText: 'Encounter waves' }).click();
  st = await state();
  ok(st.stampArmed === 'encounter-waves', 'encounter template armed');
  // Milestone A fix 11: co-op template detail is visible
  // text, not a hover tooltip. Arm Twin Bells, read the
  // detail line, then re-arm Encounter waves to continue.
  await page.locator('[data-row="templates"] button',
    { hasText: 'Co-op: Twin Bells' }).click();
  const coopDetail = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-row="template-detail"]');
    return { hidden: el.hidden, text: el.textContent,
      visible: el.getBoundingClientRect().height > 0 };
  });
  ok(!coopDetail.hidden && coopDetail.visible
    && coopDetail.text.includes('Solo:')
    && coopDetail.text.includes('Co-op:'),
  'co-op template solo/co-op detail is visible text');
  await page.locator('[data-row="templates"] button',
    { hasText: 'Encounter waves' }).click();
  st = await state();
  ok(st.stampArmed === 'encounter-waves',
    'encounter template re-armed after detail check');
  await page.keyboard.press('f');
  await page.keyboard.press('r');
  st = await state();
  ok(st.stampTransform.flipH && st.stampTransform.rot === 1,
    'armed template flips (F) and rotates (R)');
  await page.keyboard.press('r');
  await page.keyboard.press('r');
  await page.keyboard.press('r'); // back to rot 0, still flipped
  await clickTile2(8, 2);
  st = await state();
  ok(st.map.layers.find((l) => l.name === 'objects').objects
    .some((o) => o.name === 'spawnEncounterZone'),
  'flipped encounter template placed its zone');
  ok(st.undo === 1 && !st.stampArmed, 'template placement undoable');
  await page.keyboard.press('Control+z');
  // Save a selection as a user template, place it, delete it.
  await page.locator('[data-row="tools"] button',
    { hasText: 'Region' }).click();
  const dragA = await tilePt(18, 18);
  const dragB = await tilePt(24, 24);
  await page.mouse.move(dragA.x, dragA.y);
  await page.mouse.down();
  await page.mouse.move(dragB.x, dragB.y, { steps: 6 });
  await page.mouse.up();
  await page.locator('[data-row="templates"] button',
    { hasText: 'Save selection' }).click();
  await page.waitForFunction(() =>
    window.__conduitEditor.state().userTemplates.length === 1,
  null, { timeout: 10000 });
  st = await state();
  ok(st.userTemplates.length === 1,
    `selection saved as user template (${st.userTemplates[0]})`);
  const objsBefore = st.map.layers.find((l) => l.name === 'objects')
    .objects.length;
  await page.locator('[data-row="templates"] button',
    { hasText: 'test-seed' }).click();
  st = await state();
  ok(!!st.userTemplateArmed, 'user template armed');
  await clickTile2(40, 4);
  st = await state();
  ok(st.map.layers.find((l) => l.name === 'objects').objects.length
    > objsBefore, 'user template placed its objects');
  await page.keyboard.press('Control+z');
  await page.locator('[data-row="templates"] button',
    { hasText: 'test-seed' }).click();
  await page.locator('[data-row="templates"] button',
    { hasText: 'Delete template' }).click();
  st = await state();
  ok(st.userTemplates.length === 0, 'user template deleted');
  // Telegraph preview: select kite (exact), boss31 (pattern
  // cycle), spawner (its enemy type).
  await page.locator('[data-row="tools"] button',
    { hasText: 'Move' }).click();
  await clickTile2(20, 20); // kite at 640,640
  st = await state();
  ok(st.selected?.name === 'spawnKite' && st.telegraph?.exact
    && !st.telegraph.rowHidden
    && st.telegraph.rowText.includes('exact'),
  `kite selection shows exact telegraph preview (${st.telegraph?.rowText})`);
  const scrubBox = await page.locator('.ed-tele-scrub').boundingBox();
  ok(scrubBox && scrubBox.height >= 44,
    'telegraph scrub is a 44px touch target');
  // Scrubbing pauses playback (fix 11): do not pause first.
  const phaseAfterScrub = await page.evaluate(() => {
    const scrub = document.querySelector('.ed-tele-scrub');
    scrub.value = String(Number(scrub.max) - 10);
    scrub.dispatchEvent(new Event('input', { bubbles: true }));
    return window.__conduitEditor.state().telegraph.phase;
  });
  ok(phaseAfterScrub === 'punish',
    'scrubbing to the end shows the punish window');
  st = await state();
  ok(st.telegraph?.playing === false,
    'scrubbing pauses telegraph playback');
  await clickTile2(37, 25); // boss31 at 1200,800
  st = await state();
  ok(st.selected?.name === 'spawnBoss31' && st.telegraph?.exact
    && st.telegraph.shapes === 5,
  'boss31 selection previews 4 columns + safe column');
  await page.locator('[data-row="telegraph"] button',
    { hasText: 'Next pattern' }).click();
  st = await state();
  ok(st.telegraph.rowText.includes('pattern 2/5'),
    'boss31 pattern cycles in preview');
  await page.locator('canvas.ed-map').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await clickTile2(28, 15); // spawner at 900,500
  st = await state();
  ok(st.selected?.name === 'spawnSpawner'
    && st.telegraph?.name === 'spawnKite',
  `spawner selection previews its enemy telegraph `
    + `(selected=${st.selected?.name}, tele=${st.telegraph?.name})`);
  // Death overlay -> resume here -> die -> return -> Resume.
  const mapBeforeDeath = JSON.stringify((await state()).map);
  await page.locator('[data-act="play"]').click();
  await page.waitForFunction(() => {
    const g = window.__conduitGame;
    return g?.scene.isActive('EditorLevel')
      && g.scene.getScene('EditorLevel').playerSpawned;
  }, null, { timeout: 30000 });
  await page.keyboard.down('d');
  await page.waitForTimeout(700);
  await page.keyboard.up('d');
  const killPlayer = () => page.evaluate(() => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.iFrame = false;
    s.player.health = 1;
    s.player.TakeDamage(0, 0, 999, 0);
    return { x: s.player.x, y: s.player.y };
  });
  const deathSpot = await killPlayer();
  await page.waitForFunction(() =>
    !!document.getElementById('editor-death-overlay'),
  null, { timeout: 10000 });
  const deathBtns = await page.evaluate(() =>
    [...document.querySelectorAll('#editor-death-overlay button')]
      .map((b) => ({ text: b.textContent,
        h: b.getBoundingClientRect().height })));
  ok(deathBtns.length === 3 && deathBtns.every((b) => b.h >= 44),
    `death overlay offers 3 touch choices (${deathBtns.map((b) => b.text).join(' / ')})`);
  await page.locator('#editor-death-overlay button',
    { hasText: 'Resume here' }).click();
  await page.waitForFunction(() => {
    const s = window.__conduitGame?.scene.getScene('EditorLevel');
    return s?.playerSpawned && s.player?.alive
      && !document.getElementById('editor-death-overlay');
  }, null, { timeout: 30000 });
  await page.waitForTimeout(500);
  const resumedX = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EditorLevel').player.x);
  ok(Math.abs(resumedX - deathSpot.x) < 120,
    `resume-here restarts at the death spot (x=${Math.round(resumedX)} vs ${Math.round(deathSpot.x)})`);
  await killPlayer();
  await page.waitForFunction(() =>
    !!document.getElementById('editor-death-overlay'),
  null, { timeout: 10000 });
  await page.locator('#editor-death-overlay button',
    { hasText: 'Editor' }).click();
  await page.waitForFunction(() =>
    !window.__conduitEditor.state().playing
    && document.getElementById('conduit-editor').style.display !== 'none',
  null, { timeout: 10000 });
  st = await state();
  ok(!!st.resumePoint, 'death spot recorded for Resume');
  ok(JSON.stringify(st.map) === mapBeforeDeath,
    'map/edits preserved through death + return');
  ok(await page.evaluate(() =>
    !document.querySelector('[data-act="play-resume"]').disabled),
  'Resume button enabled after a death');
  await page.locator('[data-act="play-resume"]').click();
  await page.waitForFunction(() => {
    const s = window.__conduitGame?.scene.getScene('EditorLevel');
    return s?.playerSpawned && s.player?.alive;
  }, null, { timeout: 30000 });
  await page.waitForTimeout(500);
  const resumeStartX = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EditorLevel').player.x);
  ok(Math.abs(resumeStartX - deathSpot.x) < 160,
    `Resume start lands at the death spot (x=${Math.round(resumeStartX)})`);
  await page.keyboard.press('p');
  await page.waitForFunction(() =>
    !window.__conduitEditor.state().playing, null, { timeout: 10000 });
  ok(true, 'P snaps back after Resume start');

  console.log('embedded cursor/spawn starts -> nudged clear:');
  const paintBlock = (map) => {
    const wallsLayer = map.layers.find((l) => l.name === 'walls');
    for (let y = 22; y <= 27; y++) {
      for (let x = 8; x <= 24; x++) wallsLayer.data[y * 60 + x] = 157;
    }
    return map;
  };
  const stashAndBoot = async (map, start, reload) => {
    await page.evaluate(({ m, s }) => {
      localStorage.setItem('conduit-editor-playmap', JSON.stringify(m));
      localStorage.setItem('conduit-editor-playstart', JSON.stringify(s));
      localStorage.removeItem('conduit-editor-ghost');
    }, { m: map, s: start });
    if (reload) await page.reload({ waitUntil: 'load' });
    else {
      await page.goto(`${base}/?scene=EditorLevel#editor-play`,
        { waitUntil: 'load' });
    }
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g?.scene.isActive('EditorLevel')
        && g.scene.getScene('EditorLevel').playerSpawned;
    }, null, { timeout: 30000 });
    await page.waitForTimeout(700); // fall + settle on the block
    return page.evaluate(() => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      return {
        x: s.player.x, y: s.player.y,
        bodyBottom: s.player.body.bottom,
        banner: document.getElementById('editor-clear-banner')
          ?.textContent ?? '',
      };
    });
  };
  let pos = await stashAndBoot(paintBlock(seedMap([SPAWN, FINISH])),
    { x: 528, y: 816, fromCursor: true, fresh: true, at: Date.now() },
    false);
  ok(Math.abs(pos.x - 528) < 4 && pos.y < 704 && pos.bodyBottom <= 706,
    `cursor-in-solid nudged above block (x=${Math.round(pos.x)}, `
    + `y=${Math.round(pos.y)})`);
  ok(pos.banner.includes('Cursor spot was inside solid'),
    'cursor nudge banner shown');
  pos = await stashAndBoot(
    paintBlock(seedMap([obj(1, 'spawnPlayer', 528, 816), FINISH])),
    { fromCursor: false, fresh: true, at: Date.now() }, true);
  ok(Math.abs(pos.x - 528) < 4 && pos.y < 704 && pos.bodyBottom <= 706,
    `spawn-in-solid nudged above block (x=${Math.round(pos.x)}, `
    + `y=${Math.round(pos.y)})`);
  ok(pos.banner.includes('Spawn was inside solid'),
    'spawn nudge banner shown');
  // A clean spawn start drops a stale banner from the previous
  // attempt (cursor-start warning) instead of leaving it up.
  const staleGone = await page.evaluate(() => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s._showEditorBanner('Cursor spot was inside solid tiles — moved '
      + 'to the nearest clear spot.', '#fbbf24', 60000);
    s.spawnPlayer(528, 600); // clear spot above the block
    return !document.getElementById('editor-clear-banner');
  });
  ok(staleGone, 'clean play-test start removes stale banner');

  ok(errors.length === 0, `no page errors (${errors.join('; ') || 'clean'})`);
} catch (e) {
  failures.push(e.message);
  console.error(e);
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(`\ntest_editor: ${failures.length} failure(s), ${passed} passed`);
  process.exit(1);
}
console.log(`\n${passed} editor tests passed`);

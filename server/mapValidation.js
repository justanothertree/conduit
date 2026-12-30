// mapValidation.js — validation for community (player-published) maps.
//
// Shared maps are untrusted input: everything here runs server-side
// before a map is stored. The reachability check is a JS port of the
// essential body-box simulation in tools/map_clearance.py (walk /
// fall / ground-jump BFS over grounded body positions, no flap, no
// wall-run, required hops rise <= 2 tiles).

export const TILE = 32;
const BODY_W = 40.25;   // Player.js setSize(115,250) x setScale(0.35)
const BODY_H = 87.5;
const GRAVITY = 720;
const JUMP_RISE = 144.5; // measured full held jump, px
const RUN_SPEED = 250;
const MAX_STAIR_RISE = 2 * TILE;
const MAX_TILE_GID = 900; // tilesheet tilecount
export const MAX_OBJECTS = 2000;
export const MAX_PORTALS = 64;
export const MAX_BOOSTERS = 128;
// Tall climb maps in Josh's built-in style (Level 1 is 200x400,
// Level 8 is 97x350): width stays 200, height may reach 400, and
// the area cap bounds tile-data size / BFS work either way.
export const MAX_MAP_WIDTH = 200;
export const MAX_MAP_HEIGHT = 400;
export const MAX_MAP_AREA = 80000; // 200x400, the largest built-in
export const VALIDATION_BUDGET_MS = 1500;
// Finish trigger box, mirroring FINISH_BOX in src/things/finishLine.js:
// 1 tile wide x 6 tall, centred on the object x, bottom 64px below
// the object y (conventional placement: object 2 tiles above floor,
// so the box sits on the floor). 192px > the 144.5px jump rise, so a
// jump arc through the pole always overlaps. NOT the 256x256 sprite.
export const FINISH_BOX = { w: 32, h: 192, bottom: 64 };

// Keep in sync with SPAWN_ALLOWLIST in src/scenes/_basegame.js.
export const SPAWN_ALLOWLIST = new Set([
  'spawnAegis', 'spawnBat', 'spawnBomber', 'spawnBooster', 'spawnBoss',
  'spawnBoss2', 'spawnBoss3', 'spawnBoss4', 'spawnBoss5', 'spawnBoss6',
  'spawnBoss7', 'spawnBoss8', 'spawnBoss9', 'spawnBoss10', 'spawnBoss11', 'spawnBoss12', 'spawnBoss13', 'spawnBoss14', 'spawnBoss15', 'spawnBoss16', 'spawnBoss17', 'spawnBoss18', 'spawnBoss19', 'spawnBoss20', 'spawnBoss21', 'spawnBoss22', 'spawnBoss23', 'spawnBoss24', 'spawnBoss25', 'spawnBoss26', 'spawnBoss27', 'spawnBoss28', 'spawnBoss29', 'spawnBoss30', 'spawnBoss31', 'spawnBoss32', 'spawnBoss33', 'spawnBoss34', 'spawnBoss35', 'spawnBoss36', 'spawnBoss37', 'spawnBoss38', 'spawnBoss39', 'spawnBoss40', 'spawnBoss41', 'spawnBoss42', 'spawnBoss43', 'spawnBoss44', 'spawnBoss45', 'spawnBellcrab', 'spawnStrider', 'spawnSpool', 'spawnCinder', 'spawnTick', 'spawnGloam', 'spawnClapper', 'spawnMirrorling', 'spawnLatch', 'spawnKite', 'spawnAnvil', 'spawnMetronome', 'spawnPrism', 'spawnUrchin', 'spawnGimbal', 'spawnPlumb', 'spawnTrestle', 'spawnAbacus', 'spawnPennant', 'spawnSluice', 'spawnTrowel', 'spawnKiln', 'spawnBellows', 'spawnQuill', 'spawnCistern', 'spawnMoth', 'spawnFunnel', 'spawnSickle', 'spawnBeacon', 'spawnCart', 'spawnCard', 'spawnCharger',
  'spawnCheckpoint', 'spawnCoin', 'spawnDashBuff', 'spawnDuck',
  'spawnFinishLine', 'spawnHarrier', 'spawnLaser', 'spawnMiniboss',
  'spawnNeedler', 'spawnPercher', 'spawnPlayer', 'spawnPortal', 'spawnSerpent', 'spawnShard',
  'spawnSourceBlock', 'spawnSpitter', 'spawnSplitter', 'spawnSunman',
  'spawnSwarmer', 'spawnText', 'spawnTurret', 'spawnWisp',
  'spawnSwitch', 'spawnPressurePlate', 'spawnDoor',
  'spawnMovingPlatform', 'spawnKey', 'spawnSpikes', 'spawnCrumbleFloor',
  // Editor Studio pieces (puzzlePieces.js).
  'spawnSpawner', 'spawnAmbushTrigger', 'spawnEncounterZone',
  // Encounter module (Milestone B, puzzlePieces.js).
  'spawnCoopModule',
]);

// Map mode (D2): Tiled custom property on the map itself,
// properties=[{name:'mode',type:'string',value:'race'}]. Absent
// means 'adventure'; 'boss' is allowed for boss maps. Race maps
// are pure traversal: no enemy/boss spawns (lasers, spikes, lava,
// platforms, fans, doors and portals stay legal).
export const MAP_MODES = new Set(['adventure', 'race', 'boss']);

// Editor Studio biome themes (map property biome=<id>). Mirror of
// BIOMES in src/domStuff/editorTools.js.
export const MAP_BIOMES = new Set([
  'ruins', 'crystal', 'clockwork', 'ember', 'void',
]);

// Studio pieces that spawn/track enemies: race-banned like enemy
// spawns. Mirror of STUDIO_RACE_BANNED in editorTools.js.
export const STUDIO_RACE_BANNED = new Set([
  'spawnSpawner', 'spawnAmbushTrigger', 'spawnEncounterZone',
  // Every module spawns enemies (boss-bearing or not), so all
  // modules are race-banned like encounter zones.
  'spawnCoopModule',
]);

// Encounter module keys (spawnCoopModule `module` prop).
// Mirrors of MODULE_KEYS / MODULE_BOSS_BEARING in
// src/things/coopEncounters.js and editorTools.js.
export const MODULE_KEYS = new Set([
  'twinBells', 'crossfirePlates', 'lanternEscort',
  'torchRelay', 'wardSiege', 'mirrorHunt',
  'signalPlates', 'vaultRelay', 'seesawPlates', 'emberRelay',
  'beaconPlates', 'shadowRelay',
  'dividedChoir', 'boss',
]);
export const MODULE_BOSS_BEARING = new Set(['dividedChoir', 'boss']);

// Short enemy/boss types a spawner/encounter wave may name, and
// the encounter caps. Mirrors of WIRE_ENEMY_TYPES /
// WIRE_BOSS_TYPES / ENCOUNTER_CAPS in editorTools.js (audited by
// tools/test_editor.mjs).
export const WIRE_ENEMY_TYPES = new Set([
  'duck', 'bat', 'charger', 'bomber', 'turret', 'spitter',
  'swarmer', 'splitter', 'harrier', 'aegis', 'wisp', 'needler',
  'percher', 'serpent', 'bellcrab', 'strider', 'spool', 'cinder',
  'tick', 'gloam', 'clapper', 'mirrorling', 'latch', 'sunman',
  'kite', 'anvil', 'metronome', 'prism', 'urchin',
  'gimbal', 'plumb', 'trestle', 'abacus',
  'pennant', 'sluice', 'trowel', 'kiln', 'bellows', 'quill', 'cistern', 'moth',
  'funnel', 'sickle', 'beacon', 'cart',
]);
export const WIRE_BOSS_TYPES = new Set([
  'boss', 'miniboss',
  ...Array.from({ length: 44 }, (_, i) => `boss${i + 2}`),
]);
export const ENCOUNTER_CAPS = {
  waves: 5, perWave: 12, total: 30, bosses: 2,
  zones: 8, spawners: 32, ambushes: 16,
  modules: 4, bossModules: 2,
};

// Strict waves-spec parse ("duck:3,turret;boss9"): returns
// {waves,total,bosses} or {error}. Same grammar/caps as
// parseEncounterWaves in editorTools.js.
export function parseEncounterWaves(spec) {
  if (typeof spec !== 'string' || !spec.trim()) {
    return { error: 'encounter waves spec is empty' };
  }
  if (spec.length > 128) return { error: 'encounter waves spec too long' };
  const waveStrs = spec.split(';').map((x) => x.trim()).filter(Boolean);
  if (!waveStrs.length) return { error: 'encounter waves spec is empty' };
  if (waveStrs.length > ENCOUNTER_CAPS.waves) {
    return { error: `too many encounter waves (max ${ENCOUNTER_CAPS.waves})` };
  }
  const waves = [];
  let total = 0;
  let bosses = 0;
  for (const waveStr of waveStrs) {
    const wave = [];
    let waveTotal = 0;
    for (const token of waveStr.split(',').map((x) => x.trim()).filter(Boolean)) {
      const m = token.match(/^([a-z][a-z0-9]*)(?::(\d{1,2}))?$/);
      if (!m) return { error: `bad encounter wave token: ${token.slice(0, 24)}` };
      const type = m[1];
      const boss = WIRE_BOSS_TYPES.has(type);
      if (!boss && !WIRE_ENEMY_TYPES.has(type)) {
        return { error: `unknown encounter enemy type: ${type.slice(0, 24)}` };
      }
      const count = m[2] === undefined ? 1 : Number(m[2]);
      if (!Number.isInteger(count) || count < 1
          || count > ENCOUNTER_CAPS.perWave) {
        return { error: `encounter count for ${type} out of range` };
      }
      if (boss && count > 1) {
        return { error: `encounter boss ${type} count must be 1` };
      }
      wave.push({ type, count, boss });
      waveTotal += count;
      total += count;
      if (boss) bosses += count;
    }
    if (!wave.length) return { error: 'empty encounter wave' };
    if (waveTotal > ENCOUNTER_CAPS.perWave) {
      return { error: `encounter wave too big (max ${ENCOUNTER_CAPS.perWave})` };
    }
    waves.push(wave);
  }
  if (total > ENCOUNTER_CAPS.total) {
    return { error: `too many encounter enemies (max ${ENCOUNTER_CAPS.total})` };
  }
  if (bosses > ENCOUNTER_CAPS.bosses) {
    return { error: `too many encounter bosses (max ${ENCOUNTER_CAPS.bosses})` };
  }
  return { waves, total, bosses };
}

// Enemy/boss spawn names banned from race maps. Keep in sync with
// the mirror in src/scenes/_basegame.js (game-side spawn gate)
// and src/domStuff/editor.js (palette/lint).
export const ENEMY_SPAWN_NAMES = new Set([
  'spawnDuck', 'spawnBat', 'spawnCharger', 'spawnBomber',
  'spawnTurret', 'spawnSpitter', 'spawnSwarmer', 'spawnSplitter',
  'spawnHarrier', 'spawnAegis', 'spawnWisp', 'spawnNeedler', 'spawnPercher', 'spawnSerpent', 'spawnBellcrab', 'spawnStrider', 'spawnSpool', 'spawnCinder',
  'spawnTick', 'spawnGloam', 'spawnClapper', 'spawnMirrorling', 'spawnLatch',
  'spawnKite', 'spawnAnvil', 'spawnMetronome', 'spawnPrism', 'spawnUrchin',
  'spawnGimbal', 'spawnPlumb', 'spawnTrestle', 'spawnAbacus',
  'spawnPennant', 'spawnSluice', 'spawnTrowel', 'spawnKiln', 'spawnBellows', 'spawnQuill', 'spawnCistern', 'spawnMoth', 'spawnFunnel', 'spawnSickle', 'spawnBeacon', 'spawnCart',
  'spawnSunman', 'spawnMiniboss',
  'spawnBoss', 'spawnBoss2', 'spawnBoss3', 'spawnBoss4', 'spawnBoss5',
  'spawnBoss6', 'spawnBoss7', 'spawnBoss8', 'spawnBoss9', 'spawnBoss10',
  'spawnBoss11', 'spawnBoss12', 'spawnBoss13', 'spawnBoss14', 'spawnBoss15', 'spawnBoss16', 'spawnBoss17', 'spawnBoss18', 'spawnBoss19', 'spawnBoss20', 'spawnBoss21', 'spawnBoss22', 'spawnBoss23', 'spawnBoss24', 'spawnBoss25', 'spawnBoss26', 'spawnBoss27', 'spawnBoss28', 'spawnBoss29', 'spawnBoss30', 'spawnBoss31', 'spawnBoss32', 'spawnBoss33', 'spawnBoss34', 'spawnBoss35', 'spawnBoss36', 'spawnBoss37', 'spawnBoss38', 'spawnBoss39', 'spawnBoss40', 'spawnBoss41', 'spawnBoss42', 'spawnBoss43', 'spawnBoss44', 'spawnBoss45',
]);

// Read the map mode. Returns {mode} (absent = 'adventure') or
// {error} for a malformed properties list / unknown mode value.
export function readMapMode(map) {
  if (map.properties === undefined) return { mode: 'adventure' };
  if (!Array.isArray(map.properties) || map.properties.length > 20) {
    return { error: 'map properties malformed' };
  }
  const biomeProp = map.properties.find(
    (p) => isPlainObject(p) && p.name === 'biome');
  if (biomeProp && !MAP_BIOMES.has(biomeProp.value)) {
    return { error: `unknown map biome: ${String(biomeProp.value).slice(0, 40)}` };
  }
  const prop = map.properties.find(
    (p) => isPlainObject(p) && p.name === 'mode');
  if (!prop) return { mode: 'adventure' };
  if (!MAP_MODES.has(prop.value)) {
    return { error: `unknown map mode: ${String(prop.value).slice(0, 40)}` };
  }
  return { mode: prop.value };
}

const TILE_LAYERS = ['layer1', 'layer2', 'walls', 'walls2'];

// Small built-in profanity list. Matched against a normalized form
// (lowercase, common leetspeak folded, non-letters stripped) so
// "f.u.c.k" and "sh1t" don't slip through. Deliberately short —
// this is a basics filter, not a moderation system.
const PROFANITY = [
  'fuck', 'shit', 'bitch', 'cunt', 'nigger', 'nigga', 'faggot',
  'retard', 'whore', 'slut', 'pussy', 'asshole', 'bastard', 'dickhead',
  'motherfucker', 'cock', 'wanker', 'twat', 'kike', 'spic', 'chink',
];

function normalizeForFilter(s) {
  return s.toLowerCase()
    .replace(/[0@]/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e')
    .replace(/4/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't')
    .replace(/[^a-z]/g, '');
}

export function containsProfanity(s) {
  // Short words match whole tokens only, so "spicy" (spic) and
  // "peacock" (cock) pass; longer words still match as substrings
  // ("motherfucker"). Leet folding applies per token ("sh1t").
  // Runs of single-letter tokens are also joined, so "f.u.c.k"
  // doesn't slip through the whole-word rule.
  const tokens = String(s).toLowerCase().split(/[^a-z0-9@$!|]+/)
    .filter(Boolean).map(normalizeForFilter).filter(Boolean);
  const joinedSingles = tokens.filter((t) => t.length === 1).join('');
  const candidates = joinedSingles.length > 1
    ? [...tokens, joinedSingles] : tokens;
  return PROFANITY.some((w) => (w.length <= 4
    ? candidates.some((t) => t === w)
    : candidates.some((t) => t.includes(w))));
}

// Validate a short display string (title/author/player name).
// Returns {value} trimmed, or {error}.
export function validateShortString(raw, { label, max, required = true }) {
  if (raw === undefined || raw === null) raw = '';
  if (typeof raw !== 'string') return { error: `${label} must be a string` };
  const value = raw.trim();
  if (!value) {
    return required ? { error: `${label} is required` } : { value: '' };
  }
  if (value.length > max) return { error: `${label} too long (max ${max} chars)` };
  if (/[<>]/.test(value)) return { error: `${label} must not contain < or >` };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return { error: `${label} contains control characters` };
  }
  if (containsProfanity(value)) return { error: `${label} contains profanity` };
  return { value };
}

function objProps(o) {
  const out = {};
  for (const p of o.properties ?? []) out[p.name] = p.value;
  return out;
}

// Mirror linkId() in src/things/puzzlePieces.js so the validator
// wires doors to the same ids the game will use.
function sanitizeLink(v, fallback = 'a') {
  const clean = String(v ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  return clean || fallback;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Structural validation of a Tiled JSON map. Returns {error} or
// {mode, spawn, finish, routeTiles, wallsData, walls2Data, objects}.
export function validateMapStructure(map) {
  if (!isPlainObject(map)) return { error: 'map must be an object' };
  const { width, height } = map;
  if (!Number.isInteger(width) || !Number.isInteger(height)
      || width < 10 || width > MAX_MAP_WIDTH
      || height < 10 || height > MAX_MAP_HEIGHT) {
    return { error: `map width must be 10..${MAX_MAP_WIDTH} and height 10..${MAX_MAP_HEIGHT} whole tiles` };
  }
  if (width * height > MAX_MAP_AREA) {
    return { error: `map area too large (max ${MAX_MAP_AREA} tiles)` };
  }
  if ((map.tilewidth !== undefined && map.tilewidth !== TILE)
      || (map.tileheight !== undefined && map.tileheight !== TILE)) {
    return { error: 'tile size must be 32' };
  }
  if (map.orientation !== undefined && map.orientation !== 'orthogonal') {
    return { error: 'map orientation must be orthogonal' };
  }
  if (map.infinite) return { error: 'infinite maps are not supported' };
  const { mode, error: modeError } = readMapMode(map);
  if (modeError) return { error: modeError };
  if (!Array.isArray(map.layers) || map.layers.length > 10) {
    return { error: 'map layers missing or too many' };
  }

  const tileData = {};
  let objects = null;
  const seenLayerNames = new Set();
  for (const layer of map.layers) {
    if (!isPlainObject(layer) || typeof layer.name !== 'string') {
      return { error: 'malformed layer' };
    }
    // Duplicate names: this validator would read the last copy while
    // Phaser plays the first, so a map could validate against
    // geometry that is not what players get. Reject outright.
    if (seenLayerNames.has(layer.name)) {
      return { error: `duplicate layer name: ${layer.name.slice(0, 40)}` };
    }
    seenLayerNames.add(layer.name);
    if (TILE_LAYERS.includes(layer.name)) {
      // Geometry the game/validator don't model: an offset or
      // parallax layer would validate against tiles that render
      // somewhere else. Reject rather than guess.
      if ((layer.offsetx ?? 0) !== 0 || (layer.offsety ?? 0) !== 0
          || (layer.x ?? 0) !== 0 || (layer.y ?? 0) !== 0
          || (layer.parallaxx ?? 1) !== 1 || (layer.parallaxy ?? 1) !== 1
          || layer.infinite
          || (layer.orientation !== undefined
            && layer.orientation !== 'orthogonal')) {
        return { error: `layer ${layer.name} has unsupported offset/parallax/infinite/orientation` };
      }
      if (layer.type !== 'tilelayer' || !Array.isArray(layer.data)
          || layer.data.length !== width * height) {
        return { error: `layer ${layer.name} data must be ${width * height} tile ids` };
      }
      for (const gid of layer.data) {
        // Tiled flip flags live in the top 3 bits (Milestone
        // A fix 8): validate the stripped base gid, preserve
        // the original stored value (flips included) as-is.
        // Signed int32 values from older editor flips are
        // accepted via >>>0 for the same reason.
        const base = (gid >>> 0) & ~0xe0000000;
        if (!Number.isInteger(gid)
            || gid < -0x80000000 || gid > 0xffffffff
            || base > MAX_TILE_GID) {
          return { error: `unknown tile id in layer ${layer.name}` };
        }
      }
      tileData[layer.name] = layer.data;
    } else if (layer.name === 'objects') {
      if (layer.type !== 'objectgroup' || !Array.isArray(layer.objects)) {
        return { error: 'objects layer malformed' };
      }
      objects = layer.objects;
    }
    // Unknown extra layers are ignored by the game; they still count
    // toward the body-size cap, so no further checks needed.
  }
  if (!tileData.walls) return { error: 'map has no walls layer' };
  if (!objects) return { error: 'map has no objects layer' };
  if (objects.length > MAX_OBJECTS) return { error: `too many objects (max ${MAX_OBJECTS})` };

  let spawn = null;
  let finish = null;
  let portalCount = 0;
  let boosterCount = 0;
  let spawnerCount = 0;
  let ambushCount = 0;
  let encounterCount = 0;
  let moduleCount = 0;
  let bossModuleCount = 0;
  const signalLinks = new Set(); // switch/plate/ambush/encounter links
  const keyLinks = new Set();
  const doors = [];
  const wiredTargets = []; // {name, link, invert} spawner/spikes/laser
  for (const obj of objects) {
    if (!isPlainObject(obj) || typeof obj.name !== 'string'
        || !SPAWN_ALLOWLIST.has(obj.name)) {
      return { error: `unknown object type: ${String(obj?.name).slice(0, 40)}` };
    }
    if (mode === 'race' && ENEMY_SPAWN_NAMES.has(obj.name)) {
      return { error: 'race maps cannot contain enemies or bosses' };
    }
    if (mode === 'race' && STUDIO_RACE_BANNED.has(obj.name)) {
      return { error: 'race maps cannot contain spawners, ambush triggers, encounter zones or modules' };
    }
    if (!Number.isFinite(obj.x) || !Number.isFinite(obj.y)
        || obj.x < 0 || obj.x > width * TILE
        || obj.y < 0 || obj.y > height * TILE) {
      return { error: `object ${obj.name} position out of bounds` };
    }
    if (obj.properties !== undefined) {
      if (!Array.isArray(obj.properties) || obj.properties.length > 20) {
        return { error: `object ${obj.name} properties malformed` };
      }
      for (const p of obj.properties) {
        if (!isPlainObject(p) || typeof p.name !== 'string' || p.name.length > 32) {
          return { error: `object ${obj.name} property malformed` };
        }
        const v = p.value;
        const ok = typeof v === 'boolean' || Number.isFinite(v)
          || (typeof v === 'string' && v.length <= 128 && !/[<>]/.test(v));
        if (!ok) return { error: `object ${obj.name} property value invalid` };
      }
    }
    if (obj.text !== undefined) {
      const t = isPlainObject(obj.text) ? obj.text.text : undefined;
      if (typeof t !== 'string' || t.length > 200 || /[<>]/.test(t)
          || containsProfanity(t)) {
        return { error: 'text object content invalid' };
      }
    }
    if (obj.name === 'spawnPlayer' && !spawn) spawn = obj;
    if (obj.name === 'spawnFinishLine' && !finish) finish = obj;
    if (obj.name === 'spawnPortal') portalCount++;
    if (obj.name === 'spawnBooster') boosterCount++;
    if (obj.name === 'spawnSwitch' || obj.name === 'spawnPressurePlate') {
      signalLinks.add(sanitizeLink(objProps(obj).link));
    } else if (obj.name === 'spawnKey') {
      keyLinks.add(sanitizeLink(objProps(obj).link));
    } else if (obj.name === 'spawnDoor') {
      doors.push(objProps(obj));
    }
    // Editor Studio pieces: field allowlists + caps. Every new
    // field is checked here; the runtime clamps again.
    const props = objProps(obj);
    const intIn = (v, lo, hi) => Number.isInteger(Number(v))
      && Number(v) >= lo && Number(v) <= hi;
    if (obj.name === 'spawnSpawner') {
      spawnerCount++;
      const enemy = String(props.enemy ?? 'duck');
      if (!WIRE_ENEMY_TYPES.has(enemy) && !WIRE_BOSS_TYPES.has(enemy)) {
        return { error: `spawner enemy type not allowed: ${enemy.slice(0, 24)}` };
      }
      const maxCount = WIRE_BOSS_TYPES.has(enemy) ? 1 : 8;
      if (props.count !== undefined && !intIn(props.count, 1, maxCount)) {
        return { error: `spawner count must be 1..${maxCount}` };
      }
      if (props.interval !== undefined
          && !(Number.isFinite(Number(props.interval))
            && Number(props.interval) >= 0 && Number(props.interval) <= 10)) {
        return { error: 'spawner interval must be 0..10 seconds' };
      }
      wiredTargets.push({ name: obj.name, link: sanitizeLink(props.link), invert: false });
    } else if (obj.name === 'spawnAmbushTrigger') {
      ambushCount++;
      if (props.width !== undefined && !intIn(props.width, 2, 40)) {
        return { error: 'ambush trigger width must be 2..40 tiles' };
      }
      if (props.height !== undefined && !intIn(props.height, 2, 24)) {
        return { error: 'ambush trigger height must be 2..24 tiles' };
      }
      signalLinks.add(sanitizeLink(props.link));
    } else if (obj.name === 'spawnEncounterZone') {
      encounterCount++;
      if (props.width !== undefined && !intIn(props.width, 2, 40)) {
        return { error: 'encounter zone width must be 2..40 tiles' };
      }
      if (props.height !== undefined && !intIn(props.height, 2, 20)) {
        return { error: 'encounter zone height must be 2..20 tiles' };
      }
      const parsed = parseEncounterWaves(props.waves);
      if (parsed.error) return { error: parsed.error };
      // Link is optional (empty = no wire out of the zone).
      if (props.link) signalLinks.add(sanitizeLink(props.link));
    } else if (obj.name === 'spawnCoopModule') {
      moduleCount++;
      const moduleKey = String(props.module ?? '');
      if (!MODULE_KEYS.has(moduleKey)) {
        return { error: `unknown encounter module: ${moduleKey.slice(0, 24)}` };
      }
      if (MODULE_BOSS_BEARING.has(moduleKey)) bossModuleCount++;
      if (moduleKey === 'boss') {
        const boss = String(props.boss ?? 'miniboss');
        if (!WIRE_BOSS_TYPES.has(boss)) {
          return { error: `module boss type not allowed: ${boss.slice(0, 24)}` };
        }
      } else if (props.boss !== undefined
          && !WIRE_BOSS_TYPES.has(String(props.boss))) {
        return { error: `module boss type not allowed: ${String(props.boss).slice(0, 24)}` };
      }
      if (props.width !== undefined && !intIn(props.width, 12, 40)) {
        return { error: 'module width must be 12..40 tiles' };
      }
      if (props.height !== undefined && !intIn(props.height, 6, 20)) {
        return { error: 'module height must be 6..20 tiles' };
      }
      if (props.finale !== undefined
          && typeof props.finale !== 'boolean'
          && props.finale !== 0 && props.finale !== 1) {
        return { error: 'module finale flag must be boolean' };
      }
      // Link is optional (empty = no wire out of the module);
      // clearing drives it ON like an encounter zone.
      if (props.link) signalLinks.add(sanitizeLink(props.link));
    } else if ((obj.name === 'spawnSpikes' || obj.name === 'spawnLaser')
        && props.link) {
      wiredTargets.push({
        name: obj.name,
        link: sanitizeLink(props.link),
        invert: props.invert === true || props.invert === 'true'
          || props.invert === 1,
      });
    }
  }
  if (spawnerCount > ENCOUNTER_CAPS.spawners) {
    return { error: `too many spawners (max ${ENCOUNTER_CAPS.spawners})` };
  }
  if (ambushCount > ENCOUNTER_CAPS.ambushes) {
    return { error: `too many ambush triggers (max ${ENCOUNTER_CAPS.ambushes})` };
  }
  if (encounterCount > ENCOUNTER_CAPS.zones) {
    return { error: `too many encounter zones (max ${ENCOUNTER_CAPS.zones})` };
  }
  if (moduleCount > ENCOUNTER_CAPS.modules) {
    return { error: `too many encounter modules (max ${ENCOUNTER_CAPS.modules})` };
  }
  if (bossModuleCount > ENCOUNTER_CAPS.bossModules) {
    return { error: `too many boss-bearing modules (max ${ENCOUNTER_CAPS.bossModules})` };
  }
  // A wired target whose link nothing drives is dead content
  // (spawner never fires, hazard never live) — reject, except an
  // inverted hazard, which is live while its (absent) link is off.
  for (const target of wiredTargets) {
    if (!signalLinks.has(target.link) && !target.invert) {
      return { error: `${target.name} link has no switch, plate, ambush trigger, encounter zone or module: ${target.link}` };
    }
  }
  if (portalCount > MAX_PORTALS) {
    return { error: `too many portals (max ${MAX_PORTALS})` };
  }
  if (boosterCount > MAX_BOOSTERS) {
    return { error: `too many fan boosters (max ${MAX_BOOSTERS})` };
  }
  // Every door must be openable: a link door needs a switch/plate
  // with that link; a key door needs a key with that id. (Game
  // semantics: a key door ignores its link.)
  for (const props of doors) {
    const keyId = props.key ? sanitizeLink(props.key, '') : '';
    if (keyId) {
      if (!keyLinks.has(keyId)) {
        return { error: `locked door has no matching key: ${keyId}` };
      }
    } else if (!signalLinks.has(sanitizeLink(props.link))) {
      return { error: `door link has no switch, pressure plate, ambush trigger, encounter zone or module: ${sanitizeLink(props.link)}` };
    }
  }
  if (!spawn) return { error: 'map needs a spawn (spawnPlayer)' };
  if (!finish) return { error: 'map needs a finish (spawnFinishLine)' };

  const routeTiles = Math.hypot(finish.x - spawn.x, finish.y - spawn.y) / TILE;
  return {
    mode, spawn, finish, routeTiles, objects,
    wallsData: tileData.walls, walls2Data: tileData.walls2 || null,
    width, height,
  };
}

// --- Reachability: body-box BFS port of tools/map_clearance.py ---

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

class MapSim {
  constructor(width, height, wallsData, walls2Data, objects = [], finish = null) {
    this.W = width;
    this.H = height;
    if (!wallsData) wallsData = new Uint8Array(width * height);
    this.solid = new Uint8Array(width * height);
    // Row bit-chunks (32 tiles per word, one pad word each side)
    // so a 24-wide geometry window row is two word ops instead of
    // 24 tile reads. Bit tx+32 of a row = tile tx; out-of-map
    // tiles read 0, matching jumpSim's empty out-of-bounds.
    // Filled in the same pass as `solid`.
    this.chunksPerRow = Math.ceil(width / 32) + 2;
    this.rowChunks = new Uint32Array(height * this.chunksPerRow);
    for (let ty = 0; ty < height; ty++) {
      const base = ty * width;
      const cbase = ty * this.chunksPerRow;
      for (let tx = 0; tx < width; tx++) {
        if (wallsData[base + tx]
            || (walls2Data && walls2Data[base + tx])) {
          this.solid[base + tx] = 1;
          this.rowChunks[cbase + (tx >> 5) + 1] |= 1 << (tx & 31);
        }
      }
    }
    // Interaction pieces: doors/switches/keys are passable (gating
    // is a puzzle, not geometry). A moving platform contributes
    // only its start and end REST surfaces as solid — marking the
    // whole swept path made a vertical platform a solid wall.
    // Riding between the rests is a BFS edge in checkFinishReachable.
    this.platforms = [];
    // Finish trigger AABB (see FINISH_BOX). Overlap is checked for
    // grounded BFS states AND along fall/jump trajectories, matching
    // the game's overlap: a finish over a shaft triggers mid-flight.
    this.finishBox = finish ? {
      x0: finish.x - FINISH_BOX.w / 2, x1: finish.x + FINISH_BOX.w / 2,
      y0: finish.y + FINISH_BOX.bottom - FINISH_BOX.h,
      y1: finish.y + FINISH_BOX.bottom,
    } : null;
    this.hitFinish = false;
    for (const o of objects) {
      if (o.name === 'spawnCrumbleFloor') {
        // Timed floor: standable slab. x/y is the placement tile
        // CENTRE (editor convention); the client slab spans
        // [x-w*16, x+w*16) with top y-16, so an even width covers
        // w+1 tile columns partially — model that exact span.
        const w = Math.round(clampNum(objProps(o).width, 2, 10, 4));
        const cy = Math.floor((o.y - TILE / 2) / TILE);
        const tx0 = Math.floor((o.x - w * TILE / 2) / TILE);
        const tx1 = Math.floor((o.x + w * TILE / 2 - 1) / TILE);
        for (let tx = tx0; tx <= tx1; tx++) {
          if (tx >= 0 && tx < width && cy >= 0 && cy < height) {
            this.solid[cy * width + tx] = 1;
            this.rowChunks[cy * this.chunksPerRow + (tx >> 5) + 1]
              |= 1 << (tx & 31);
          }
        }
        continue;
      }
      if (o.name !== 'spawnMovingPlatform') continue;
      const props = objProps(o);
      const dx = clampNum(props.dx, -30, 30, 6);
      const dy = clampNum(props.dy, -30, 30, 0);
      const w = Math.round(clampNum(props.width, 2, 8, 3));
      const rests = [0, 1].map((t) => ({
        cx: o.x + dx * TILE * t,
        top: o.y - TILE / 2 + dy * TILE * t,
        halfW: (w * TILE) / 2,
      }));
      this.platforms.push(rests);
      for (const rest of rests) {
        const ty = Math.floor(rest.top / TILE);
        const tx0 = Math.floor((rest.cx - rest.halfW) / TILE);
        const tx1 = Math.floor((rest.cx + rest.halfW - 1) / TILE);
        for (let tx = tx0; tx <= tx1; tx++) {
          if (tx >= 0 && tx < width && ty >= 0 && ty < height) {
            this.solid[ty * width + tx] = 1;
            this.rowChunks[ty * this.chunksPerRow + (tx >> 5) + 1]
              |= 1 << (tx & 31);
          }
        }
      }
    }
    // Next solid row at-or-below each (column, row), for O(1)
    // analytic falls instead of 4px stepping.
    this.colNext = new Int16Array(width * (height + 1)).fill(-1);
    for (let tx = 0; tx < width; tx++) {
      let next = -1;
      for (let ty = height - 1; ty >= 0; ty--) {
        if (this.solid[ty * width + tx]) next = ty;
        this.colNext[tx * (height + 1) + ty] = next;
      }
    }
    // Jump-outcome memo, keyed by local geometry signature (see
    // jump()). Corridor states repeat the same signature for long
    // stretches, so most jumps per state become lookups. The
    // window reaches 18 rows below the feet: tall towers repeat
    // every ~14 rows, so a jump that falls to the tier below
    // stays inside the window and its outcome is cacheable —
    // with the old +2-row window those long falls (the expensive
    // sims) exited and re-simulated at every tier.
    this.jumpCache = new Map(); // hash -> [{masks, bySub}]
    this._cacheCount = 0;
    this._winX = null;
    this._winFeet = null;
    this._masks = new Int32Array(27);
    this._sigHash = 0;
    this._cacheEntry = null;
    this._extended = false;
    this._subBase = 0;
    this._jumpExited = false;
  }

  boxHits(x, y) {
    // Shifted-int tile range (see jumpSim hits).
    let x0 = ((x + 8192) >> 5) - 256;
    let x1 = ((x + 8232.24) >> 5) - 256;
    let y0 = ((y + 8192) >> 5) - 256;
    let y1 = ((y + 8279.49) >> 5) - 256;
    const { solid, W, H } = this;
    if (x1 < 0 || x0 >= W || y1 < 0 || y0 >= H) return false;
    if (x0 < 0) x0 = 0;
    if (x1 >= W) x1 = W - 1;
    if (y0 < 0) y0 = 0;
    if (y1 >= H) y1 = H - 1;
    for (let ty = y0; ty <= y1; ty++) {
      const base = ty * W;
      for (let tx = x0; tx <= x1; tx++) {
        if (solid[base + tx]) return true;
      }
    }
    return false;
  }

  // Solid tile directly under the body at feetY (the floor half
  // of grounded(), split out so the BFS walk can reuse its
  // boxHits result instead of checking the body twice).
  floorSolid(x, feetY) {
    if (feetY % TILE > 0.5) return false;
    const ty = Math.floor(feetY / TILE);
    if (ty < 0 || ty >= this.H) return false;
    let x0 = ((x + 8192) >> 5) - 256;
    let x1 = ((x + 8232.24) >> 5) - 256;
    if (x1 < 0 || x0 >= this.W) return false;
    if (x0 < 0) x0 = 0;
    if (x1 >= this.W) x1 = this.W - 1;
    const base = ty * this.W;
    for (let tx = x0; tx <= x1; tx++) {
      if (this.solid[base + tx]) return true;
    }
    return false;
  }

  // Player body box at top-left (x, y) overlaps the finish box?
  overlapsFinish(x, y) {
    const b = this.finishBox;
    return !!b && x < b.x1 && x + BODY_W > b.x0
      && y < b.y1 && y + BODY_H > b.y0;
  }

  grounded(x, feetY) {
    return !this.boxHits(x, feetY - BODY_H)
      && this.floorSolid(x, feetY);
  }

  fall(x, feetY, knownClear = false) {
    // Analytic fast path: with the body initially clear and no
    // finish overlap possible, the first contact is the body bottom
    // meeting the highest solid tile top at-or-below feetY in the
    // overlapped columns — exactly where the 4px stepping below
    // lands. Anything else (initial overlap, finish in the fall
    // column) keeps the stepping loop.
    const b = this.finishBox;
    const finishInColumn = b && x < b.x1 && x + BODY_W > b.x0;
    if (!finishInColumn
        && (knownClear || !this.boxHits(x, feetY - BODY_H))) {
      const startRow = Math.max(0, Math.ceil(feetY / TILE));
      if (startRow > this.H) return null;
      const x0 = Math.max(0, Math.floor(x / TILE));
      const x1 = Math.min(this.W - 1,
        Math.floor((x + BODY_W - 0.01) / TILE));
      let ty = -1;
      for (let tx = x0; tx <= x1; tx++) {
        const cand = this.colNext[tx * (this.H + 1) + startRow];
        if (cand >= 0 && (ty < 0 || cand < ty)) ty = cand;
      }
      if (ty < 0) return null;
      const feet = ty * TILE;
      return this.grounded(x, feet) ? feet : null;
    }
    // Fall to the map bottom, not a fixed distance: a legit tall
    // map (up to 200 tiles) can have a drop shaft far longer than
    // any fixed cap, and capping rejected those maps outright.
    const bottom = this.H * TILE + TILE;
    let y = feetY;
    while (y < bottom) {
      y += 4;
      if (this.overlapsFinish(x, y - BODY_H)) this.hitFinish = true;
      if (this.boxHits(x, y - BODY_H)) {
        const ty = Math.floor((y - 0.01) / TILE);
        const feet = ty * TILE;
        return this.grounded(x, feet) ? feet : null;
      }
    }
    return null;
  }

  // Whole-state version of jump()'s flat-corridor prune: floor
  // continuous and standing rows clear for 11 tiles both ways =>
  // every jump lands back on walk-reachable floor (overhead landings
  // are rise >= 128px, filtered by the BFS), so the BFS can skip
  // all 14 jump sims for this state instead of pruning per jump.
  // Near the finish box jump trajectories can finish mid-flight,
  // so those states never count as flat. Tall maps are mostly flat
  // tier floors; this is what keeps their BFS inside budget.
  isFlatCorridor(x, feetY) {
    if (feetY % TILE !== 0) return false;
    const b = this.finishBox;
    if (b && Math.abs(x - b.x0) < 512 && Math.abs(feetY - b.y1) < 512) {
      return false;
    }
    const feetRow = feetY / TILE;
    if (feetRow + 3 > this.H || feetRow < 3) return false;
    // Window masks (prepareWindow): floor row index 8 must be
    // solid across all 24 columns (out-of-map bits are 0, so an
    // edge state never counts), standing rows 5..7 clear.
    this.prepareWindow(x, feetY);
    const masks = this._masks;
    return masks[8] === 0xffffff
      && masks[5] === 0 && masks[6] === 0 && masks[7] === 0;
  }

  // Geometry window around a takeoff: cols cx-11..cx+12, rows
  // feetRow-8..feetRow+18, one 24-bit mask per row (bit i =
  // column cx-11+i; floor row index 8, standing rows 5..7).
  // Built once per BFS state and shared by isFlatCorridor and
  // every jump variant; also resolves the jump-cache entry for
  // this signature (hash bucket + exact mask compare, so a hash
  // collision can never return another geometry's outcome).
  prepareWindow(x, feetY) {
    if (this._winX === x && this._winFeet === feetY) return;
    this._winX = x;
    this._winFeet = feetY;
    this._extended = false;
    this._cacheEntry = null;
    const feetRow = Math.floor(feetY / TILE);
    const cx = Math.floor(x / TILE);
    this._subBase = ((x - cx * TILE) * 64
      + Math.round((feetY - feetRow * TILE) * 2)) * 131072;
    // Top 11 rows only (flat/prune checks); the 16 rows below
    // are built lazily by ensureExtended() when a jump actually
    // needs the cache — flat and fully-pruned states never pay.
    this._sigHash = this._buildMasks(cx, feetRow, 0, 11, 2166136261);
  }

  _buildMasks(cx, feetRow, from, to, hash) {
    const bitpos = cx + 21; // (cx-11) + 32 pad bits
    const chunk = bitpos >> 5;
    const shift = bitpos & 31;
    const { rowChunks, chunksPerRow, H } = this;
    const masks = this._masks;
    for (let i = from; i < to; i++) {
      const ty = feetRow - 8 + i;
      let mask = 0;
      if (ty >= 0 && ty < H) {
        const cbase = ty * chunksPerRow + chunk;
        mask = (rowChunks[cbase] >>> shift)
          | (shift ? rowChunks[cbase + 1] << (32 - shift) : 0);
        mask &= 0xffffff;
      }
      masks[i] = mask;
      hash = Math.imul(hash ^ mask, 16777619);
    }
    return hash;
  }

  ensureExtended(x, feetY) {
    if (this._extended) return;
    this._extended = true;
    const feetRow = Math.floor(feetY / TILE);
    const cx = Math.floor(x / TILE);
    this._sigHash = this._buildMasks(cx, feetRow, 11, 27, this._sigHash);
    const bucket = this.jumpCache.get(this._sigHash);
    if (bucket) {
      const masks = this._masks;
      for (const entry of bucket) {
        let same = true;
        for (let i = 0; i < 27; i++) {
          if (entry.masks[i] !== masks[i]) { same = false; break; }
        }
        if (same) { this._cacheEntry = entry; break; }
      }
    }
  }

  // Memoized jump: the outcome depends only on the solid tiles in
  // the window above (a full jump travels <=10 tiles across and
  // <=5 up; the 18 rows below cover falls to the next tier) plus
  // the sub-tile takeoff offset. Identical signature => identical
  // trajectory, so cache [dx, dFeet]. A trajectory that leaves the
  // window (long fall off a cliff, ceiling-bonk drift) is never
  // cached. Near the finish box the hitFinish side effect matters,
  // so those jumps always simulate.
  jump(x, feetY, vx, rise = JUMP_RISE) {
    const feetRow = Math.floor(feetY / TILE);
    const b = this.finishBox;
    if (feetRow + 3 > this.H
        || (b && Math.abs(x - b.x0) < 512
          && Math.abs(feetY - b.y1) < 512)) {
      return this.jumpSim(x, feetY, vx, rise, false);
    }
    this.prepareWindow(x, feetY);
    // Flat-corridor prune: floor continuous and standing-height
    // rows clear across the jump's range => it lands on the same
    // floor at a walk-reachable spot, so simulating it cannot add
    // a state. Overhead solids (rows -8..-4) only bonk it back to
    // that floor, or get landed on at rise >= 128px, which the BFS
    // filters out anyway (MAX_STAIR_RISE). (Near the finish we
    // already bypassed above, so no finish trajectory is lost.)
    if (feetY % TILE === 0) {
      const rangeMask = vx > 0 ? 0x7ff800 : vx < 0 ? 0x1fff : 0x1800;
      const masks = this._masks;
      if ((masks[8] & rangeMask) === rangeMask
          && !(masks[5] & rangeMask) && !(masks[6] & rangeMask)
          && !(masks[7] & rangeMask)) {
        return null;
      }
    }
    this.ensureExtended(x, feetY);
    const subKey = this._subBase + (vx + 250) * 256 + Math.round(rise);
    const entry = this._cacheEntry;
    if (entry) {
      const cached = entry.bySub.get(subKey);
      if (cached !== undefined) {
        return cached ? [x + cached[0], feetY + cached[1]] : null;
      }
    }
    const r = this.jumpSim(x, feetY, vx, rise, true);
    if (!this._jumpExited && this._cacheCount < 60000) {
      let e = entry;
      if (!e) {
        e = { masks: Array.from(this._masks), bySub: new Map() };
        const bucket = this.jumpCache.get(this._sigHash);
        if (bucket) bucket.push(e);
        else this.jumpCache.set(this._sigHash, [e]);
        this._cacheEntry = e;
        this._cacheCount++;
      }
      e.bySub.set(subKey, r ? [r[0] - x, r[1] - feetY] : null);
    }
    return r;
  }

  jumpSim(x, feetY, vx, rise, trackExit) {
    let vy = -Math.sqrt(2 * GRAVITY * rise);
    let px = x;
    let py = feetY - BODY_H;
    const cx = Math.floor(x / TILE);
    const minX = (cx - 11) * TILE;
    const maxX = (cx + 13) * TILE;
    const maxBottom = (Math.floor(feetY / TILE) + 19) * TILE;
    this._jumpExited = false;
    // dt 1/40: max step ~11.4px vertical / 6.3px horizontal, far
    // below tile size, so landing tiles are unchanged — BFS speed
    // matters on the live server's slower CPU (tall stair towers
    // are jump-sim bound and timed out live at ~100ms local;
    // dt 1/20 was tried and broke World 3 reachability).
    const dt = 1 / 40;
    const dxStep = vx * dt;
    const { solid, W, H, finishBox: b } = this;
    // Tile range via shifted ints: (v+8192)>>5 == floor(v/32)+256
    // for the coordinate range a jump can reach (|v| << 8192).
    const hits = (hx, hy) => {
      let x0 = ((hx + 8192) >> 5) - 256;
      let x1 = ((hx + 8232.24) >> 5) - 256; // +BODY_W-0.01
      let y0 = ((hy + 8192) >> 5) - 256;
      let y1 = ((hy + 8279.49) >> 5) - 256; // +BODY_H-0.01
      if (x1 < 0 || x0 >= W || y1 < 0 || y0 >= H) return false;
      if (x0 < 0) x0 = 0;
      if (x1 >= W) x1 = W - 1;
      if (y0 < 0) y0 = 0;
      if (y1 >= H) y1 = H - 1;
      for (let ty = y0; ty <= y1; ty++) {
        const base = ty * W;
        for (let tx = x0; tx <= x1; tx++) {
          if (solid[base + tx]) return true;
        }
      }
      return false;
    };
    for (let i = 0; i < 300; i++) {
      if (vx !== 0) {
        const nx = px + dxStep;
        if (trackExit && !this._jumpExited
            && (nx < minX || nx + BODY_W > maxX)) {
          this._jumpExited = true;
        }
        if (hits(nx, py)) vx = 0; else px = nx;
      }
      vy += 18; // GRAVITY * dt
      const ny = py + vy * dt;
      if (hits(px, ny)) {
        if (vy > 0) {
          const ty = Math.floor((ny + BODY_H - 0.01) / TILE);
          const feet = ty * TILE;
          if (trackExit && !this._jumpExited
              && (px < minX || px + BODY_W > maxX
                || feet >= maxBottom)) this._jumpExited = true;
          return this.grounded(px, feet) ? [px, feet] : null;
        }
        vy = 0;
      } else {
        py = ny;
      }
      if (b && px < b.x1 && px + BODY_W > b.x0
          && py < b.y1 && py + BODY_H > b.y0) this.hitFinish = true;
      if (trackExit && !this._jumpExited
          && (px < minX || px + BODY_W > maxX
            || py + BODY_H > maxBottom)) this._jumpExited = true;
      if (py > H * TILE) return null;
    }
    return null;
  }
}

// Reachability result: {reachable, timedOut}. The BFS models walk /
// fall / one ground jump (rise <= 2 tiles) plus portal, fan and
// moving-platform ride edges. It does NOT model the flap, wall
// climbing or momentum, so a false result is advisory (see
// mapsApi.js beat-it-to-publish). timedOut means the work budget
// ran out — the map is too complex to verify, a hard rejection.
//
// CPU shape: portal index + booster/platform lists are built once
// and bucketed by tile column, so each BFS state only inspects
// nearby traversal objects instead of scanning every object (the
// old O(states x objects) loop took ~33s on stacked portals).
export function checkFinishReachable(
  { width, height, wallsData, walls2Data, spawn, finish, objects = [] },
  { budgetMs = VALIDATION_BUDGET_MS } = {},
) {
  const deadline = Date.now() + budgetMs;
  const sim = new MapSim(width, height, wallsData, walls2Data, objects, finish);

  // --- traversal index, built once ---
  const portalByIndex = new Map();
  for (const o of objects) {
    if (o.name !== 'spawnPortal') continue;
    const idx = objProps(o).index;
    if (!portalByIndex.has(idx)) portalByIndex.set(idx, o);
  }
  // Bucket by tile column: portals, upward boosters, platforms.
  // Plain array indexed col+4 (cols -4..width+3) — a Map get per
  // column per state was measurable on tall maps.
  const buckets = new Array(width + 8).fill(null);
  const bucketAdd = (x, entry) => {
    const col = Math.floor(x / TILE) + 4;
    if (col < 0 || col >= buckets.length) return;
    if (!buckets[col]) buckets[col] = [];
    buckets[col].push(entry);
  };
  for (const o of objects) {
    if (o.name === 'spawnPortal') {
      const other = portalByIndex.get(objProps(o).otherPortal);
      if (other && other !== o) bucketAdd(o.x, { kind: 'portal', o, other });
    } else if (o.name === 'spawnBooster') {
      const rot = Math.abs(((o.rotation ?? 0) + 180) % 360 - 180);
      if (rot > 45) continue; // only upward fans launch to ledges
      bucketAdd(o.x, {
        kind: 'booster', o,
        power: clampNum(objProps(o).power, 0, 1400, 1000),
      });
    }
  }
  for (const rests of sim.platforms) {
    bucketAdd(rests[0].cx, { kind: 'platform', from: rests[0], to: rests[1] });
    bucketAdd(rests[1].cx, { kind: 'platform', from: rests[1], to: rests[0] });
  }
  const sx = spawn.x + TILE / 2 - BODY_W / 2;
  const startFeet = sim.fall(sx, spawn.y + TILE);
  if (startFeet === null) return { reachable: false, timedOut: false };
  const startX = Math.round(sx / 8) * 8;
  // Numeric seen key for the common case (x on the 8px grid, feet
  // a whole pixel); platform rests can give fractional feet, which
  // fall back to a string key in the same set.
  const key = (x, feet) => (Number.isInteger(feet) && x % 8 === 0
    && feet > -8192 && x > -8192 && x < 8192
    ? (feet + 8192) * 2048 + (x >> 3) + 1024
    : `${x},${feet}`);
  const seen = new Set([key(startX, startFeet)]);
  const queue = [startX, startFeet]; // flat [x, feet, x, feet, ...]
  const MAX_STATES = 250000; // 200x200 bound; real maps use far fewer

  const atFinish = (x, feet) => sim.overlapsFinish(x, feet - BODY_H);
  // Enqueue a move in generation order (walk, jump, traversal —
  // same BFS order as collecting tuples first, without the
  // per-state tuple allocations). Walk/fall/portal/booster
  // landings are already grounded-verified where produced; jump
  // landings are re-checked because the landing x is rounded to
  // the 8px grid, platform rides because the far rest may not
  // support the carried offset.
  let foundFinish = false;
  const addMove = (nx, nfeet, rise, checkGround) => {
    if (rise > MAX_STAIR_RISE) return; // required route: no big hops
    const k = key(nx, nfeet);
    if (seen.has(k)) return;
    if (checkGround && !sim.grounded(nx, nfeet)) return;
    if (atFinish(nx, nfeet)) { foundFinish = true; return; }
    seen.add(k);
    queue.push(nx, nfeet);
  };
  const JUMP_VARIANTS = [];
  for (const vx of [-RUN_SPEED, -120, 0, 120, RUN_SPEED]) {
    for (const rise of [JUMP_RISE, 80]) JUMP_VARIANTS.push([vx, rise]);
  }

  for (let qi = 0; qi < queue.length; qi += 2) {
    if ((qi & 511) === 0 && Date.now() > deadline) {
      return { reachable: false, timedOut: true };
    }
    const x = queue[qi];
    const feet = queue[qi + 1];
    if (atFinish(x, feet) || sim.hitFinish) {
      return { reachable: true, timedOut: false };
    }
    if (seen.size > MAX_STATES) return { reachable: false, timedOut: true };
    for (const dx of [-8, 8]) {
      const nx = x + dx;
      if (sim.boxHits(nx, feet - BODY_H)) continue;
      if (sim.floorSolid(nx, feet)) addMove(nx, feet, 0, false);
      else {
        const land = sim.fall(nx, feet, true);
        if (land !== null) addMove(nx, land, 0, false);
      }
    }
    if (foundFinish || sim.hitFinish) {
      return { reachable: true, timedOut: false };
    }
    if (!sim.isFlatCorridor(x, feet)) {
      for (const [vx, rise] of JUMP_VARIANTS) {
        const r = sim.jump(x, feet, vx, rise);
        if (sim.hitFinish) return { reachable: true, timedOut: false };
        if (r) addMove(Math.round(r[0] / 8) * 8, r[1], feet - r[1], true);
        if (foundFinish) return { reachable: true, timedOut: false };
      }
    }
    // Puzzle traversal from nearby objects only: linked portals
    // teleport; upward fans launch to ledges above (power-clamped
    // as in game); standing on a platform rest rides to the other.
    const col = Math.floor((x + BODY_W / 2) / TILE);
    for (let c = col - 3; c <= col + 3; c++) {
      const list = buckets[c + 4];
      if (!list) continue;
      for (const entry of list) {
      const o = entry.o;
      if (entry.kind === 'portal') {
        if (Math.abs(x + BODY_W / 2 - o.x) > 2.5 * TILE
            || Math.abs(feet - o.y) > 3 * TILE) continue;
        const lx = Math.round((entry.other.x - BODY_W / 2) / 8) * 8;
        const land = sim.fall(lx, entry.other.y + TILE);
        if (land !== null) addMove(lx, land, 0, false);
      } else if (entry.kind === 'booster') {
        if (Math.abs(x + BODY_W / 2 - o.x) > 2 * TILE
            || Math.abs(feet - o.y) > 3 * TILE) continue;
        const risePx = (entry.power * entry.power) / (2 * GRAVITY);
        for (let dtx = -6; dtx <= 6; dtx++) {
          const lx = Math.round((o.x + dtx * TILE - BODY_W / 2) / 8) * 8;
          const land = sim.fall(lx, o.y - risePx);
          if (land !== null && land < feet) addMove(lx, land, 0, false);
        }
      } else if (entry.kind === 'platform') {
        const { from, to } = entry;
        // Standing on the rest surface: feet on its top, body
        // overlapping its span. Ride keeps the relative offset.
        if (Math.abs(feet - from.top) > 0.5) continue;
        const centre = x + BODY_W / 2;
        if (centre < from.cx - from.halfW - TILE / 2
            || centre > from.cx + from.halfW + TILE / 2) continue;
        const lx = Math.round((x + (to.cx - from.cx)) / 8) * 8;
        addMove(lx, to.top, 0, true);
      }
      }
    }
    if (foundFinish) return { reachable: true, timedOut: false };
  }
  return { reachable: sim.hitFinish, timedOut: false };
}

// Boolean convenience wrapper (timeout reads as unreachable here;
// publish uses checkFinishReachable to tell them apart).
export function finishReachable(checked, options) {
  return checkFinishReachable(checked, options).reachable;
}

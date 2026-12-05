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

// Keep in sync with SPAWN_ALLOWLIST in src/scenes/_basegame.js.
export const SPAWN_ALLOWLIST = new Set([
  'spawnAegis', 'spawnBat', 'spawnBomber', 'spawnBooster', 'spawnBoss',
  'spawnBoss2', 'spawnBoss3', 'spawnCard', 'spawnCharger',
  'spawnCheckpoint', 'spawnCoin', 'spawnDashBuff', 'spawnDuck',
  'spawnFinishLine', 'spawnHarrier', 'spawnLaser', 'spawnMiniboss',
  'spawnNeedler', 'spawnPlayer', 'spawnPortal', 'spawnShard',
  'spawnSourceBlock', 'spawnSpitter', 'spawnSplitter', 'spawnSunman',
  'spawnSwarmer', 'spawnText', 'spawnTurret', 'spawnWisp',
  'spawnSwitch', 'spawnPressurePlate', 'spawnDoor',
  'spawnMovingPlatform', 'spawnKey', 'spawnSpikes',
]);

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
  const n = normalizeForFilter(s);
  return PROFANITY.some((w) => n.includes(w));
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

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Structural validation of a Tiled JSON map. Returns {error} or
// {spawn, finish, routeTiles, wallsData, walls2Data, objects}.
export function validateMapStructure(map) {
  if (!isPlainObject(map)) return { error: 'map must be an object' };
  const { width, height } = map;
  if (!Number.isInteger(width) || !Number.isInteger(height)
      || width < 10 || width > 200 || height < 10 || height > 200) {
    return { error: 'map width/height must be whole numbers 10..200' };
  }
  if ((map.tilewidth !== undefined && map.tilewidth !== TILE)
      || (map.tileheight !== undefined && map.tileheight !== TILE)) {
    return { error: 'tile size must be 32' };
  }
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
      if (layer.type !== 'tilelayer' || !Array.isArray(layer.data)
          || layer.data.length !== width * height) {
        return { error: `layer ${layer.name} data must be ${width * height} tile ids` };
      }
      for (const gid of layer.data) {
        if (!Number.isInteger(gid) || gid < 0 || gid > MAX_TILE_GID) {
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
  if (objects.length > 5000) return { error: 'too many objects (max 5000)' };

  let spawn = null;
  let finish = null;
  for (const obj of objects) {
    if (!isPlainObject(obj) || typeof obj.name !== 'string'
        || !SPAWN_ALLOWLIST.has(obj.name)) {
      return { error: `unknown object type: ${String(obj?.name).slice(0, 40)}` };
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
  }
  if (!spawn) return { error: 'map needs a spawn (spawnPlayer)' };
  if (!finish) return { error: 'map needs a finish (spawnFinishLine)' };

  const routeTiles = Math.hypot(finish.x - spawn.x, finish.y - spawn.y) / TILE;
  return {
    spawn, finish, routeTiles, objects,
    wallsData: tileData.walls, walls2Data: tileData.walls2 || null,
    width, height,
  };
}

// --- Reachability: body-box BFS port of tools/map_clearance.py ---

function objProps(o) {
  const out = {};
  for (const p of o.properties ?? []) out[p.name] = p.value;
  return out;
}

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

class MapSim {
  constructor(width, height, wallsData, walls2Data, objects = []) {
    this.W = width;
    this.H = height;
    this.solid = new Uint8Array(width * height);
    for (const data of [wallsData, walls2Data]) {
      if (!data) continue;
      for (let i = 0; i < data.length; i++) if (data[i]) this.solid[i] = 1;
    }
    // Interaction pieces: doors/switches/keys are passable (gating
    // is a puzzle, not geometry); a moving platform's swept top
    // surface is a bridge the route may ride. Clamped as in game.
    for (const o of objects) {
      if (o.name !== 'spawnMovingPlatform') continue;
      const props = objProps(o);
      const dx = clampNum(props.dx, -30, 30, 6);
      const dy = clampNum(props.dy, -30, 30, 0);
      const w = Math.round(clampNum(props.width, 2, 8, 3));
      const top = o.y - TILE / 2;
      const steps = Math.max(1, Math.round(Math.max(Math.abs(dx), Math.abs(dy)) * 2));
      for (let i = 0; i <= steps; i++) {
        const cx = o.x + (dx * TILE * i) / steps;
        const ty = Math.floor((top + (dy * TILE * i) / steps) / TILE);
        const tx0 = Math.floor((cx - (w * TILE) / 2) / TILE);
        const tx1 = Math.floor((cx + (w * TILE) / 2 - 1) / TILE);
        for (let tx = tx0; tx <= tx1; tx++) {
          if (tx >= 0 && tx < width && ty >= 0 && ty < height) {
            this.solid[ty * width + tx] = 1;
          }
        }
      }
    }
  }

  boxHits(x, y) {
    const x0 = Math.floor(x / TILE);
    const x1 = Math.floor((x + BODY_W - 0.01) / TILE);
    const y0 = Math.floor(y / TILE);
    const y1 = Math.floor((y + BODY_H - 0.01) / TILE);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (tx >= 0 && tx < this.W && ty >= 0 && ty < this.H
            && this.solid[ty * this.W + tx]) return true;
      }
    }
    return false;
  }

  grounded(x, feetY) {
    if (this.boxHits(x, feetY - BODY_H)) return false;
    if (feetY % TILE > 0.5) return false;
    const ty = Math.floor(feetY / TILE);
    const x0 = Math.floor(x / TILE);
    const x1 = Math.floor((x + BODY_W - 0.01) / TILE);
    for (let tx = x0; tx <= x1; tx++) {
      if (tx >= 0 && tx < this.W && ty >= 0 && ty < this.H
          && this.solid[ty * this.W + tx]) return true;
    }
    return false;
  }

  fall(x, feetY) {
    // Fall to the map bottom, not a fixed distance: a legit tall
    // map (up to 200 tiles) can have a drop shaft far longer than
    // any fixed cap, and capping rejected those maps outright.
    const bottom = this.H * TILE + TILE;
    let y = feetY;
    while (y < bottom) {
      y += 4;
      if (this.boxHits(x, y - BODY_H)) {
        const ty = Math.floor((y - 0.01) / TILE);
        const feet = ty * TILE;
        return this.grounded(x, feet) ? feet : null;
      }
    }
    return null;
  }

  jump(x, feetY, vx, rise = JUMP_RISE) {
    let vy = -Math.sqrt(2 * GRAVITY * rise);
    let px = x;
    let py = feetY - BODY_H;
    const dt = 1 / 240;
    for (let i = 0; i < 240 * 3; i++) {
      const nx = px + vx * dt;
      if (this.boxHits(nx, py)) vx = 0; else px = nx;
      vy += GRAVITY * dt;
      const ny = py + vy * dt;
      if (this.boxHits(px, ny)) {
        if (vy > 0) {
          const ty = Math.floor((ny + BODY_H - 0.01) / TILE);
          const feet = ty * TILE;
          return this.grounded(px, feet) ? [px, feet] : null;
        }
        vy = 0;
      } else {
        py = ny;
      }
      if (py > this.H * TILE) return null;
    }
    return null;
  }
}

// True if some grounded position reachable from spawn (walk/fall/
// ground-jump, hops rising <= 2 tiles) stands at the finish, using
// the same target tolerance as map_clearance.py.
export function finishReachable({ width, height, wallsData, walls2Data, spawn, finish, objects = [] }) {
  const sim = new MapSim(width, height, wallsData, walls2Data, objects);
  const sx = spawn.x + TILE / 2 - BODY_W / 2;
  const startFeet = sim.fall(sx, spawn.y + TILE);
  if (startFeet === null) return false;
  const start = [Math.round(sx / 8) * 8, startFeet];
  const key = (x, feet) => `${x},${feet}`;
  const seen = new Set([key(start[0], start[1])]);
  const queue = [start];
  const MAX_STATES = 250000; // 200x200 bound; real maps use far fewer

  const atFinish = (x, feet) =>
    Math.abs(x + BODY_W / 2 - (finish.x + TILE / 2)) < 2 * TILE
    && feet - finish.y >= 0 && feet - finish.y <= 5 * TILE;

  for (let qi = 0; qi < queue.length; qi++) {
    const [x, feet] = queue[qi];
    if (atFinish(x, feet)) return true;
    if (seen.size > MAX_STATES) return false;
    const moves = [];
    for (const dx of [-8, 8]) {
      const nx = x + dx;
      if (sim.grounded(nx, feet)) moves.push([nx, feet, 0]);
      else if (!sim.boxHits(nx, feet - BODY_H)) {
        const land = sim.fall(nx, feet);
        if (land !== null) moves.push([Math.round(nx / 8) * 8, land, 0]);
      }
    }
    for (const vx of [-RUN_SPEED, -200, -140, -80, 0, 80, 140, 200, RUN_SPEED]) {
      for (const rise of [JUMP_RISE, 80]) {
        const r = sim.jump(x, feet, vx, rise);
        if (r) moves.push([Math.round(r[0] / 8) * 8, r[1], feet - r[1]]);
      }
    }
    // Puzzle traversal: linked portals teleport; upward fans launch
    // to ledges above (power-clamped as in game).
    for (const o of objects) {
      if (o.name === 'spawnPortal') {
        const props = objProps(o);
        if (Math.abs(x + BODY_W / 2 - o.x) > 2.5 * TILE
            || Math.abs(feet - o.y) > 3 * TILE) continue;
        const other = objects.find((q) => q.name === 'spawnPortal'
          && objProps(q).index === props.otherPortal);
        if (other) {
          const lx = Math.round((other.x - BODY_W / 2) / 8) * 8;
          const land = sim.fall(lx, other.y + TILE);
          if (land !== null) moves.push([lx, land, 0]);
        }
      } else if (o.name === 'spawnBooster') {
        const rot = Math.abs(((o.rotation ?? 0) + 180) % 360 - 180);
        if (rot > 45) continue;
        if (Math.abs(x + BODY_W / 2 - o.x) > 2 * TILE
            || Math.abs(feet - o.y) > 3 * TILE) continue;
        const power = clampNum(objProps(o).power, 0, 1400, 1000);
        const risePx = (power * power) / (2 * GRAVITY);
        for (let dtx = -6; dtx <= 6; dtx++) {
          const lx = Math.round((o.x + dtx * TILE - BODY_W / 2) / 8) * 8;
          const land = sim.fall(lx, o.y - risePx);
          if (land !== null && land < feet) moves.push([lx, land, 0]);
        }
      }
    }
    for (const [nx, nfeet, rise] of moves) {
      if (rise > MAX_STAIR_RISE) continue; // required route: no big hops
      const k = key(nx, nfeet);
      if (seen.has(k) || !sim.grounded(nx, nfeet)) continue;
      seen.add(k);
      queue.push([nx, nfeet]);
    }
  }
  return false;
}

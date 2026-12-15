// Procedural maps (Part 19 D3 C5; item 5 bigger procgen):
// Spelunky-style stitched chunks. 50 chunk templates grouped
// into 5 biomes (stone/brick/rust/slate/ember, the tall
// towers' zones): each biome has 10 chunks (3 filler, 3 path,
// 2 drop, 2 rise) on a 24x16 grid, seeded solution path, slot
// markers resolved by biome. Rows descend through the biomes
// (biomeForRow), and danger scales with depth: deeper rows
// roll extra enemies, wider/harder spikes and (slate/ember)
// flicker lasers, so pressure builds the further down a run
// goes. Pure JS, no Phaser imports: the same seed builds the
// identical map on every client (and in node, where
// tools/test_procgen.mjs verifies 500 seeds: BFS reachable +
// map lint clean + identical hash per seed + density scaling).
//
// Chunk exit types: 0 side (L/R), 1 left-right, 2 left-right-
// down, 3 left-right-up. Doorways are rows 12-14 in both side
// walls; floor is row 15, with a down gap at x8-15 for type 2
// and ceiling gap x8-15 + stairs for type 3. Every chunk
// connects left-right at floor level, so horizontal traversal
// never depends on the path; the path only decides where the
// drops are. No portals, no fans: nothing skips danger.

export const CHUNK_W = 24;
export const CHUNK_H = 16;
export const PROC_COLS = 5;
export const PROC_ROWS = 8;

const STONE = 157;

// Biomes in descent order. gid = tile palette (tall-tower zone
// gids), enemies = slot pool for that biome (harder deeper).
export const BIOMES = [
  { id: 'stone', name: 'STONE FOOT', gid: 157,
    enemies: ['spawnDuck', 'spawnBat'] },
  { id: 'brick', name: 'BRICK RISE', gid: 182,
    enemies: ['spawnSwarmer', 'spawnCharger', 'spawnBat'] },
  { id: 'rust', name: 'RUST BELT', gid: 212,
    enemies: ['spawnSpitter', 'spawnSplitter', 'spawnBomber',
      'spawnTurret'] },
  { id: 'slate', name: 'SLATE PRESSURE', gid: 282,
    enemies: ['spawnHarrier', 'spawnAegis', 'spawnSpitter',
      'spawnTurret'] },
  { id: 'ember', name: 'EMBER CROWN', gid: 186,
    enemies: ['spawnNeedler', 'spawnWisp', 'spawnAegis',
      'spawnHarrier', 'spawnSunman'] },
];

// Which biome a chunk row belongs to: rows band evenly across
// the 5 biomes (8 rows => stone x2, brick, rust x2, slate,
// ember x2 at the default size).
export function biomeForRow(row, rows = PROC_ROWS) {
  return Math.min(BIOMES.length - 1,
    Math.floor(BIOMES.length * row / rows));
}

// Danger scaling by depth (0 = top row, 1 = bottom row):
// extra-enemy and extra-spike chances per chunk, spike size.
// Exported so tests can pin the curve, not just sample it.
export function procDanger(row, rows = PROC_ROWS) {
  const t = rows <= 1 ? 1 : row / (rows - 1);
  return {
    depth: t,
    // Sized so a full map stays near the 48-entry multiplayer
    // broadcast cap while bottom rows run ~1.6x top density.
    extraEnemyChance: 0.35 * t,
    secondEnemyChance: Math.max(0, t - 0.6) * 0.5,
    extraSpikeChance: Math.max(0, t - 0.35) * 0.55,
    spikeWidth: t >= 0.7 ? 4 : 3,
    spikeDamage: 3 + Math.floor(3 * t),
  };
}

// --- Daily Map (item 6, Evan ruled YES) ----------------------
// One deterministic procgen map per UTC day: the seed is the
// UTC date, so every client derives the identical map with no
// server round-trip. The server only stores best times per day
// (server/mapsApi.js /api/daily); it never sends the map.

// UTC calendar day as YYYY-MM-DD (the daily board's key).
export function dailyDateKey(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${p(date.getUTCMonth() + 1)}`
    + `-${p(date.getUTCDate())}`;
}

// Today's daily seed (UTC date, so every client agrees).
// Fits the #proc=SEED route alphabet/length.
export function dailyProcSeed(date = new Date()) {
  return `daily-${dailyDateKey(date)}`;
}

const DAILY_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// A YYYY-MM-DD string that is a real calendar date, else null
// (2026-02-30 must not mint a board/seed nobody else shares).
export function parseDailyDateKey(key) {
  const m = typeof key === 'string' ? key.match(DAILY_DATE_RE) : null;
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1
    && date.getUTCDate() === d ? key : null;
}

// Seed for a date key, or null when the key is not a real date.
export function dailySeedForDateKey(key) {
  return parseDailyDateKey(key) ? `daily-${key}` : null;
}

// Date key a seed belongs to ('daily-2026-12-15' -> '2026-12-15'),
// or null for ordinary proc seeds / impossible dates.
export function dailyDateFromSeed(seed) {
  return typeof seed === 'string' && seed.startsWith('daily-')
    ? parseDailyDateKey(seed.slice('daily-'.length)) : null;
}

// Next UTC midnight: when today's map rolls over.
export function nextDailyBoundary(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(),
    date.getUTCMonth(), date.getUTCDate() + 1));
}

export function msUntilNextDaily(date = new Date()) {
  return Math.max(0, nextDailyBoundary(date) - date);
}

// Countdown label H:MM:SS (hours unpadded: 23:59:59 -> 0:00:01).
export function formatDailyCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (n) => String(n).padStart(2, '0');
  return `${h}:${p(m)}:${p(s)}`;
}

// Slot markers: E enemy role, T treasure (coins), H hazard
// (spikes), C checkpoint candidate, L flicker laser (slate/
// ember only). Variants differ in platform layout + slots;
// geometry guarantees are in generateProcMap. Platforms keep
// clear of the doorway rows (12-14) and the rise stairs.
const C = (biome, type, id, platforms, slots) =>
  ({ biome, type, id: `${BIOMES[biome].id}-${id}`, platforms, slots });

export const CHUNKS = [
  // ---- stone: calm, low platforms, coins -------------------
  C(0, 0, 'fill-a', [[4, 10, 5], [15, 8, 5]], [['E', 8, 14], ['T', 17, 7]]),
  C(0, 0, 'fill-b', [[9, 11, 6]], [['H', 11, 14], ['E', 18, 14]]),
  C(0, 0, 'fill-c', [[3, 8, 4], [10, 6, 4], [17, 8, 4]], [['T', 11, 5], ['E', 5, 14]]),
  C(0, 1, 'path-a', [[6, 10, 4], [14, 10, 4]], [['E', 12, 14]]),
  C(0, 1, 'path-b', [[10, 9, 5]], [['H', 6, 14], ['T', 12, 8]]),
  C(0, 1, 'path-c', [[4, 11, 3], [17, 11, 3]], [['E', 19, 14], ['C', 12, 14]]),
  C(0, 2, 'drop-a', [[3, 10, 4], [17, 10, 4]], [['E', 5, 14]]),
  C(0, 2, 'drop-b', [[16, 11, 5]], [['H', 18, 14], ['T', 18, 10]]),
  C(0, 3, 'rise-a', [[4, 11, 3], [17, 11, 3]], [['E', 12, 14]]),
  C(0, 3, 'rise-b', [[5, 11, 4], [15, 11, 4]], [['H', 12, 14], ['T', 6, 10]]),
  // ---- brick: stepped platforms, chargers ------------------
  C(1, 0, 'fill-a', [[3, 11, 4], [8, 9, 4], [15, 7, 5]], [['E', 19, 14], ['T', 17, 6]]),
  C(1, 0, 'fill-b', [[14, 11, 4], [9, 9, 4], [3, 7, 5]], [['E', 5, 14], ['H', 16, 14]]),
  C(1, 0, 'fill-c', [[10, 8, 5]], [['E', 6, 14], ['E', 18, 14], ['T', 12, 7]]),
  C(1, 1, 'path-a', [[5, 9, 4], [15, 9, 4]], [['E', 12, 14], ['T', 7, 8]]),
  C(1, 1, 'path-b', [[9, 10, 6]], [['H', 5, 14], ['E', 19, 14]]),
  C(1, 1, 'path-c', [[4, 8, 3], [17, 8, 3]], [['C', 12, 14], ['T', 18, 7]]),
  C(1, 2, 'drop-a', [[2, 9, 4], [18, 9, 4]], [['E', 19, 14], ['T', 4, 8]]),
  C(1, 2, 'drop-b', [[17, 11, 4]], [['H', 5, 14], ['C', 19, 14]]),
  C(1, 3, 'rise-a', [[3, 11, 3], [18, 11, 3]], [['E', 6, 14], ['C', 18, 14]]),
  C(1, 3, 'rise-b', [[16, 11, 4]], [['E', 19, 14], ['T', 18, 10]]),
  // ---- rust: spike beds, turret nests ----------------------
  C(2, 0, 'fill-a', [[4, 9, 4], [16, 9, 4]], [['E', 6, 9], ['H', 11, 14], ['T', 18, 8]]),
  C(2, 0, 'fill-b', [[10, 7, 5]], [['H', 6, 14], ['H', 16, 14], ['E', 12, 7]]),
  C(2, 0, 'fill-c', [[3, 10, 3], [18, 10, 3]], [['E', 12, 14], ['T', 4, 9]]),
  C(2, 1, 'path-a', [[6, 8, 4], [14, 8, 4]], [['E', 8, 8], ['H', 12, 14]]),
  C(2, 1, 'path-b', [[10, 10, 4]], [['E', 5, 14], ['E', 19, 14], ['T', 12, 9]]),
  C(2, 1, 'path-c', [[4, 11, 3], [17, 11, 3]], [['H', 11, 14], ['C', 19, 14]]),
  C(2, 2, 'drop-a', [[3, 10, 4], [17, 10, 4]], [['E', 19, 10], ['H', 5, 14]]),
  C(2, 2, 'drop-b', [[16, 11, 5]], [['E', 5, 14], ['T', 18, 10]]),
  C(2, 3, 'rise-a', [[4, 11, 3], [17, 11, 3]], [['E', 19, 14], ['H', 12, 14]]),
  C(2, 3, 'rise-b', [[5, 11, 4]], [['E', 7, 11], ['C', 18, 14]]),
  // ---- slate: narrow ledges, flicker lasers ----------------
  C(3, 0, 'fill-a', [[5, 9, 3], [16, 9, 3]], [['L', 12, 10], ['E', 18, 14], ['T', 7, 8]]),
  C(3, 0, 'fill-b', [[10, 6, 4]], [['E', 12, 6], ['H', 7, 14], ['H', 15, 14]]),
  C(3, 0, 'fill-c', [[3, 8, 3], [18, 8, 3]], [['E', 6, 14], ['E', 18, 14]]),
  C(3, 1, 'path-a', [[6, 10, 3], [15, 10, 3]], [['L', 12, 10], ['C', 19, 14]]),
  C(3, 1, 'path-b', [[10, 9, 4]], [['E', 12, 9], ['H', 5, 14]]),
  C(3, 1, 'path-c', [[4, 11, 3], [17, 11, 3]], [['E', 12, 14], ['T', 5, 10]]),
  C(3, 2, 'drop-a', [[3, 9, 3], [18, 9, 3]], [['L', 6, 10], ['E', 19, 14]]),
  C(3, 2, 'drop-b', [[17, 11, 4]], [['H', 5, 14], ['E', 19, 11]]),
  C(3, 3, 'rise-a', [[4, 11, 3], [17, 11, 3]], [['L', 18, 10], ['E', 6, 14]]),
  C(3, 3, 'rise-b', [[16, 11, 4]], [['E', 5, 14], ['C', 19, 14]]),
  // ---- ember: lasers + spikes, dense slots -----------------
  C(4, 0, 'fill-a', [[4, 9, 3], [17, 9, 3]], [['L', 12, 10], ['H', 7, 14], ['E', 19, 14]]),
  C(4, 0, 'fill-b', [[10, 7, 4]], [['E', 12, 7], ['H', 6, 14], ['H', 16, 14]]),
  C(4, 0, 'fill-c', [[3, 10, 3], [18, 10, 3]], [['E', 5, 10], ['E', 12, 14], ['T', 19, 9]]),
  C(4, 1, 'path-a', [[6, 9, 3], [15, 9, 3]], [['L', 12, 10], ['E', 19, 14]]),
  C(4, 1, 'path-b', [[10, 10, 4]], [['E', 5, 14], ['H', 16, 14], ['T', 12, 9]]),
  C(4, 1, 'path-c', [[4, 11, 3], [17, 11, 3]], [['E', 12, 14], ['C', 6, 14]]),
  C(4, 2, 'drop-a', [[3, 10, 3], [18, 10, 3]], [['L', 19, 10], ['E', 5, 14]]),
  C(4, 2, 'drop-b', [[16, 11, 4]], [['H', 5, 14], ['E', 12, 14]]),
  C(4, 3, 'rise-a', [[4, 11, 3], [17, 11, 3]], [['L', 6, 10], ['E', 19, 14]]),
  C(4, 3, 'rise-b', [[5, 11, 4]], [['H', 12, 14], ['E', 19, 14], ['C', 7, 14]]),
];

export function seedRng(seed) {
  let a = (typeof seed === 'number' ? seed : hashSeed(String(seed))) >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Solution path: start top row at a seeded column, walk
// left/right, drop at edges or randomly (Spelunky rule).
// Returns cell types grid [row][col] and path cells.
export function layoutGrid(rng, cols = PROC_COLS, rows = PROC_ROWS) {
  const types = Array.from({ length: rows }, () => new Array(cols).fill(0));
  let col = Math.floor(rng() * cols);
  const startCol = col;
  let finishCol = col;
  for (let row = 0; row < rows; row++) {
    let dir = rng() < 0.5 ? -1 : 1;
    for (;;) {
      types[row][col] = Math.max(types[row][col], 1);
      const next = col + dir;
      const mustDrop = next < 0 || next >= cols;
      if (row === rows - 1) { finishCol = col; break; }
      if (mustDrop || rng() < 0.35) {
        types[row][col] = 2;
        types[row + 1][col] = 3;
        break;
      }
      col = next;
    }
    finishCol = col;
  }
  return { types, startCol, finishCol };
}

const prop = (name, type, value) => ({ name, type, value });

export function generateProcMap(seed) {
  const rng = seedRng(seed);
  const cols = PROC_COLS, rows = PROC_ROWS;
  const W = cols * CHUNK_W, H = rows * CHUNK_H + 6;
  const { types, startCol, finishCol } = layoutGrid(rng, cols, rows);
  const walls = new Array(W * H).fill(0);
  const walls2 = new Array(W * H).fill(0);
  const blank = () => new Array(W * H).fill(0);
  const objects = [];
  let nextId = 1;
  let ckpt = 0;
  const set = (x, y, gid = STONE) => {
    if (x >= 0 && y >= 0 && x < W && y < H) walls[y * W + x] = gid;
  };
  const add = (name, tx, ty, props, centre = false, rotation = 0) => {
    const o = {
      height: 32, id: nextId++, name, rotation, type: '',
      visible: true, width: 32,
      x: tx * 32 + (centre ? 16 : 0), y: ty * 32 + (centre ? 16 : 0),
    };
    if (props) o.properties = props;
    objects.push(o);
  };
  let laserIdx = 0;

  // Shell: ceiling, foundation, side walls.
  for (let x = 0; x < W; x++) {
    set(x, 0); set(x, 1);
    for (let y = H - 4; y < H; y++) set(x, y);
  }
  for (let y = 0; y < H; y++) {
    set(0, y); set(1, y); set(W - 2, y); set(W - 1, y);
  }

  // Variants indexed [biome][type]; every cell is non-empty
  // (pinned by test_procgen).
  const byBiomeType = BIOMES.map(() => [[], [], [], []]);
  for (const c of CHUNKS) byBiomeType[c.biome][c.type].push(c);

  for (let row = 0; row < rows; row++) {
    const biome = BIOMES[biomeForRow(row, rows)];
    const danger = procDanger(row, rows);
    for (let col = 0; col < cols; col++) {
      const type = types[row][col];
      const variants = byBiomeType[biomeForRow(row, rows)][type];
      const chunk = variants[Math.floor(rng() * variants.length)];
      const ox = col * CHUNK_W, oy = 2 + row * CHUNK_H;
      // Floor row 15 (down gap for type 2, except bottom row),
      // in the biome palette.
      for (let x = 0; x < CHUNK_W; x++) {
        if (type === 2 && row < rows - 1 && x >= 8 && x <= 15) continue;
        set(ox + x, oy + 15, biome.gid);
      }
      // Ceiling row 0 of chunk = floor of chunk above (already
      // drawn); type 3 needs the gap in it + stairs up.
      if (type === 3) {
        for (let x = 8; x <= 15; x++) {
          if (oy - 1 >= 2) walls[(oy - 1) * W + ox + x] = 0;
        }
        // Stairs: 3-wide treads rising 2, from floor to gap.
        for (const [sx, sy] of [[4, 13], [7, 11], [10, 9], [13, 7], [10, 5], [10, 3], [10, 1]]) {
          for (let x = sx; x < sx + 3; x++) set(ox + x, oy + sy, biome.gid);
        }
      }
      // Side walls between chunks with doorway rows 12-14.
      if (col > 0) {
        for (let y = 0; y < CHUNK_H; y++) {
          if (y >= 12 && y <= 14) continue;
          set(ox, oy + y, biome.gid);
        }
      }
      for (const [px, py, pw] of chunk.platforms) {
        for (let x = px; x < px + pw; x++) set(ox + x, oy + py, biome.gid);
      }
      const spawnEnemy = (sx, sy) => {
        const pool = biome.enemies;
        add(pool[Math.floor(rng() * pool.length)], ox + sx, oy + sy - 1);
      };
      const spawnSpikes = (sx) => add('spawnSpikes', ox + sx, oy + 14,
        [prop('width', 'int', danger.spikeWidth),
         prop('damage', 'int', danger.spikeDamage)], true);
      for (const [kind, sx, sy] of chunk.slots) {
        if (kind === 'E') {
          spawnEnemy(sx, sy);
        } else if (kind === 'T') {
          for (let i = 0; i < 3; i++) {
            add('spawnCoin', ox + sx + i * 2, oy + sy,
              [prop('float', 'bool', true)]);
          }
        } else if (kind === 'H') {
          spawnSpikes(sx);
        } else if (kind === 'L') {
          // Flicker laser firing down to the floor; off-time
          // shrinks with depth but never closes the route.
          add('spawnLaser', ox + sx, oy + sy, [
            prop('length', 'int', 128),
            prop('index', 'int', ++laserIdx),
            prop('doesFlicker', 'bool', true),
            prop('start', 'int', Math.floor(rng() * 1500)),
            prop('onTime', 'int', 2600),
            prop('offTime', 'int', Math.round(1500 - 500 * danger.depth)),
          ], false, 90);
        } else if (kind === 'C' && row > 0) {
          add('spawnCheckpoint', ox + sx, oy + 13,
            [prop('index', 'int', ckpt++)]);
        }
      }
      // Depth scaling: extra pressure rolls per chunk. Spots
      // are floor cells away from doorways, the drop gap and
      // existing floor slots, so extras never seal a route.
      const taken = new Set(chunk.slots
        .filter(([, , sy]) => sy >= 14).map(([, sx]) => sx));
      const freeSpots = [4, 7, 12, 17, 20].filter((x) =>
        ![...taken].some((t) => Math.abs(t - x) < 3)
        && !(type === 2 && x >= 8 && x <= 15));
      const takeSpot = () => freeSpots.length
        ? freeSpots.splice(Math.floor(rng() * freeSpots.length), 1)[0]
        : null;
      const isSpawnCell = row === 0 && col === startCol;
      const isFinishCell = row === rows - 1 && col === finishCol;
      if (!isSpawnCell && !isFinishCell
          && rng() < danger.extraEnemyChance) {
        const x = takeSpot(); if (x !== null) spawnEnemy(x, 14);
      }
      if (!isSpawnCell && !isFinishCell
          && rng() < danger.secondEnemyChance) {
        const x = takeSpot(); if (x !== null) spawnEnemy(x, 14);
      }
      if (!isSpawnCell && !isFinishCell
          && rng() < danger.extraSpikeChance) {
        const x = takeSpot(); if (x !== null) spawnSpikes(x);
      }
      // Biome sign where a new band starts (first column).
      if (col === 0 && row > 0
          && biomeForRow(row, rows) !== biomeForRow(row - 1, rows)) {
        add('spawnText', ox + 3, oy + 4);
        objects[objects.length - 1].text = {
          text: biome.name, wrap: true,
        };
      }
    }
  }

  // Carve clear pockets at spawn/finish so a variant platform
  // can never overlap the player's body on entry.
  const carve = (cx, oy) => {
    for (let y = oy + 8; y <= oy + 14; y++)
      for (let x = cx - 1; x <= cx + 2; x++)
        if (x > 1 && x < W - 2) walls[y * W + x] = 0;
  };
  carve(startCol * CHUNK_W + 4, 2);
  carve(finishCol * CHUNK_W + 18, 2 + (rows - 1) * CHUNK_H);

  // Spawn top path cell, finish bottom path cell.
  add('spawnPlayer', startCol * CHUNK_W + 4, 2 + 11);
  add('spawnCheckpoint', startCol * CHUNK_W + 6, 2 + 13,
    [prop('index', 'int', ckpt++)]);
  add('spawnFinishLine', finishCol * CHUNK_W + 18,
    2 + (rows - 1) * CHUNK_H + 13);
  add('spawnText', startCol * CHUNK_W + 3, 2 + 4);
  objects[objects.length - 1].text = {
    text: `PROC ${String(seed).slice(0, 24)}`, wrap: true,
  };

  const layer = (id, name, data) => ({
    data, height: H, id, name, opacity: 1, type: 'tilelayer',
    visible: true, width: W, x: 0, y: 0,
  });
  return {
    compressionlevel: -1, height: H, infinite: false,
    layers: [
      layer(1, 'layer1', blank()),
      layer(2, 'layer2', blank()),
      {
        draworder: 'topdown', id: 3, name: 'objects', objects,
        opacity: 1, type: 'objectgroup', visible: true, x: 0, y: 0,
      },
      layer(4, 'walls', walls),
      layer(5, 'walls2', walls2),
    ],
    nextlayerid: 6, nextobjectid: nextId, orientation: 'orthogonal',
    properties: [prop('mode', 'string', 'adventure')],
    renderorder: 'right-down', tiledversion: '1.10.2',
    tileheight: 32, tilewidth: 32,
    tilesets: [{
      columns: 30, firstgid: 1, image: 'tilesheet.png',
      imageheight: 960, imagewidth: 960, margin: 0,
      name: 'tilesheet', spacing: 0, tilecount: 900,
      tileheight: 32, tilewidth: 32,
    }],
    type: 'map', version: '1.10', width: W,
  };
}

// Stable hash of tile data + object placement (same seed =>
// same hash on every client).
export function procMapHash(map) {
  let h = 2166136261;
  const mix = (n) => { h ^= n & 0xffff; h = Math.imul(h, 16777619); };
  for (const layer of map.layers) {
    if (layer.data) for (const gid of layer.data) mix(gid + 1);
    if (layer.objects) {
      for (const o of layer.objects) {
        for (const ch of o.name) mix(ch.charCodeAt(0));
        mix(o.x); mix(o.y);
      }
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

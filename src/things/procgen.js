// Procedural maps (Part 19 D3 C5, first batch): Spelunky-style
// stitched chunks. 12 hand-authored chunk templates (4 exit
// types x 3 variants) on a 24x16 grid, seeded solution path,
// slot markers resolved by depth. Pure JS, no Phaser imports:
// the same seed builds the identical map on every client (and
// in node, where tools/test_procgen.mjs verifies 500 seeds:
// BFS reachable + map lint clean + identical hash per seed).
//
// Chunk exit types: 0 side (L/R), 1 left-right, 2 left-right-
// down, 3 left-right-up. (0 and 1 share geometry in batch 1;
// 0 is the filler variant pool.) Doorways are rows 12-14 in
// both side walls; floor is row 15, with a down gap at x8-15
// for type 2 and ceiling gap x8-15 + stairs for type 3. Every chunk
// connects left-right at floor level, so horizontal traversal
// never depends on the path; the path only decides where the
// drops are. Bosses/biomes beyond one palette: later batches.

export const CHUNK_W = 24;
export const CHUNK_H = 16;
export const PROC_COLS = 5;
export const PROC_ROWS = 8;

const STONE = 157;
const LAVA = 329;

// Slot markers: E enemy role, T treasure (coins), H hazard
// (spikes), C checkpoint candidate. Variants differ in platform
// layout + slots; geometry guarantees are in buildChunk.
export const CHUNKS = [
  // type 0: filler side rooms
  { type: 0, id: 'fill-a', platforms: [[4, 10, 5], [15, 8, 5]],
    slots: [['E', 8, 14], ['T', 17, 7]] },
  { type: 0, id: 'fill-b', platforms: [[9, 11, 6]],
    slots: [['H', 11, 14], ['E', 18, 14]] },
  { type: 0, id: 'fill-c', platforms: [[3, 8, 4], [10, 6, 4], [17, 8, 4]],
    slots: [['T', 11, 5], ['E', 5, 14]] },
  // type 1: left-right path rooms
  { type: 1, id: 'path-a', platforms: [[6, 10, 4], [14, 10, 4]],
    slots: [['E', 12, 14]] },
  { type: 1, id: 'path-b', platforms: [[10, 9, 5]],
    slots: [['H', 6, 14], ['T', 12, 8]] },
  { type: 1, id: 'path-c', platforms: [[4, 11, 3], [17, 11, 3]],
    slots: [['E', 19, 14], ['C', 12, 14]] },
  // type 2: left-right-down (drop gap in floor x10-13)
  { type: 2, id: 'drop-a', platforms: [[3, 10, 4], [17, 10, 4]],
    slots: [['E', 5, 14]] },
  { type: 2, id: 'drop-b', platforms: [[16, 11, 5]],
    slots: [['H', 18, 14], ['T', 18, 10]] },
  { type: 2, id: 'drop-c', platforms: [[4, 11, 3]],
    slots: [['E', 19, 14], ['C', 6, 14]] },
  // type 3: left-right-up (ceiling gap x10-13 + stairs)
  { type: 3, id: 'rise-a', platforms: [[4, 11, 3], [7, 9, 3], [14, 9, 3], [17, 11, 3]],
    slots: [['E', 12, 14]] },
  { type: 3, id: 'rise-b', platforms: [[5, 11, 4], [15, 11, 4]],
    slots: [['H', 12, 14], ['T', 6, 10]] },
  { type: 3, id: 'rise-c', platforms: [[3, 11, 3], [18, 11, 3]],
    slots: [['E', 6, 14], ['C', 18, 14]] },
];

// Enemy pool by depth row (harder deeper), reusing the tall
// towers' zone idea at chunk scale.
const DEPTH_ENEMIES = [
  ['spawnDuck', 'spawnBat'],
  ['spawnSwarmer', 'spawnCharger', 'spawnBat'],
  ['spawnSpitter', 'spawnSplitter', 'spawnBomber'],
  ['spawnHarrier', 'spawnAegis', 'spawnSpitter'],
  ['spawnNeedler', 'spawnWisp', 'spawnAegis', 'spawnHarrier'],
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
  const add = (name, tx, ty, props, centre = false) => {
    const o = {
      height: 32, id: nextId++, name, rotation: 0, type: '',
      visible: true, width: 32,
      x: tx * 32 + (centre ? 16 : 0), y: ty * 32 + (centre ? 16 : 0),
    };
    if (props) o.properties = props;
    objects.push(o);
  };

  // Shell: ceiling, foundation, side walls.
  for (let x = 0; x < W; x++) {
    set(x, 0); set(x, 1);
    for (let y = H - 4; y < H; y++) set(x, y);
  }
  for (let y = 0; y < H; y++) {
    set(0, y); set(1, y); set(W - 2, y); set(W - 1, y);
  }

  const byType = [[], [], [], []];
  for (const c of CHUNKS) byType[c.type].push(c);

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const type = types[row][col];
      const variants = byType[type];
      const chunk = variants[Math.floor(rng() * variants.length)];
      const ox = col * CHUNK_W, oy = 2 + row * CHUNK_H;
      // Floor row 15 (down gap for type 2, except bottom row).
      for (let x = 0; x < CHUNK_W; x++) {
        if (type === 2 && row < rows - 1 && x >= 8 && x <= 15) continue;
        set(ox + x, oy + 15);
      }
      // Ceiling row 0 of chunk = floor of chunk above (already
      // drawn); type 3 needs the gap in it + stairs up.
      if (type === 3) {
        for (let x = 8; x <= 15; x++) {
          if (oy - 1 >= 2) walls[(oy - 1) * W + ox + x] = 0;
        }
        // Stairs: 3-wide treads rising 2, from floor to gap.
        for (const [sx, sy] of [[4, 13], [7, 11], [10, 9], [13, 7], [10, 5], [10, 3], [10, 1]]) {
          for (let x = sx; x < sx + 3; x++) set(ox + x, oy + sy);
        }
      }
      // Side walls between chunks with doorway rows 12-14.
      if (col > 0) {
        for (let y = 0; y < CHUNK_H; y++) {
          if (y >= 12 && y <= 14) continue;
          set(ox, oy + y);
        }
      }
      for (const [px, py, pw] of chunk.platforms) {
        for (let x = px; x < px + pw; x++) set(ox + x, oy + py);
      }
      const depth = Math.min(4, Math.floor(5 * row / rows));
      for (const [kind, sx, sy] of chunk.slots) {
        if (kind === 'E') {
          const pool = DEPTH_ENEMIES[depth];
          add(pool[Math.floor(rng() * pool.length)], ox + sx, oy + sy - 1);
        } else if (kind === 'T') {
          for (let i = 0; i < 3; i++) {
            add('spawnCoin', ox + sx + i * 2, oy + sy,
              [prop('float', 'bool', true)]);
          }
        } else if (kind === 'H') {
          add('spawnSpikes', ox + sx, oy + 14,
            [prop('width', 'int', 3), prop('damage', 'int', 3)], true);
        } else if (kind === 'C' && row > 0) {
          add('spawnCheckpoint', ox + sx, oy + 13,
            [prop('index', 'int', ckpt++)]);
        }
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

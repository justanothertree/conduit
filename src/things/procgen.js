// Procedural maps (Part 19 D3 C5; item 5 bigger procgen;
// Part 4 flow overhaul): stitched chunks on a forward-flowing
// serpentine route. 50 chunk templates grouped into 5 biomes
// (stone/brick/rust/slate/ember, the tall towers' zones): each
// biome has 10 chunks (3 filler, 3 path, 2 drop, 2 entry) on a
// 24x16 grid, slot markers resolved by biome. The route
// traverses each of the 5 rows in one direction, drops at the
// far edge, and runs back the other way — no dead-end filler
// wings, no mid-row turnarounds, no doorway cutoffs between
// chunks (a row is one continuous hall), and hazards sit on
// the floor route with platforms trimmed away above them so
// they cannot be bypassed overhead. Rows descend through the
// biomes (biomeForRow) and danger scales with depth: deeper
// rows roll extra enemies, wider/harder spikes and (slate/
// ember) flicker lasers. Pure JS, no Phaser imports: the same
// seed builds the identical map on every client (and in node,
// where tools/test_procgen.mjs verifies 500 seeds: BFS
// reachable + map lint clean + identical hash per seed +
// forward-flow/hazard-on-route audit + density scaling).
//
// Chunk types: 0/1 middle rooms, 2 exit room (drop shaft at
// the exit edge, travel u16-21), 3 entry room (landing under
// the shaft, checkpoint just past it). Floor is chunk row 15;
// templates are mirrored on right-to-left rows so authored
// rhythm reads in the direction of travel. No portals, no
// fans: nothing skips danger, and the only slab gaps are the
// bend drop shafts.
//
// Pillar 4 pacing graph: route order is banded into a flow arc
// (warm-up -> mixed-enemy combat -> hazard/platforming gauntlet
// -> climax encounter -> finish; procPacingStage). Stage rules
// shape density/hazard guarantees per room, most middle rooms
// carry a dual line (safer floor route + faster optional upper
// platform line, coin-rewarded, trimmed over hazards so a missed
// upper jump drops onto the hazard it tried to skip), and the
// last climax room holds a signature elite. Daily seeds also
// roll seeded themes/mutators (dailyThemeForDateKey): roster
// theme, hazard surge, a boss mini-encounter at the finish
// gate, and a featured weapon/relic challenge that is
// recognition only — never a physics/movement change, and
// relics stay inert on Daily (relics.js gate unchanged).
import { WEAPON_DEFS } from '../weapons/weaponDefs.js';

export const CHUNK_W = 24;
export const CHUNK_H = 16;
export const PROC_COLS = 4;
export const PROC_ROWS = 5;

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
      'spawnTurret', 'spawnTick'] },
  { id: 'ember', name: 'EMBER CROWN', gid: 186,
    enemies: ['spawnNeedler', 'spawnWisp', 'spawnAegis',
      'spawnHarrier', 'spawnSunman', 'spawnGloam'] },
];

// Which biome a chunk row belongs to: rows band evenly across
// the 5 biomes (5 rows => one biome per row, stone at the top
// to ember at the bottom, at the default size).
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
    extraEnemyChance: 0.45 * t,
    secondEnemyChance: Math.max(0, t - 0.5) * 0.6,
    extraSpikeChance: Math.max(0, t - 0.3) * 0.7,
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

// --- Pacing graph (Pillar 4) ---------------------------------
// Flow arc over route order (fractions of the route, so the arc
// holds if the grid ever resizes; at 20 rooms: warm-up 0-2,
// mixed 3-8, gauntlet 9-13, climax 14-18, finish 19). Stage
// rules in generateProcMap: warm-up suppresses density extras,
// mixed/climax guarantee 2+ enemies with in-room type variety,
// gauntlet/climax guarantee a hazard on the flow line, and the
// final climax room carries a signature elite encounter.
export const PACING_STAGES = [
  { id: 'warmup', name: 'Warm-up', until: 0.15 },
  { id: 'mixed', name: 'Mixed combat', until: 0.45 },
  { id: 'gauntlet', name: 'Hazard gauntlet', until: 0.70 },
  { id: 'climax', name: 'Climax', until: 0.95 },
  { id: 'finish', name: 'Finish', until: 1.01 },
];

export function procPacingStage(order, total = PROC_COLS * PROC_ROWS) {
  const t = total <= 1 ? 1 : order / total;
  return PACING_STAGES.find((s) => t < s.until)
    ?? PACING_STAGES[PACING_STAGES.length - 1];
}

// Signature elites for the climax encounter (all proc maps) and
// the Daily boss mini-encounter at the finish gate. Existing
// spawnable enemies only — no new boss class, no arena walls
// that could seal a race route, HP/numbers provisional as-is.
export const ELITE_ENEMIES = [
  { spawn: 'spawnCinder', name: 'Cinder' },
  { spawn: 'spawnTick', name: 'Tick' },
  { spawn: 'spawnGloam', name: 'Gloam' },
  { spawn: 'spawnBellcrab', name: 'Bellcrab' },
  { spawn: 'spawnStrider', name: 'Strider' },
  { spawn: 'spawnSpool', name: 'Spool' },
  { spawn: 'spawnPercher', name: 'Percher' },
  { spawn: 'spawnSerpent', name: 'Serpent' },
];

// --- Daily themes / mutators (Pillar 4) ----------------------
// Deterministic from the UTC date alone (own RNG namespace, so
// deriving the theme never perturbs the map RNG stream; the
// mutators then shape generation). Announced on the Daily card
// + in-run HUD. Featured weapon/relic is bonus/recognition
// only: equipping either earns a featured mark on the finish
// panel, nothing about movement/physics/damage changes, and
// relics remain inert on Daily unless/until a future opt-in
// challenge says otherwise (this one does not).
export const DAILY_ROSTER_THEMES = [
  { id: 'classic', name: 'Classic Descent', enemies: [],
    desc: 'Biome rosters as usual, stone to ember.' },
  { id: 'swarm', name: 'Swarm Day',
    enemies: ['spawnSwarmer', 'spawnBat', 'spawnTick', 'spawnDuck'],
    desc: 'Most rooms roll swarmers, bats, ticks and ducks.' },
  { id: 'marksmen', name: 'Marksmen Day',
    enemies: ['spawnTurret', 'spawnSpitter', 'spawnNeedler',
      'spawnPercher'],
    desc: 'Most rooms roll turrets, spitters, needlers, perchers.' },
  { id: 'brutes', name: 'Brutes Day',
    enemies: ['spawnCharger', 'spawnAegis', 'spawnBellcrab',
      'spawnStrider'],
    desc: 'Most rooms roll chargers, aegis, bellcrabs, striders.' },
  { id: 'tricksters', name: 'Tricksters Day',
    enemies: ['spawnSplitter', 'spawnBomber', 'spawnWisp',
      'spawnGloam', 'spawnSpool'],
    desc: 'Most rooms roll splitters, bombers, wisps, gloam, spools.' },
];

export const DAILY_HAZARD_SURGES = [
  { level: 0, name: 'Calm Hazards',
    desc: 'Standard spike/laser density for the depth.' },
  { level: 1, name: 'Hazard Surge I',
    desc: 'Every mixed/climax room carries a flow-line hazard; '
      + 'extra spike beds roll more often.' },
  { level: 2, name: 'Hazard Surge II',
    desc: 'Surge I, plus extra spike beds roll much more often '
      + 'past the warm-up.' },
];

// Keys/labels mirror relics.js RELICS (pinned by test_daily
// against relicKeys.js + the relics.js source; procgen cannot
// import relics.js without dragging GameManager into node).
export const DAILY_FEATURED_RELICS = [
  { key: 'flowfeather', label: 'Flowline Feather' },
  { key: 'wardenplate', label: 'Warden Plate' },
  { key: 'sentinelgear', label: 'Sentinel Gear' },
  { key: 'sniperlens', label: 'Sniper Lens' },
  { key: 'reshufflerdie', label: 'Reshuffler Die' },
  { key: 'counterweightcore', label: 'Counterweight Core' },
  { key: 'floodwardenseal', label: 'Floodwarden Seal' },
  { key: 'bellwrightchime', label: 'Bellwright Chime' },
  { key: 'orreryring', label: 'Orrery Ring' },
  { key: 'loomshuttle', label: 'Loom Shuttle' },
];

export function dailyThemeForDateKey(key) {
  if (!parseDailyDateKey(key)) return null;
  const rng = seedRng(`daily-theme-${key}`);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const roster = pick(DAILY_ROSTER_THEMES);
  // Surge weighted toward I: calm and II are the rarer days.
  const hazardSurge = pick([DAILY_HAZARD_SURGES[0],
    DAILY_HAZARD_SURGES[1], DAILY_HAZARD_SURGES[1],
    DAILY_HAZARD_SURGES[2]]);
  const miniBoss = pick(ELITE_ENEMIES);
  const featuredWeapon = pick(WEAPON_DEFS);
  const featuredRelic = pick(DAILY_FEATURED_RELICS);
  const lines = [
    `Roster: ${roster.name} — ${roster.desc}`,
    `${hazardSurge.name} — ${hazardSurge.desc}`,
    `Mini-encounter: a ${miniBoss.name} guards the finish gate.`,
    `Featured: ${featuredWeapon.label} + ${featuredRelic.label} `
      + '— finish with either equipped for a featured mark '
      + '(recognition only; relics stay inert on Daily).',
  ];
  return {
    date: key, roster, hazardSurge, miniBoss,
    featuredWeapon: { key: featuredWeapon.key,
      label: featuredWeapon.label },
    featuredRelic, lines,
    hudLine: `${roster.name} · ${hazardSurge.name} `
      + `· Mini: ${miniBoss.name} · Featured: ${featuredWeapon.label}`,
  };
}

export function dailyThemeForSeed(seed) {
  const date = dailyDateFromSeed(seed);
  return date ? dailyThemeForDateKey(date) : null;
}

// Featured-challenge recognition at the finish: pure check of
// what was equipped, no stat/physics effect anywhere.
export function featuredRecognition(theme, weapons, equippedRelics) {
  if (!theme) return null;
  const weapon = !!weapons
    && (weapons.left === theme.featuredWeapon.key
      || weapons.right === theme.featuredWeapon.key);
  const relic = Array.isArray(equippedRelics)
    && equippedRelics.includes(theme.featuredRelic.key);
  if (!weapon && !relic) return { weapon, relic, line: null };
  const parts = [
    weapon ? theme.featuredWeapon.label : null,
    relic ? theme.featuredRelic.label : null,
  ].filter(Boolean).join(' + ');
  return { weapon, relic,
    line: `Featured mark earned: ${parts} (recognition only).` };
}

// Slot markers: E enemy role, T treasure (coins), H hazard
// (spikes), C checkpoint candidate, L flicker laser (slate/
// ember only). Variants differ in platform layout + slots;
// geometry guarantees are in generateProcMap. Platforms keep
// clear of the route corridor rows (12-14).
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

// Solution route: a full-width serpentine. The seeded start
// direction picks the spawn edge; each row is traversed in one
// direction only, the drop shaft sits at the far edge, and the
// next row runs back the other way. Direction reversals happen
// only at the bend (row edge, after a drop into new territory),
// never mid-row and never back over ground already covered —
// the old random-walk layout could reverse over the columns
// just traversed, drop mid-chunk onto rise stairs, and left
// whole filler wings as illegible dead ends because every chunk
// connected left-right. Here every chunk IS the route: no
// filler, no dead-end turnarounds, momentum carries around
// each bend. Returns cell types grid [row][col], per-row
// direction, and the route in traversal order.
export function layoutGrid(rng, cols = PROC_COLS, rows = PROC_ROWS) {
  const types = Array.from({ length: rows }, () => new Array(cols).fill(1));
  const startDir = rng() < 0.5 ? -1 : 1;
  const dirs = [];
  const route = [];
  for (let row = 0; row < rows; row++) {
    const dir = row % 2 === 0 ? startDir : -startDir;
    dirs.push(dir);
    const entryCol = dir > 0 ? 0 : cols - 1;
    const exitCol = dir > 0 ? cols - 1 : 0;
    for (let step = 0; step < cols; step++) {
      const col = entryCol + dir * step;
      // Entry rooms (type 3) receive the drop from above; exit
      // rooms (type 2) hold the drop shaft; the spawn and
      // finish rooms are plain path rooms.
      let type = 1;
      if (step === 0 && row > 0) type = 3;
      if (step === cols - 1 && row < rows - 1) type = 2;
      types[row][col] = type;
      route.push({ row, col, dir, type, order: route.length });
    }
  }
  return {
    types, dirs, route, startDir,
    startCol: route[0].col,
    finishCol: route[route.length - 1].col,
  };
}

// Layout for a seed without building the map (layoutGrid is the
// first consumer of the seeded RNG in generateProcMap, so this
// reproduces the exact route a generated map was built on).
export function procLayout(seed) {
  return layoutGrid(seedRng(seed));
}

const prop = (name, type, value) => ({ name, type, value });

// Travel coordinate u (0 = entry side of a chunk, 23 = exit
// side) to chunk-local x for a row direction. Chunk templates
// are authored left-to-right; rows running right-to-left mirror
// them so authored rhythm (approach, hazard, reward) always
// reads in the direction of travel.
const ux = (u, dir) => (dir > 0 ? u : CHUNK_W - 1 - u);
// Drop-shaft / landing span in travel coordinates: the shaft is
// at the exit edge of the exit room (u16-21); the landing below
// it is at the entry edge of the next row's entry room (u2-7 in
// that row's travel coordinates — the same global columns).
const DROP_U = [16, 21];
const LAND_U = [2, 7];
const spanX = ([a, b], dir) => dir > 0 ? [a, b] : [CHUNK_W - 1 - b, CHUNK_W - 1 - a];
const inSpan = (x, [a, b]) => x >= a && x <= b;

// Cut platform segments overlapping any blocked span (hazard
// columns, landing fall column). A platform highway over a
// spike bed or laser beam made the hazard bypassable scenery;
// trimming keeps perch ends for treasure/combat but the route
// itself must jump the spikes / time the beam. Segments left
// narrower than 2 tiles are dropped (a 1-tile nub is a cutoff,
// not a perch).
function trimPlatforms(platforms, blockedSpans) {
  const out = [];
  for (const [px, py, pw] of platforms) {
    let segments = [[px, px + pw - 1]];
    for (const [a, b] of blockedSpans) {
      const next = [];
      for (const [s, e] of segments) {
        if (b < s || a > e) { next.push([s, e]); continue; }
        if (a > s) next.push([s, a - 1]);
        if (b < e) next.push([b + 1, e]);
      }
      segments = next;
    }
    for (const [s, e] of segments) {
      if (e - s + 1 >= 2) out.push([s, py, e - s + 1]);
    }
  }
  return out;
}

export function generateProcMap(seed) {
  const rng = seedRng(seed);
  const cols = PROC_COLS, rows = PROC_ROWS;
  const W = cols * CHUNK_W, H = rows * CHUNK_H + 6;
  const { types, dirs, route, startCol, finishCol } =
    layoutGrid(rng, cols, rows);
  // Daily mutators derive from their own RNG namespace; the
  // climax elite rolls here (after layout, so procLayout still
  // reproduces the route from the seed alone).
  const theme = dailyThemeForSeed(seed);
  const climaxElite = ELITE_ENEMIES[
    Math.floor(rng() * ELITE_ENEMIES.length)];
  const stageEnemyTypes = new Map(); // stage id -> Set(spawn)
  const walls = new Array(W * H).fill(0);
  const walls2 = new Array(W * H).fill(0);
  const blank = () => new Array(W * H).fill(0);
  const objects = [];
  let nextId = 1;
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
    return o;
  };
  let laserIdx = 0;

  // Shell: ceiling, foundation, side walls. No walls between
  // chunks in a row — a row is one continuous hall, so there is
  // no doorway cutoff every 24 tiles; the floor slabs between
  // rows are the only dividers, pierced only by the drop shaft
  // at each bend (nothing skips a row: the shaft is one-way
  // down into the next row's entry, and there is no other gap).
  for (let x = 0; x < W; x++) {
    set(x, 0); set(x, 1);
    for (let y = H - 4; y < H; y++) set(x, y);
  }
  for (let y = 0; y < H; y++) {
    set(0, y); set(1, y); set(W - 2, y); set(W - 1, y);
  }

  // Variants indexed [biome][type]; every cell is non-empty
  // (pinned by test_procgen). Middle rooms draw from the old
  // filler + path pools (types 0/1 — both are floor-route rooms
  // with platforms and slots); entry rooms type 3, exit type 2.
  const byBiomeType = BIOMES.map(() => [[], [], [], []]);
  for (const c of CHUNKS) byBiomeType[c.biome][c.type].push(c);

  for (const cell of route) {
    const { row, col, dir, type } = cell;
    const biomeIdx = biomeForRow(row, rows);
    const biome = BIOMES[biomeIdx];
    const danger = procDanger(row, rows);
    const pool = type === 1
      ? [...byBiomeType[biomeIdx][0], ...byBiomeType[biomeIdx][1]]
      : byBiomeType[biomeIdx][type];
    const chunk = pool[Math.floor(rng() * pool.length)];
    const ox = col * CHUNK_W, oy = 2 + row * CHUNK_H;
    const isSpawnCell = cell.order === 0;
    const isFinishCell = cell.order === route.length - 1;
    const isEntryCell = type === 3;
    const isExitCell = type === 2;
    const stage = procPacingStage(cell.order, route.length);

    // Mirror the template into travel direction.
    let platforms = chunk.platforms.map(([px, py, pw]) =>
      dir > 0 ? [px, py, pw] : [CHUNK_W - px - pw, py, pw]);
    let slots = chunk.slots.map(([kind, sx, sy]) =>
      [kind, ux(sx, dir), sy]);

    // Protected pocket: spawn / finish / landing columns stay
    // free of threats so entry is never unavoidable damage.
    // (Landing pocket is in this row's travel coordinates; the
    // shaft above lands at u2-7 of the entry room.)
    const pocket = isSpawnCell ? spanX([1, 7], dir)
      : isFinishCell ? spanX([16, 22], dir)
      : isEntryCell ? spanX(LAND_U, dir)
      : null;
    if (pocket) {
      slots = slots.filter(([kind, sx]) =>
        !(kind === 'E' || kind === 'H' || kind === 'L')
        || !inSpan(sx, pocket));
    }
    // Nothing stands over the drop shaft: a floor enemy/spike/
    // checkpoint slot in the gap would fall into the landing
    // below (unavoidable damage / respawn over the shaft).
    const dropSpan = isExitCell ? spanX(DROP_U, dir) : null;
    if (dropSpan) {
      slots = slots.filter(([kind, sx]) =>
        kind === 'T' || !inSpan(sx, dropSpan));
    }

    // Route pressure guarantee: every room fights back. A room
    // with no enemy gains a floor enemy mid-room; a room with
    // no hazard gains one unless it already has a floor threat
    // and the depth roll spares it (hazard coverage still rises
    // with depth). Added threats sit mid-room on the floor
    // route — not off to a side the player can stroll past.
    const floorSlotXs = () => slots
      .filter(([, , sy]) => sy >= 14).map(([, sx]) => sx);
    const centreSpot = () => {
      for (const minDist of [4, 3, 2]) {
        for (const u of [12, 9, 15, 7, 17, 5, 19]) {
          const x = ux(u, dir);
          if (pocket && inSpan(x, pocket)) continue;
          if (dropSpan && inSpan(x, dropSpan)) continue;
          if (floorSlotXs().some((t) => Math.abs(t - x) < minDist)) {
            continue;
          }
          return x;
        }
      }
      return null;
    };
    // For stage guarantees (gauntlet/climax hazard, mixed/climax
    // second enemy) a crowded room must not silently drop the
    // guarantee: fall back to the candidate farthest from the
    // existing floor slots, pocket/drop span still respected.
    const guaranteedSpot = () => centreSpot() ?? [12, 9, 15, 7, 17, 5, 19]
      .map((u) => ux(u, dir))
      .filter((x) => !(pocket && inSpan(x, pocket))
        && !(dropSpan && inSpan(x, dropSpan)))
      .sort((a, b) => Math.min(...floorSlotXs().map((t) => Math.abs(t - b)), 99)
        - Math.min(...floorSlotXs().map((t) => Math.abs(t - a)), 99))[0]
      ?? null;
    if (!slots.some(([kind]) => kind === 'E')) {
      const x = centreSpot();
      if (x !== null) slots.push(['E', x, 14]);
    }
    // Pacing arc: mixed/climax rooms fight with 2+ enemies
    // (variety enforced at spawn pick below); gauntlet/climax
    // rooms always carry a hazard on the flow line, and a Daily
    // hazard surge extends that guarantee to mixed rooms too.
    if ((stage.id === 'mixed' || stage.id === 'climax')
        && slots.filter(([k]) => k === 'E').length < 2) {
      const x = guaranteedSpot();
      if (x !== null) slots.push(['E', x, 14]);
    }
    const hasHazard = slots.some(([k]) => k === 'H' || k === 'L');
    const hasFloorThreat = slots.some(([k, , sy]) =>
      sy >= 14 && (k === 'E' || k === 'H'));
    const hazardGuaranteed = stage.id === 'gauntlet'
      || stage.id === 'climax'
      || (theme && theme.hazardSurge.level >= 1
        && stage.id === 'mixed');
    if (!hasHazard
        && (hazardGuaranteed || !hasFloorThreat
          || rng() < 0.25 + 0.45 * danger.depth)) {
      const x = hazardGuaranteed ? guaranteedSpot() : centreSpot();
      if (x !== null) {
        const laser = biomeIdx >= 3 && rng() < 0.4;
        slots.push(laser ? ['L', x, 10] : ['H', x, 14]);
      }
    }

    // Depth scaling extras, on free floor spots away from the
    // pocket, the drop shaft and existing floor slots.
    const taken = new Set(floorSlotXs());
    const freeSpots = [5, 8, 12, 16, 19].map((u) => ux(u, dir))
      .filter((x) => ![...taken].some((t) => Math.abs(t - x) < 3)
        && !(pocket && inSpan(x, pocket))
        && !(dropSpan && inSpan(x, dropSpan)));
    const takeSpot = () => freeSpots.length
      ? freeSpots.splice(Math.floor(rng() * freeSpots.length), 1)[0]
      : null;
    // Density extras follow the arc: warm-up stays calm (no
    // extras), climax rolls extra enemies, gauntlet + Daily
    // surge roll extra spike beds. Provisional numbers.
    const surge = theme ? theme.hazardSurge.level : 0;
    const extraEnemyChance = stage.id === 'warmup' ? 0
      : danger.extraEnemyChance
        + (stage.id === 'climax' ? 0.2 : 0);
    const extraSpikeChance = stage.id === 'warmup' ? 0
      : danger.extraSpikeChance
        + (stage.id === 'gauntlet' ? 0.25 : 0)
        + 0.15 * surge;
    if (!isSpawnCell && !isFinishCell
        && rng() < extraEnemyChance) {
      const x = takeSpot(); if (x !== null) slots.push(['E', x, 14]);
    }
    if (!isSpawnCell && !isFinishCell && stage.id !== 'warmup'
        && rng() < danger.secondEnemyChance) {
      const x = takeSpot(); if (x !== null) slots.push(['E', x, 14]);
    }
    if (!isSpawnCell && !isFinishCell
        && rng() < extraSpikeChance) {
      const x = takeSpot(); if (x !== null) slots.push(['H', x, 14]);
    }

    // Elite encounters: signature elite in the last climax room
    // (every proc map) and, on Daily, the announced mini-boss
    // at the finish gate (before the protected finish pocket,
    // so the fight is on the route but never unavoidable damage
    // on the finish tile itself).
    const eliteSpot = (candidates) => {
      for (const u of candidates) {
        const x = ux(u, dir);
        if (pocket && inSpan(x, pocket)) continue;
        if (dropSpan && inSpan(x, dropSpan)) continue;
        if (slots.some(([k, sx, sy]) => sy >= 14
            && (k === 'H') && Math.abs(sx - x) < 3)) continue;
        return x;
      }
      return ux(candidates[0], dir);
    };
    if (cell.order === route.length - 2) {
      slots.push(['X', eliteSpot([12, 9, 15, 7]), 14,
        climaxElite.spawn]);
    }
    if (theme && isFinishCell) {
      slots.push(['X', eliteSpot([11, 9, 13, 7]), 14,
        theme.miniBoss.spawn]);
    }

    // Dual line: most middle rooms get an optional upper
    // platform line (entry step py11 = 4-tile rise, inside the
    // 144.5px ground jump; then py10 segments) — faster than
    // the floor route, coin-rewarded, and trimmed over hazards
    // below so it never becomes a safe bypass: the gap over a
    // spike bed/laser is the risk. Entry/exit rooms are
    // excluded (landing/drop shafts own those columns).
    const dualEligible = type === 1 && !isSpawnCell && !isFinishCell;
    if (dualEligible && rng() < 0.9) {
      for (const [u, py, pw] of [[1, 11, 5], [7, 10, 6],
          [14, 10, 6], [20, 11, 3]]) {
        platforms.push(dir > 0 ? [u, py, pw]
          : [CHUNK_W - u - pw, py, pw]);
      }
      slots.push(['T', ux(10, dir), 9]);
    }

    // No platform bypass over hazards, no platform in the
    // landing fall column.
    const blocked = [];
    for (const [kind, sx] of slots) {
      if (kind === 'H') blocked.push([sx - 2, sx + 2]);
      if (kind === 'L') blocked.push([sx - 1, sx + 1]);
    }
    if (isEntryCell) blocked.push(spanX(LAND_U, dir));
    if (dropSpan) blocked.push(dropSpan);
    platforms = trimPlatforms(platforms, blocked);
    // An enemy whose perch was trimmed away drops to the floor
    // route instead of floating (turrets included: a floor
    // turret still covers the hall, LOS rules apply as usual).
    const supported = (sx, sy) => platforms.some(([px, py, pw]) =>
      py === sy + 1 && sx >= px && sx < px + pw);
    slots = slots.map(([kind, sx, sy, ...rest]) =>
      kind === 'E' && sy < 14 && !supported(sx, sy)
        ? [kind, sx, 14, ...rest] : [kind, sx, sy, ...rest]);

    // Floor slab (drop-shaft gap in exit rooms), platforms.
    for (let x = 0; x < CHUNK_W; x++) {
      if (dropSpan && inSpan(x, dropSpan)) continue;
      set(ox + x, oy + 15, biome.gid);
    }
    for (const [px, py, pw] of platforms) {
      for (let x = px; x < px + pw; x++) set(ox + x, oy + py, biome.gid);
    }

    const usedInCell = new Set();
    const spawnEnemy = (sx, sy) => {
      // Daily roster theme claims most spawns; the rest stay
      // biome-native so depth identity survives the theme.
      let pool2 = biome.enemies;
      if (theme && theme.roster.enemies.length && rng() < 0.65) {
        pool2 = theme.roster.enemies;
      }
      // Variety: prefer a type unused in this room, then unused
      // in this pacing stage (mixed rooms read as mixed).
      const stageUsed = stageEnemyTypes.get(stage.id)
        ?? new Set();
      stageEnemyTypes.set(stage.id, stageUsed);
      let candidates = pool2.filter((n) => !usedInCell.has(n));
      const fresh = candidates.filter((n) => !stageUsed.has(n));
      if (fresh.length) candidates = fresh;
      if (!candidates.length) candidates = pool2;
      const name = candidates[
        Math.floor(rng() * candidates.length)];
      usedInCell.add(name);
      stageUsed.add(name);
      add(name, ox + sx, oy + sy - 1);
    };
    const spawnSpikes = (sx) => add('spawnSpikes', ox + sx, oy + 14,
      [prop('width', 'int', danger.spikeWidth),
       prop('damage', 'int', danger.spikeDamage)], true);
    for (const [kind, sx, sy, eliteSpawn] of slots) {
      if (kind === 'E') {
        spawnEnemy(sx, sy);
      } else if (kind === 'X') {
        add(eliteSpawn, ox + sx, oy + sy - 1);
      } else if (kind === 'T') {
        for (let i = 0; i < 3; i++) {
          add('spawnCoin', ox + sx + dir * i * 2, oy + sy,
            [prop('float', 'bool', true)]);
        }
      } else if (kind === 'H') {
        spawnSpikes(sx);
      } else if (kind === 'L') {
        // Flicker laser firing down to the floor across the
        // route; off-time shrinks with depth but the beam
        // always opens — timing it is the test, not tanking it.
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
          [prop('index', 'int', 0)]); // renumbered by route below
      }
    }

    // Checkpoint just past each landing, in the path of travel,
    // so a death replays at most the current row (the daily
    // clock keeps running either way). Skipped when the room
    // already carries a checkpoint slot near the landing.
    if (isEntryCell) {
      const cx = ux(10, dir);
      const near = objects.some((o) => o.name === 'spawnCheckpoint'
        && Math.abs(o.x / 32 - (ox + cx)) <= 5
        && Math.abs(o.y / 32 - (oy + 13)) <= 2);
      if (!near) {
        add('spawnCheckpoint', ox + cx, oy + 13,
          [prop('index', 'int', 0)]);
      }
    }

    // Biome sign where a new band starts, at the entry room so
    // it is read on arrival, facing the direction of travel.
    if ((isEntryCell || isSpawnCell) && row > 0
        && biomeForRow(row, rows) !== biomeForRow(row - 1, rows)) {
      const sign = add('spawnText', ox + ux(4, dir), oy + 4);
      sign.text = { text: biome.name, wrap: true };
    }
  }

  const startDir = dirs[0];
  const finishDir = dirs[rows - 1];
  const spawnTx = startCol * CHUNK_W + ux(4, startDir);
  const finishTx = finishCol * CHUNK_W + ux(19, finishDir);

  // Carve clear pockets at spawn/finish so a variant platform
  // can never overlap the player's body on entry.
  const carve = (cx, oy) => {
    for (let y = oy + 8; y <= oy + 14; y++)
      for (let x = cx - 1; x <= cx + 2; x++)
        if (x > 1 && x < W - 2) walls[y * W + x] = 0;
  };
  carve(spawnTx, 2);
  carve(finishTx, 2 + (rows - 1) * CHUNK_H);

  add('spawnPlayer', spawnTx, 2 + 11);
  add('spawnCheckpoint', startCol * CHUNK_W + ux(6, startDir), 2 + 13,
    [prop('index', 'int', 0)]);
  add('spawnFinishLine', finishTx, 2 + (rows - 1) * CHUNK_H + 13);
  const sign = add('spawnText', startCol * CHUNK_W + ux(3, startDir), 2 + 4);
  sign.text = { text: `PROC ${String(seed).slice(0, 24)}`, wrap: true };

  // Checkpoint indices must increase along the route (the
  // checkpoint class is monotonic: a later index can never be
  // downgraded by backtracking). Generation already walks the
  // route, but the spawn checkpoint is added last — renumber
  // all of them by route progress to be exact.
  const orderOf = new Map(route.map((c) => [`${c.row},${c.col}`, c]));
  const progressOf = (o) => {
    const tx = Math.floor(o.x / 32), ty = Math.floor(o.y / 32);
    const col = Math.min(cols - 1, Math.floor(tx / CHUNK_W));
    const row = Math.min(rows - 1,
      Math.max(0, Math.floor((ty - 2) / CHUNK_H)));
    const cell = orderOf.get(`${row},${col}`);
    const localX = tx - col * CHUNK_W;
    const u = cell.dir > 0 ? localX : CHUNK_W - 1 - localX;
    return cell.order + u / CHUNK_W;
  };
  objects.filter((o) => o.name === 'spawnCheckpoint')
    .sort((a, b) => progressOf(a) - progressOf(b))
    .forEach((o, i) => {
      o.properties = [prop('index', 'int', i)];
    });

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

// Forward-flow / hazard-on-route audit of a generated map,
// computed from the map + its seed's route (not from generator
// internals), so tests pin the shipped geometry: route steps
// are adjacent and never revisit a cell, direction reversals
// happen only at row edges, drop shafts align with landings,
// every room carries a threat, hazards sit on the floor route
// with no platform bypass over them, the 3-high route corridor
// is unblocked, and checkpoint indices increase along the
// route. Combat feel / wall LOS in these rooms is the global
// Part 2 system (BaseEnemy + weapons via combatFeel.js);
// ProceduralLevel is a BaseGame scene, so daily rooms get it by
// construction — the audit pins that enemies present are the
// biome pools those systems drive.
export function auditProcMap(map, seed) {
  const { route, dirs } = procLayout(seed);
  const cols = PROC_COLS, rows = PROC_ROWS;
  const W = map.width;
  const walls = map.layers.find((l) => l.name === 'walls').data;
  const objects = map.layers.find((l) => l.objects).objects;
  const solid = (x, y) => walls[y * W + x] !== 0;
  const cellOf = (o) => {
    const tx = Math.floor(o.x / 32), ty = Math.floor(o.y / 32);
    return {
      tx, ty,
      col: Math.min(cols - 1, Math.floor(tx / CHUNK_W)),
      row: Math.min(rows - 1, Math.max(0,
        Math.floor((ty - 2) / CHUNK_H))),
    };
  };

  let backtrackSegments = 0;
  let edgeReversals = 0;
  const seen = new Set();
  let revisits = 0;
  for (let i = 0; i < route.length; i++) {
    const c = route[i];
    const key = `${c.row},${c.col}`;
    if (seen.has(key)) revisits++;
    seen.add(key);
    if (i === 0) continue;
    const prev = route[i - 1];
    if (c.row === prev.row) {
      // Same row: must step one column in the row direction.
      if (c.col - prev.col !== c.dir) backtrackSegments++;
    } else {
      // Bend: drop straight down at the edge column, reverse.
      if (c.row !== prev.row + 1 || c.col !== prev.col
          || (c.col !== 0 && c.col !== cols - 1)
          || c.dir !== -prev.dir) backtrackSegments++;
      else edgeReversals++;
    }
  }

  // Drop shafts: the only gaps in each inter-row slab, aligned
  // exit-edge above / entry-edge below (same global columns).
  let dropAlignments = 0;
  let straySlabGaps = 0;
  for (let row = 0; row < rows - 1; row++) {
    const slabY = 2 + row * CHUNK_H + 15;
    const exit = route.find((c) => c.row === row && c.type === 2);
    const [a, b] = spanX(DROP_U, dirs[row]);
    const gapCols = [];
    for (let x = 2; x < W - 2; x++) {
      if (!solid(x, slabY)) gapCols.push(x);
    }
    const expected = [];
    for (let x = exit.col * CHUNK_W + a;
         x <= exit.col * CHUNK_W + b; x++) expected.push(x);
    if (JSON.stringify(gapCols) === JSON.stringify(expected)) {
      dropAlignments++;
    } else {
      straySlabGaps += gapCols.length;
    }
  }

  const enemyNames = new Set([
    ...BIOMES.flatMap((b) => b.enemies),
    ...ELITE_ENEMIES.map((e) => e.spawn),
    ...DAILY_ROSTER_THEMES.flatMap((t) => t.enemies),
  ]);
  const eliteNames = new Set(ELITE_ENEMIES.map((e) => e.spawn));
  const perCell = new Map(route.map((c) =>
    [`${c.row},${c.col}`, {
      enemy: 0, hazard: 0, threat: 0, elite: 0,
      types: new Set(), routeCell: c,
      stage: procPacingStage(c.order, route.length).id,
    }]));
  let hazardsTotal = 0;
  let hazardsOnRoute = 0;
  let platformOverHazard = 0;
  let threatsOverShaft = 0;
  for (const o of objects) {
    const { tx, ty, col, row } = cellOf(o);
    const cell = perCell.get(`${row},${col}`);
    if (!cell) continue;
    const oy = 2 + row * CHUNK_H;
    const routeCell = route.find((c) => c.row === row && c.col === col);
    if (routeCell?.type === 2
        && (enemyNames.has(o.name) || o.name === 'spawnSpikes'
          || o.name === 'spawnLaser' || o.name === 'spawnCheckpoint')
        && inSpan(tx - col * CHUNK_W, spanX(DROP_U, routeCell.dir))) {
      threatsOverShaft++;
    }
    if (enemyNames.has(o.name)) {
      cell.enemy++;
      cell.types.add(o.name);
      if (eliteNames.has(o.name)) cell.elite++;
      // Floor-route threat: standing on the hall floor.
      if (ty >= oy + 13) cell.threat++;
    } else if (o.name === 'spawnSpikes' || o.name === 'spawnLaser') {
      cell.hazard++;
      cell.threat++;
      hazardsTotal++;
      // On route: spikes on the floor, laser beam reaching it.
      const props = Object.fromEntries(
        (o.properties || []).map((p) => [p.name, p.value]));
      const onRoute = o.name === 'spawnSpikes'
        ? ty === oy + 14
        : ty + Math.round((props.length ?? 0) / 32) >= oy + 14;
      if (onRoute) hazardsOnRoute++;
      // Platform bypass: solid tiles in the chunk interior over
      // the hazard span (spikes +-2, laser +-1).
      const half = o.name === 'spawnSpikes' ? 2 : 1;
      for (let x = tx - half; x <= tx + half; x++) {
        for (let y = oy + 5; y <= oy + 12; y++) {
          if (x >= col * CHUNK_W && x < (col + 1) * CHUNK_W
              && solid(x, y)) platformOverHazard++;
        }
      }
    }
  }
  const cells = [...perCell.values()];
  // Route corridor: rows oy+12..oy+14 (body + headroom over the
  // floor) must be open across every room except the shell.
  let corridorBlocked = 0;
  for (const c of route) {
    const oy = 2 + c.row * CHUNK_H;
    for (let x = c.col * CHUNK_W; x < (c.col + 1) * CHUNK_W; x++) {
      if (x < 2 || x >= W - 2) continue;
      for (let y = oy + 12; y <= oy + 14; y++) {
        if (solid(x, y)) corridorBlocked++;
      }
    }
  }
  const checkpoints = objects
    .filter((o) => o.name === 'spawnCheckpoint')
    .map((o) => {
      const { tx, col, row } = cellOf(o);
      const cell = route.find((c) => c.row === row && c.col === col);
      const localX = tx - col * CHUNK_W;
      const u = cell.dir > 0 ? localX : CHUNK_W - 1 - localX;
      const idx = (o.properties || [])
        .find((p) => p.name === 'index')?.value;
      return { progress: cell.order + u / CHUNK_W, idx };
    })
    .sort((a, b) => a.progress - b.progress);
  const checkpointsOrdered = checkpoints.every((c, i) => c.idx === i);
  // Pacing-graph audit (Pillar 4): per-stage content, dual-line
  // presence, enemy variety, dead-end cutoffs. Dual line = an
  // upper platform line (chunk rows 8-11) spanning the room in
  // travel coordinates with no uncovered gap over 8 columns
  // (the hazard-trim gap included); eligibility is middle
  // rooms only, matching the generator.
  const stages = {};
  for (const st of PACING_STAGES) {
    stages[st.id] = { cells: 0, enemies: 0, hazardCells: 0,
      hazards: 0, types: new Set(), dualLineCells: 0 };
  }
  let dualLineCells = 0, dualLineEligible = 0;
  const allTypes = new Set();
  for (const cell of perCell.values()) {
    const c = cell.routeCell;
    const agg = stages[cell.stage];
    agg.cells++;
    agg.enemies += cell.enemy;
    agg.hazards += cell.hazard;
    if (cell.hazard > 0) agg.hazardCells++;
    for (const t of cell.types) { agg.types.add(t); allTypes.add(t); }
    const eligible = c.type === 1 && c.order > 0
      && c.order < route.length - 1;
    if (!eligible) continue;
    dualLineEligible++;
    const oy = 2 + c.row * CHUNK_H;
    const covered = [];
    for (let u = 1; u <= CHUNK_W - 2; u++) {
      const x = c.col * CHUNK_W + ux(u, c.dir);
      if (x < 2 || x >= W - 2) continue;
      let solidUpper = false;
      for (let y = oy + 8; y <= oy + 11; y++) {
        if (solid(x, y)) { solidUpper = true; break; }
      }
      if (solidUpper) covered.push(u);
    }
    let maxGap = 0;
    for (let i = 1; i < covered.length; i++) {
      maxGap = Math.max(maxGap, covered[i] - covered[i - 1] - 1);
    }
    const dual = covered.length >= 10
      && covered[0] <= 6 && covered[covered.length - 1] >= 17
      && maxGap <= 8;
    if (dual) { dualLineCells++; agg.dualLineCells++; }
  }
  for (const agg of Object.values(stages)) {
    agg.distinctEnemies = agg.types.size;
    delete agg.types;
  }
  const cellAtOrder = (order) => [...perCell.values()]
    .find((cell) => cell.routeCell.order === order);
  const theme = dailyThemeForSeed(seed);
  const spawn = objects.find((o) => o.name === 'spawnPlayer');
  const finish = objects.find((o) => o.name === 'spawnFinishLine');
  const spawnCell = spawn ? cellOf(spawn) : null;
  const finishCell = finish ? cellOf(finish) : null;
  return {
    routeCells: route.length,
    revisits,
    backtrackSegments,
    edgeReversals,
    dropAlignments,
    straySlabGaps,
    chunksTotal: cells.length,
    chunksWithEnemy: cells.filter((c) => c.enemy > 0).length,
    chunksWithHazard: cells.filter((c) => c.hazard > 0).length,
    chunksWithThreat: cells.filter((c) => c.threat > 0).length,
    hazardsTotal,
    hazardsOnRoute,
    platformOverHazard,
    threatsOverShaft,
    corridorBlocked,
    checkpoints: checkpoints.length,
    checkpointsOrdered,
    // Pillar 4 flow/quality metrics.
    stages,
    deadEndCutoffs: (cols * rows - route.length)
      + revisits + backtrackSegments,
    offRouteCells: cols * rows - route.length,
    dualLineCells,
    dualLineEligible,
    dualLineRate: dualLineEligible
      ? dualLineCells / dualLineEligible : 0,
    enemyVariety: allTypes.size,
    climaxElite: cellAtOrder(route.length - 2)?.elite ?? 0,
    finishElite: cellAtOrder(route.length - 1)?.elite ?? 0,
    theme,
    spawnAtRouteStart: !!spawnCell
      && spawnCell.row === route[0].row
      && spawnCell.col === route[0].col,
    finishAtRouteEnd: !!finishCell
      && finishCell.row === route[route.length - 1].row
      && finishCell.col === route[route.length - 1].col,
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

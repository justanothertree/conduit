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
// Pillar 6 Master Architect: four archetypes with distinct
// grid topology rotate across seeds (Daily: by UTC day number,
// so consecutive days always change archetype and each returns
// every 4 days; ordinary seeds: by seed hash). Vertical Spire
// 2x10 (short halls, constant drops), Gauntlet Run 4x5 (the
// Dec 20 serpentine, hazard-dense), Arena Citadel 5x4 (wide
// arena halls, brute ecosystem, extra ambush), Split-Path
// Labyrinth 3x7 (every middle room splits into a risk/reward
// upper loop). Each archetype carries its own biome-band
// palette sequence, platform accent gid and enemy ecosystem
// overlay. Authored set-piece rooms (switch-gate puzzle,
// pressure-plate ambush, timed hazard corridor) and stair-
// accessed bonus loops (shard/coins behind walkway spikes and
// a guard, rejoining the floor route ahead — never a dead end)
// are placed deterministically by route order. solveProcMap
// proves every map: finish + shard + switches/plates reachable
// in a walk/fall/ground-jump (rise <= 2) tile graph with door
// links as state, zero trap/dead-end cells, 3-tile headroom.
// Daily maps changed with this pillar (archetype rotation +
// set-pieces/loops); all numbers provisional for Evan.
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
//
// Milestone 5 procgen/Daily quality: pacing beats (three signed
// rest/reward rooms per map break up combat/hazard runs),
// main-path signage at every bend/rest/finale choice, hazard
// fairness guardrails (landing/checkpoint clearance, >=3-tile
// safe gap between floor hazards, laser off-window >=1350ms),
// on-screen enemy placement (Milestone-1 snap enemies join the
// pools; long-range types kept out of landing/shaft pockets and
// their fire/dive range capped in ProceduralLevel at
// PROC_AGGRO_CAP_PX; LOS placement audit), and an OPTIONAL
// boss finale: a BossArena-geometry annex (34x32 interior,
// ledges, baffles) below the route, entered by portal PAST the
// finish line (so Daily/PB timing is untouched — finish first,
// then choose), with a return/bail portal, shard + coins, and
// a boss drawn deterministically from the arena-proven roster
// (FINALE_BOSSES; exclusions documented there). Daily maps
// change again with this milestone — flag for Evan: same UTC
// date still derives the identical map on every client, but
// the map itself differs from the previously live one, so
// daily bests set on the old layout are not comparable.
//
// Milestone E flow polish: rest beats are placed by a
// cadence optimizer (longest non-rest stretch minimised,
// seed-varied among near-optimal triples; max high run
// 7 -> 6 rooms), checkpoints land at least every 3 rooms
// (max gap 120 -> <=96 tiles, row-0 checkpoint slots no
// longer dropped, duplicate entry checkpoints suppressed),
// floor enemies keep >=3 tiles from each other and from
// checkpoints (respawn never lands in a stacked fight),
// laser off-window floor 1350 -> 1450ms (on 2100 -> 2000),
// and the gate-entry walkway guard is visible from the
// stairs. The audit now proves it from shipped geometry:
// rest/checkpoint gaps, separation/checkpoint violations,
// approach-LOS first sight inside the aggro cap (perch
// enemies counted from standable cells, not floor-only),
// and solver path reversals == row bends (zero extra
// turnarounds). Daily layouts CHANGE AGAIN with this
// milestone — flag for Evan: determinism per UTC date is
// unchanged, but daily bests on the previous layout are
// not comparable. All numbers provisional.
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
    enemies: ['spawnDuck', 'spawnBat', 'spawnMetronome'] },
  { id: 'brick', name: 'BRICK RISE', gid: 182,
    enemies: ['spawnSwarmer', 'spawnCharger', 'spawnBat',
      'spawnUrchin'] },
  { id: 'rust', name: 'RUST BELT', gid: 212,
    enemies: ['spawnSpitter', 'spawnSplitter', 'spawnBomber',
      'spawnTurret', 'spawnLatch', 'spawnPrism', 'spawnAbacus',
      'spawnSluice'] },
  { id: 'slate', name: 'SLATE PRESSURE', gid: 282,
    enemies: ['spawnHarrier', 'spawnAegis', 'spawnSpitter',
      'spawnTurret', 'spawnTick', 'spawnClapper',
      'spawnKite', 'spawnMetronome', 'spawnPlumb', 'spawnTrowel'] },
  { id: 'ember', name: 'EMBER CROWN', gid: 186,
    enemies: ['spawnNeedler', 'spawnWisp', 'spawnAegis',
      'spawnHarrier', 'spawnSunman', 'spawnGloam',
      'spawnMirrorling', 'spawnAnvil', 'spawnUrchin',
      'spawnGimbal', 'spawnTrestle', 'spawnPennant', 'spawnKiln'] },
];

// Which biome a chunk row belongs to: rows band evenly across
// the 5 biomes (5 rows => one biome per row, stone at the top
// to ember at the bottom, at the default size).
export function biomeForRow(row, rows = PROC_ROWS) {
  return Math.min(BIOMES.length - 1,
    Math.floor(BIOMES.length * row / rows));
}

// --- Archetypes (Pillar 6) -----------------------------------
// Distinct topology first (grid aspect + bend cadence + split
// density), palette/ecosystem matched to it. biomeBands is the
// per-row palette sequence (floor gid + biome enemy pool);
// accentGid trims platforms/authored geometry in a second
// biome's tile so the archetype reads at a glance. ecosystem
// overlays the biome pool on ecosystemChance of spawns (Daily
// roster themes still take precedence when they claim a spawn).
// loops/ambushes/gates/timed are authored-room counts per map
// (loops: 'all' = every remaining middle room). Provisional.
export const PROC_ARCHETYPES = [
  { id: 'spire', name: 'Vertical Spire', cols: 2, rows: 10,
    biomeBands: [0, 0, 1, 1, 2, 2, 3, 3, 4, 4], accentGid: 282,
    ecosystem: ['spawnBat', 'spawnHarrier', 'spawnWisp',
      'spawnPercher', 'spawnNeedler', 'spawnKite',
      'spawnPrism', 'spawnGimbal', 'spawnPennant'],
    ecosystemChance: 0.35, loops: 2, ambushes: 1, gates: 1,
    timed: 1, dualChance: 0.95,
    desc: 'Narrow 2-wide spire, ten short halls and constant '
      + 'drops; flyers and perchers own the shafts.' },
  { id: 'gauntlet', name: 'Gauntlet Run', cols: 4, rows: 5,
    biomeBands: [0, 1, 2, 3, 4], accentGid: null,
    ecosystem: ['spawnCharger', 'spawnSpitter', 'spawnTurret',
      'spawnLatch', 'spawnClapper', 'spawnUrchin',
      'spawnMetronome', 'spawnAbacus', 'spawnSluice'],
    ecosystemChance: 0.3, loops: 2, ambushes: 1, gates: 1,
    timed: 2, dualChance: 0.95,
    desc: 'Long serpentine halls, lane-pressure enemies and '
      + 'two timed hazard corridors.' },
  { id: 'citadel', name: 'Arena Citadel', cols: 5, rows: 4,
    biomeBands: [1, 2, 3, 4], accentGid: 157,
    ecosystem: ['spawnAegis', 'spawnBellcrab', 'spawnStrider',
      'spawnCharger', 'spawnClapper', 'spawnAnvil',
      'spawnTrestle', 'spawnKiln'],
    ecosystemChance: 0.4, loops: 2, ambushes: 2, gates: 1,
    timed: 1, dualChance: 0.95,
    desc: 'Wide arena halls in stone trim, brute ecosystem, '
      + 'two pressure-plate ambushes.' },
  { id: 'labyrinth', name: 'Split-Path Labyrinth', cols: 3,
    rows: 7, biomeBands: [0, 0, 1, 2, 3, 3, 4], accentGid: 212,
    ecosystem: ['spawnSplitter', 'spawnBomber', 'spawnSpool',
      'spawnMirrorling', 'spawnGloam', 'spawnSwarmer',
      'spawnPrism', 'spawnKite', 'spawnPlumb', 'spawnTrowel'],
    ecosystemChance: 0.35, loops: 'all', ambushes: 1, gates: 2,
    timed: 1, dualChance: 0.95,
    desc: 'Every middle room splits: safe floor line or a '
      + 'risk/reward upper loop; two switch-gates.' },
];

// Archetype for a seed. Daily seeds rotate by UTC day number
// (consecutive days always differ, period 4); ordinary seeds
// hash into the same rotation. Own namespace: selecting the
// archetype never perturbs the map RNG stream.
export function procArchetypeForSeed(seed) {
  const date = dailyDateFromSeed(seed);
  if (date) {
    const [y, m, d] = date.split('-').map(Number);
    const day = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
    return PROC_ARCHETYPES[
      ((day % PROC_ARCHETYPES.length) + PROC_ARCHETYPES.length)
      % PROC_ARCHETYPES.length];
  }
  return PROC_ARCHETYPES[
    hashSeed(`archetype-${String(seed)}`) % PROC_ARCHETYPES.length];
}

export function procArchetypeForDateKey(key) {
  return parseDailyDateKey(key)
    ? procArchetypeForSeed(`daily-${key}`) : null;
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
  { spawn: 'spawnClapper', name: 'Clapper' },
  { spawn: 'spawnMirrorling', name: 'Mirrorling' },
  { spawn: 'spawnLatch', name: 'Latch' },
  { spawn: 'spawnBellcrab', name: 'Bellcrab' },
  { spawn: 'spawnStrider', name: 'Strider' },
  { spawn: 'spawnSpool', name: 'Spool' },
  { spawn: 'spawnPercher', name: 'Percher' },
  { spawn: 'spawnSerpent', name: 'Serpent' },
  { spawn: 'spawnAnvil', name: 'Anvil' },
  { spawn: 'spawnTrestle', name: 'Trestle' },
  { spawn: 'spawnPrism', name: 'Prism' },
  { spawn: 'spawnKiln', name: 'Kiln' },
];

// --- Optional boss finale (Milestone 5) ----------------------
// End-of-run choice: the finale portal sits PAST the finish
// line, so the run clock (Daily board / PB ghost) is already
// stopped before the player opts in; skipping it costs nothing
// and taking it never pollutes a timed run. The annex below
// the route replicates the BossArena geometry the roster is
// proven in (34x32 interior, floor-4 side ledges, floor-7
// centre ledge), so telegraphs fit by construction, and the
// boss is a placeable boss module (spawnCoopModule,
// Milestone B) anchored to the annex: entering starts the
// fight and locks the module gates while anyone is inside,
// host-authoritative constructs sync gives guests the same
// telegraphs, and the return portal (inside the gates) doubles
// as a bail-out (the fight is optional, never a trap — leaving
// unlocks the gates). Reward: boss bounty/loot + finale shard
// + coins, and on clear a finale draft pick (run weapon / run
// relic / heal) that carries into the rest of that run's
// build — run-scoped, never saved, Daily excluded (relics
// inert on Daily). Proc pickups do not persist either;
// flagged for Evan.
// Roster = the arena-proven subset of boss2-33 (the BossArena
// roster: Sniper + boss14-33). Excluded, with reasons in
// FINALE_EXCLUDED: the world/scripted-arena bosses whose
// patterns own or rebuild their room geometry, summon extra
// mobs against the broadcast cap, or were never proven in the
// generic arena. Numbers (HP etc.) are the bosses' own,
// provisional as everywhere.
export const FINALE_BOSSES = [
  { spawn: 'spawnBoss9', key: 'boss9', name: 'Sniper' },
  { spawn: 'spawnBoss14', key: 'boss14', name: 'Counterweight' },
  { spawn: 'spawnBoss15', key: 'boss15', name: 'Floodwarden' },
  { spawn: 'spawnBoss16', key: 'boss16', name: 'Bellwright' },
  { spawn: 'spawnBoss17', key: 'boss17', name: 'Orrery' },
  { spawn: 'spawnBoss18', key: 'boss18', name: 'Loomweaver' },
  { spawn: 'spawnBoss19', key: 'boss19', name: 'Glasswright' },
  { spawn: 'spawnBoss20', key: 'boss20', name: 'Clockwright' },
  { spawn: 'spawnBoss21', key: 'boss21', name: 'Lamplighter' },
  { spawn: 'spawnBoss22', key: 'boss22', name: 'Tollkeeper' },
  { spawn: 'spawnBoss23', key: 'boss23', name: 'Mirrorwright' },
  { spawn: 'spawnBoss24', key: 'boss24', name: 'Gatewright' },
  { spawn: 'spawnBoss25', key: 'boss25', name: 'Checkerboard King' },
  { spawn: 'spawnBoss26', key: 'boss26', name: 'Moonkeeper' },
  { spawn: 'spawnBoss27', key: 'boss27', name: 'Carouselle' },
  { spawn: 'spawnBoss28', key: 'boss28', name: 'Furnace Heart' },
  { spawn: 'spawnBoss29', key: 'boss29', name: 'Starweaver' },
  { spawn: 'spawnBoss30', key: 'boss30', name: 'Examiner' },
  { spawn: 'spawnBoss31', key: 'boss31', name: 'Cartographer' },
  { spawn: 'spawnBoss32', key: 'boss32', name: 'Archivist' },
  { spawn: 'spawnBoss33', key: 'boss33', name: 'Prismarch' },
  { spawn: 'spawnBoss34', key: 'boss34', name: 'Harrow' },
  { spawn: 'spawnBoss35', key: 'boss35', name: 'Sievewright' },
  { spawn: 'spawnBoss36', key: 'boss36', name: 'Anchorwright' },
  { spawn: 'spawnBoss37', key: 'boss37', name: 'Turnstile' },
  { spawn: 'spawnBoss38', key: 'boss38', name: 'Combwright' },
  { spawn: 'spawnBoss39', key: 'boss39', name: 'Aureole' },
];
export const FINALE_EXCLUDED = [
  { spawn: 'spawnBoss2', name: 'Iron Warden',
    reason: 'world-arena boss, not proven in generic arena' },
  { spawn: 'spawnBoss3', name: 'Sentinel',
    reason: 'tall-tower vertical arena script' },
  { spawn: 'spawnBoss4', name: 'Architect',
    reason: 'builds solid pylons that would seal the return portal' },
  { spawn: 'spawnBoss5', name: 'Choreographer',
    reason: 'sliding walls + edge spike strips own the room edges' },
  { spawn: 'spawnBoss6', name: 'Ritualist',
    reason: 'corner-node puzzle assumes its scripted arena' },
  { spawn: 'spawnBoss7', name: 'Duelist',
    reason: 'world-arena melee script, not generic-arena proven' },
  { spawn: 'spawnBoss8', name: 'Rememberer',
    reason: 'world-arena echo script, not generic-arena proven' },
  { spawn: 'spawnBoss10', name: 'Flip',
    reason: 'mirrors room geometry; annex ledges/portal break the mirror' },
  { spawn: 'spawnBoss11', name: 'Swarm Conductor',
    reason: 'summons real mobs against the 48-entry broadcast cap' },
  { spawn: 'spawnBoss12', name: 'Decoy',
    reason: 'multi-body troupe not generic-arena proven' },
  { spawn: 'spawnBoss13', name: 'Reshuffler',
    reason: 'rebuilds/seals arena routes; could seal the return portal' },
];

// Finale boss for a seed: own RNG namespace (never perturbs
// the map stream), so Daily is deterministic per UTC date and
// ordinary seeds are stable per seed.
export function finaleForSeed(seed) {
  const rng = seedRng(`finale-${String(seed)}`);
  return FINALE_BOSSES[Math.floor(rng() * FINALE_BOSSES.length)];
}

// On-screen fight cap (Milestone 5): no procgen enemy starts a
// fight from beyond this range. ProceduralLevel clamps
// fireRange/diveRange to it after setup (needler 900, turret
// 750, harrier 700, spitter 520 in the wild); chase (450),
// snap enemies (340-430), percher (460) and charger (380)
// already sit inside it. 480px = 15 tiles: inside a landscape
// phone/desktop view with the telegraph flash as the warning,
// and every initiation is LOS-gated in the enemy AI, so no
// through-wall aggro/sniping. Provisional for Evan.
export const PROC_AGGRO_CAP_PX = 480;
export const PROC_ENEMY_RANGES = {
  spawnNeedler: 900, spawnTurret: 750, spawnHarrier: 700,
  spawnSpitter: 520, spawnPercher: 460, spawnKite: 430,
  spawnPrism: 420, spawnCharger: 380, spawnAnvil: 340,
  spawnMetronome: 340, spawnUrchin: 340,
  spawnGimbal: 430, spawnPlumb: 400, spawnTrestle: 340,
  spawnAbacus: 380, spawnPennant: 430,
  spawnSluice: 400, spawnTrowel: 420, spawnKiln: 400,
};
// Long-range types kept out of landing/shaft/spawn/finish
// pockets at spawn-pick time (they would snipe the pocket).
export const PROC_LONG_RANGE = new Set(
  Object.entries(PROC_ENEMY_RANGES)
    .filter(([, r]) => r > 430).map(([n]) => n));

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
    enemies: ['spawnSwarmer', 'spawnBat', 'spawnTick', 'spawnDuck',
      'spawnKite', 'spawnGimbal', 'spawnPennant'],
    desc: 'Most rooms roll swarmers, bats, ticks and ducks.' },
  { id: 'marksmen', name: 'Marksmen Day',
    enemies: ['spawnTurret', 'spawnSpitter', 'spawnNeedler',
      'spawnPercher', 'spawnLatch', 'spawnPrism',
      'spawnPlumb', 'spawnAbacus', 'spawnSluice'],
    desc: 'Most rooms roll turrets, spitters, needlers, perchers, latches.' },
  { id: 'brutes', name: 'Brutes Day',
    enemies: ['spawnCharger', 'spawnAegis', 'spawnBellcrab',
      'spawnStrider', 'spawnClapper', 'spawnAnvil',
      'spawnUrchin', 'spawnTrestle', 'spawnKiln'],
    desc: 'Most rooms roll chargers, aegis, bellcrabs, striders, clappers.' },
  { id: 'tricksters', name: 'Tricksters Day',
    enemies: ['spawnSplitter', 'spawnBomber', 'spawnWisp',
      'spawnGloam', 'spawnSpool', 'spawnMirrorling',
      'spawnMetronome', 'spawnKite', 'spawnGimbal',
      'spawnPlumb', 'spawnTrowel'],
    desc: 'Most rooms roll splitters, bombers, wisps, gloam, spools, mirrorlings.' },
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
  { key: 'galvanicheart', label: 'Galvanic Heart' },
  { key: 'echobell', label: 'Echo Bell' },
  { key: 'overchargecell', label: 'Overcharge Cell' },
  { key: 'thornplatesigil', label: 'Thornplate Sigil' },
  { key: 'bloodrootcharm', label: 'Bloodroot Charm' },
  { key: 'stillpointpendulum', label: 'Stillpoint Pendulum' },
  { key: 'ripostespring', label: 'Riposte Spring' },
  { key: 'forkedtongue', label: 'Forked Tongue' },
  { key: 'crosswindvane', label: 'Crosswind Vane' },
  { key: 'haloreliquary', label: 'Halo Reliquary' },
  { key: 'counterbell', label: 'Counterbell' },
  { key: 'groundingknot', label: 'Grounding Knot' },
  { key: 'lanternwick', label: 'Lantern Wick' },
  { key: 'starchart', label: 'Star Chart' },
  { key: 'patientfuse', label: 'Patient Fuse' },
  { key: 'twinledger', label: 'Twin Ledger' },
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
  // Frozen at the Dec 29 sixteen (Dec 30): new weapons do
  // not reshuffle the Daily featured pool.
  const featuredWeapon = pick(WEAPON_DEFS.slice(0, 16));
  const featuredRelic = pick(DAILY_FEATURED_RELICS);
  const archetype = procArchetypeForDateKey(key);
  const finale = finaleForSeed(`daily-${key}`);
  const lines = [
    `Archetype: ${archetype.name} — ${archetype.desc}`,
    `Roster: ${roster.name} — ${roster.desc}`,
    `${hazardSurge.name} — ${hazardSurge.desc}`,
    `Mini-encounter: a ${miniBoss.name} guards the finish gate.`,
    `Featured: ${featuredWeapon.label} + ${featuredRelic.label} `
      + '— finish with either equipped for a featured mark '
      + '(recognition only; relics stay inert on Daily).',
    `Optional finale: the ${finale.name} waits past the finish `
      + 'line — finish first (clock stops), then take the portal '
      + 'if you want the fight; it never affects your time.',
  ];
  return {
    date: key, roster, hazardSurge, miniBoss, finale,
    archetype: { id: archetype.id, name: archetype.name },
    featuredWeapon: { key: featuredWeapon.key,
      label: featuredWeapon.label },
    featuredRelic, lines,
    hudLine: `${archetype.name} · ${roster.name} `
      + `· ${hazardSurge.name} · Mini: ${miniBoss.name} `
      + `· Featured: ${featuredWeapon.label} `
      + `· Finale: ${finale.name}`,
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
  // Perch guards sit at the far end of their platform
  // (Milestone C): at u5/u6 the platform hid them until
  // point-blank first sight (64px, seed 226).
  C(2, 0, 'fill-a', [[6, 9, 4], [16, 9, 4]], [['E', 9, 9], ['H', 11, 14], ['T', 18, 8]]),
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
  C(4, 0, 'fill-c', [[4, 10, 3], [18, 10, 3]], [['E', 6, 10], ['E', 12, 14], ['T', 19, 9]]),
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
  const archetype = procArchetypeForSeed(seed);
  return { ...layoutGrid(seedRng(seed),
    archetype.cols, archetype.rows), archetype };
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

// --- Authored set-pieces + risk/reward loops (Pillar 6) -----
// Templates are authored in travel coordinates (u: 0 entry side
// -> 23 exit side) per room type (1 middle, 3 entry/landing,
// 2 exit/drop-shaft) and mirrored with the chunk. Stairs are
// filled steps: tread 3, rise 2 (floor -> step top row13 ->
// walkway row11), so every required detour is walk/fall/
// ground-jump only. Gates are 10-high doors (top row5): a jump
// from the walkway (feet row10, apex ~row5.5) cannot clear
// them, so the switch/plate is genuinely required — and always
// reachable before the door, with a checkpoint on the entry
// side, so no state soft-locks (timed/hold budgets are
// generous: ~15 tiles to cover in 12s / 6s at ~7.8 tiles/s).
// Slot kinds beyond the chunk set: S switch, D door, P plate,
// G shard; H/L carry sy + extras (walkway spikes, laser phase).
const stepAt = (u) => [[u, 13, 3], [u, 14, 3]];
function authoredRoom(kind, type, n, biomeIdx, shardId) {
  const link = `proc-${kind}-${n}`;
  const reward = shardId
    ? ['G', 0, 9, { id: shardId }] : ['T', 0, 9];
  const at = (slot, u) => [slot[0], u, slot[2], slot[3]];
  if (kind === 'loop') {
    // Split path: stairs -> upper walkway (guard + spike bed +
    // shard/coins) -> drop rejoining the floor route ahead.
    // The floor line stays open under the walkway (3-tile
    // corridor); taking the loop is the risk/reward choice.
    if (type === 3) return { // entry: stairs past the landing
      platforms: [...stepAt(8), [12, 11, 11]],
      slots: [['C', 6, 13], ['E', 14, 11], ['E', 16, 14],
        ['H', 18, 10, { width: 3 }], ['T', 13, 9],
        at(reward, 21)],
    };
    if (type === 2) return { // exit: walkway drops into shaft
      platforms: [...stepAt(2), [6, 11, 13]],
      // Guard at u11, not u9 (Milestone C): at u9 the
      // walkway hid it until 96px — a point-blank first
      // sight. u11 gives a 160px+ read from the stair top.
      slots: [['E', 11, 11], ['E', 10, 14],
        ['H', 12, 10, { width: 3 }], ['T', 7, 9],
        at(reward, 16)],
    };
    return {
      platforms: [...stepAt(2), [6, 11, 13]],
      slots: [['E', 11, 11], ['E', 10, 14],
        ['H', 13, 10, { width: 3 }], ['T', 7, 9],
        at(reward, 17)],
    };
  }
  if (kind === 'gate') {
    // Switch on the upper walkway, gate on the floor route:
    // climb, flip, drop, jump the spike bed, through the gate.
    if (type === 3) return {
      // Walkway starts at u13 (Milestone E): at u12 its
      // corner tile grazed the sightline from the stair top
      // to the walkway guard, so the fight started hidden.
      platforms: [...stepAt(8), [13, 11, 3]],
      slots: [['C', 6, 13], ['E', 13, 11],
        ['S', 15, 10, { link, duration: 0 }],
        ['H', 18, 14, { width: 2 }], ['D', 20, 14, { link, height: 10 }],
        ['E', 22, 14]],
    };
    if (type === 2) return {
      platforms: [...stepAt(2), [6, 11, 4]],
      slots: [['C', 5, 13], ['E', 7, 11],
        ['S', 8, 10, { link, duration: 0 }],
        ['H', 12, 14, { width: 2 }], ['D', 14, 14, { link, height: 10 }],
        ['E', 15, 14]],
    };
    return {
      platforms: [...stepAt(2), [6, 11, 7]],
      slots: [['C', 5, 13], ['E', 8, 11], ['E', 9, 14],
        ['S', 11, 10, { link, duration: 0 }],
        ['H', 15, 14, { width: 2 }], ['D', 18, 14, { link, height: 10 }]],
    };
  }
  if (kind === 'ambush') {
    // Enemy-lock ambush: the exit door only opens while the
    // arena plate is held (6s hold after stepping off), with
    // the guard pack converging on the plate and a spike bed
    // between plate and door. Checkpoint on the entry side.
    // Pack stands clear of the spike bed + its 2-tile landing
    // (Milestone 5 hazard fairness, audited for every room).
    if (type === 3) return {
      platforms: [[10, 11, 6]],
      slots: [['C', 6, 13], ['E', 11, 14], ['E', 14, 14],
        ['E', 16, 14], ['P', 13, 14, { link, hold: 6 }],
        ['H', 19, 14], ['D', 22, 14, { link, height: 10 }]],
    };
    if (type === 2) return {
      platforms: [[3, 11, 8]],
      slots: [['C', 3, 13], ['E', 5, 14], ['E', 8, 14],
        ['E', 10, 14], ['P', 7, 14, { link, hold: 6 }],
        ['H', 13, 14], ['D', 15, 14, { link, height: 10 }]],
    };
    return {
      platforms: [[4, 11, 10]],
      slots: [['C', 3, 13], ['E', 7, 14], ['E', 11, 14],
        ['E', 14, 14], ['P', 10, 14, { link, hold: 6 }],
        ['H', 17, 14], ['D', 20, 14, { link, height: 10 }]],
    };
  }
  // timed: switch at the entry opens the exit gate for 12s;
  // flicker lasers (deep biomes) or spike beds between, phases
  // staggered so the corridor always has an opening rhythm.
  // Width-2 beds / staggered lasers with >=3-tile safe ground
  // between floor hazards and enemies standing on that safe
  // ground (Milestone 5 fairness; the old 4-apart width-3 beds
  // left a 1-tile landing with an enemy in it).
  const hazard = (u, i) => biomeIdx >= 3
    ? ['L', u, 10, { start: i * 1150 }]
    : ['H', u, 14, { width: 2 }];
  if (type === 3) return {
    platforms: [],
    slots: [['C', 6, 13],
      ['S', 8, 14, { link, duration: 12 }],
      hazard(11, 0), ['E', 14, 14],
      hazard(16, 1), hazard(20, 2),
      ['D', 22, 14, { link, height: 10 }]],
  };
  if (type === 2) return {
    platforms: [],
    slots: [['C', 2, 13],
      ['S', 4, 14, { link, duration: 12 }],
      hazard(6, 0), ['E', 9, 14],
      hazard(11, 1),
      ['D', 14, 14, { link, height: 10 }]],
  };
  return {
    platforms: [],
    slots: [['C', 3, 13],
      ['S', 5, 14, { link, duration: 12 }],
      hazard(8, 0), ['E', 11, 14], hazard(13, 1),
      ['E', 16, 14], hazard(18, 2),
      ['D', 20, 14, { link, height: 10 }]],
  };
}

// Deterministic authored-room plan by route order: set-pieces
// claim rooms by stage preference first (gate in mixed, ambush
// in climax, timed in gauntlet/climax deep rooms), loops take
// what remains (spread out; Labyrinth loops every remaining
// middle room and parks its set-pieces in entry/exit rooms so
// the split-path middles survive). Spawn, finish, warm-up and
// the climax-elite room (order len-2) are never authored.
function planAuthoredRooms(archetype, route) {
  const plan = new Map();
  const candidates = route.filter((c) => c.order > 0
    && c.order < route.length - 2
    && procPacingStage(c.order, route.length).id !== 'warmup');
  const stageOf = (c) =>
    procPacingStage(c.order, route.length).id;
  const preferMiddle = archetype.loops !== 'all';
  const claim = (kind, count, score) => {
    for (let n = 1; n <= count; n++) {
      const pool = candidates.filter((c) => !plan.has(c.order));
      if (!pool.length) return;
      pool.sort((a, b) => score(b) - score(a)
        || a.order - b.order);
      plan.set(pool[0].order, { kind, n });
    }
  };
  const typeScore = (c) => preferMiddle
    ? (c.type === 1 ? 4 : 0) : (c.type === 1 ? 0 : 4);
  claim('gate', archetype.gates, (c) => typeScore(c)
    + (stageOf(c) === 'mixed' ? 8
      : stageOf(c) === 'gauntlet' ? 4 : 0));
  claim('ambush', archetype.ambushes, (c) => typeScore(c)
    + (stageOf(c) === 'climax' ? 8
      : stageOf(c) === 'gauntlet' ? 4 : 0));
  claim('timed', archetype.timed, (c) => typeScore(c)
    + (archetype.biomeBands[c.row] >= 3 ? 6 : 0)
    + (stageOf(c) === 'gauntlet' ? 8
      : stageOf(c) === 'climax' ? 4 : 0));
  const rest = candidates.filter((c) => !plan.has(c.order));
  let loopCells;
  if (archetype.loops === 'all') {
    loopCells = rest.filter((c) => c.type === 1);
    if (!loopCells.length) loopCells = rest.slice(0, 2);
  } else {
    // Spread loops along the route (early + late), preferring
    // middle rooms where the archetype has them.
    const sorted = [...rest].sort((a, b) =>
      (b.type === 1) - (a.type === 1) || a.order - b.order);
    const middles = sorted.filter((c) => c.type === 1);
    const pool = middles.length >= archetype.loops
      ? middles : sorted;
    loopCells = [];
    for (let i = 0; i < archetype.loops && pool.length; i++) {
      const idx = Math.floor((i + 0.5) * pool.length
        / archetype.loops);
      loopCells.push(pool.splice(
        Math.min(idx, pool.length - 1), 1)[0]);
    }
  }
  loopCells.sort((a, b) => a.order - b.order)
    .forEach((c, i) => plan.set(c.order,
      { kind: 'loop', n: i + 1, shard: i === 0 }));
  return plan;
}

// Pacing beats (Milestone 5): three signed rest/reward rooms per
// map break the route into combat/hazard runs of at most ~7
// rooms (baseline: every room fought, zero rest rooms in 500
// seeds). Rest rooms carry a checkpoint + coin arc and no
// enemies/hazards; they are never authored set-pieces, spawn,
// finish, warm-up or the climax-elite room. Placement is
// seed-varied (own namespace) around the 1/3 and 2/3 marks so
// the beat lands after a combat stretch and before the climax.
function planRestRooms(seed, route, authored, archetype) {
  // Milestone E cadence optimizer: choose the 3 rest orders
  // that minimise the longest stretch of non-rest rooms
  // (edges included), instead of three independent
  // quarter-mark picks that could cluster (Labyrinth rested
  // at 3/11/14: a 7-room high-intensity run). Eligibility is
  // unchanged in spirit: never spawn/finish/warm-up/climax,
  // never an authored set-piece; a non-shard loop room may
  // rest only in the Labyrinth (loops everywhere, so the
  // loop count survives) or if plain rooms cannot fill the
  // three beats. Among near-optimal triples the seed picks,
  // so cadence is even but not identical every run.
  const rng = seedRng(`rest-${String(seed)}`);
  const len = route.length;
  const eligible = (allowLoops) => route
    .filter((c) => c.order >= 3 && c.order <= len - 3)
    .filter((c) => {
      const a = authored.get(c.order);
      if (!a) return true;
      return allowLoops && a.kind === 'loop' && !a.shard;
    })
    .map((c) => c.order);
  let pool = eligible(archetype.loops === 'all');
  if (pool.length < 3) pool = eligible(true);
  const scored = [];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      if (pool[j] - pool[i] < 3) continue;
      for (let k = j + 1; k < pool.length; k++) {
        if (pool[k] - pool[j] < 3) continue;
        const segs = [pool[i], pool[j] - pool[i] - 1,
          pool[k] - pool[j] - 1, len - 1 - pool[k]];
        const loopTaken = [pool[i], pool[j], pool[k]]
          .filter((o) => authored.has(o)).length;
        scored.push({
          orders: [pool[i], pool[j], pool[k]],
          maxSeg: Math.max(...segs),
          // Warm-up rooms are calm, so the opening stretch
          // counts less than a mid-route stretch of the
          // same length; loop rooms taken are a small cost.
          cost: segs.reduce((acc, seg, idx) =>
            acc + (idx === 0 ? Math.max(0, seg - 2) : seg) ** 2, 0)
            + loopTaken * 6,
        });
      }
    }
  }
  if (!scored.length) return new Set(pool.slice(0, 3));
  // Resting in a loop room removes its walkway fight:
  // take at most one loop room when any triple allows it,
  // so the Labyrinth keeps its split-path identity.
  const scoredLoop = (c) => c.orders
    .filter((o) => authored.has(o)).length;
  const fewLoops = scored.filter((c) => scoredLoop(c) <= 1);
  const pool2 = fewLoops.length ? fewLoops : scored;
  const minMax = Math.min(...pool2.map((c) => c.maxSeg));
  const near = pool2.filter((c) => c.maxSeg === minMax);
  const minCost = Math.min(...near.map((c) => c.cost));
  const best = near.filter((c) => c.cost <= minCost + 4);
  const pick = best[Math.floor(rng() * best.length)];
  return new Set(pick.orders);
}

export function generateProcMap(seed) {
  const rng = seedRng(seed);
  const archetype = procArchetypeForSeed(seed);
  const cols = archetype.cols, rows = archetype.rows;
  const W = cols * CHUNK_W;
  const routeH = rows * CHUNK_H + 6;
  // Finale annex below the route (Milestone 5): ceiling 2 +
  // 32 interior + floor/foundation 4 = 38 rows, BossArena
  // geometry. The route shell/foundation only spans routeH.
  const ANNEX_H = 38;
  const H = routeH + ANNEX_H;
  const finale = finaleForSeed(seed);
  const { types, dirs, route, startCol, finishCol } =
    layoutGrid(rng, cols, rows);
  const authored = planAuthoredRooms(archetype, route);
  const restRooms = planRestRooms(seed, route, authored, archetype);
  const shardId = `proc-${hashSeed(String(seed)).toString(16)}-loop`;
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
    for (let y = routeH - 4; y < routeH; y++) set(x, y);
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

  // Last floor hazard placed (route-progress coordinates), for
  // the cross-room hazard-spacing guardrail below.
  let prevFloorHazard = null;
  // Last floor enemy placed, same coordinates, for the
  // Milestone E enemy-separation guardrail; and the last
  // room order carrying a checkpoint, for checkpoint cadence
  // (baseline: gaps up to 120 tiles / 5 rooms between
  // checkpoints, so a death replayed a whole row).
  let prevFloorEnemy = null;
  let lastCheckpointOrder = 0; // spawn checkpoint
  for (const cell of route) {
    const { row, col, dir, type } = cell;
    const biomeIdx = archetype.biomeBands[row];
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
    const isRestCell = restRooms.has(cell.order);
    const stage = procPacingStage(cell.order, route.length);

    // Mirror the template into travel direction.
    let platforms = chunk.platforms.map(([px, py, pw]) =>
      dir > 0 ? [px, py, pw] : [CHUNK_W - px - pw, py, pw]);
    let slots = chunk.slots.map(([kind, sx, sy]) =>
      [kind, ux(sx, dir), sy]);
    // Authored set-piece/loop room: template geometry replaces
    // the chunk's (chunk pick above still consumes its RNG roll,
    // so the stream shape is unchanged). Pressure/density/dual/
    // elite additions and hazard trimming are skipped below —
    // the template already carries its guarantees, and trimming
    // would sever the walkway over its own spike bed / shaft.
    const authoredCell = authored.get(cell.order) ?? null;
    if (authoredCell) {
      const room = authoredRoom(authoredCell.kind, type,
        authoredCell.n, biomeIdx,
        authoredCell.shard ? shardId : null);
      platforms = room.platforms.map(([px, py, pw]) =>
        dir > 0 ? [px, py, pw] : [CHUNK_W - px - pw, py, pw]);
      slots = room.slots.map(([kind, u, sy, extra]) =>
        [kind, ux(u, dir), sy, extra]);
    }

    if (isRestCell) {
      // Rest/reward beat: checkpoint + coin arc, no threats.
      // Platforms stay (the room still reads as its biome);
      // pressure/density/dual/elite additions skip rest rooms.
      slots = [['C', ux(10, dir), 13], ['T', ux(7, dir), 13],
        ['T', ux(14, dir), 13]];
    }

    // Checkpoint cadence (Milestone E): a checkpoint at
    // least every 3 rooms along the route. Entry/rest/
    // authored rooms already carry one; a plain room that
    // would stretch the gap to 3+ gains one at its entry
    // edge (u3), inserted before the fairness pass so
    // hazards keep 4 tiles clear of it and floor enemies
    // keep 3 (respawn never lands in a fight). The finish
    // room's pre-finale checkpoint is added with the annex.
    const cellHasCheckpoint = isSpawnCell || isEntryCell
      || isRestCell || slots.some(([k]) => k === 'C');
    if (!authoredCell && !isRestCell && !isSpawnCell
        && !isFinishCell && !cellHasCheckpoint
        && cell.order - lastCheckpointOrder >= 3) {
      slots.push(['C', ux(3, dir), 13, { cadence: true }]);
    }
    if (cellHasCheckpoint
        || slots.some(([k]) => k === 'C')) {
      lastCheckpointOrder = cell.order;
    }

    // Protected pocket: spawn / finish / landing columns stay
    // free of threats so entry is never unavoidable damage.
    // (Landing pocket is in this row's travel coordinates; the
    // shaft above lands at u2-7 of the entry room.)
    const pocket = isSpawnCell ? spanX([1, 7], dir)
      : isFinishCell ? spanX([16, 22], dir)
      : isEntryCell ? spanX(LAND_U, dir)
      : null;
    if (pocket && !authoredCell) {
      slots = slots.filter(([kind, sx]) =>
        !(kind === 'E' || kind === 'H' || kind === 'L')
        || !inSpan(sx, pocket));
    }
    // Nothing stands over the drop shaft: a floor enemy/spike/
    // checkpoint slot in the gap would fall into the landing
    // below (unavoidable damage / respawn over the shaft).
    const dropSpan = isExitCell ? spanX(DROP_U, dir) : null;
    if (dropSpan && !authoredCell) {
      slots = slots.filter(([kind, sx]) => !inSpan(sx, dropSpan));
    }

    // Warm-up stays calm even in denser starting biomes
    // (Citadel opens in brick): at most one enemy per room.
    if (!authoredCell && stage.id === 'warmup') {
      let seenEnemy = false;
      slots = slots.filter(([kind]) => {
        if (kind !== 'E') return true;
        if (seenEnemy) return false;
        seenEnemy = true;
        return true;
      });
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
    if (!authoredCell && !isRestCell
        && !slots.some(([kind]) => kind === 'E')) {
      const x = centreSpot();
      if (x !== null) slots.push(['E', x, 14]);
    }
    // Pacing arc: mixed/climax rooms fight with 2+ enemies
    // (variety enforced at spawn pick below); gauntlet/climax
    // rooms always carry a hazard on the flow line, and a Daily
    // hazard surge extends that guarantee to mixed rooms too.
    if (!authoredCell && !isRestCell
        && (stage.id === 'mixed' || stage.id === 'climax')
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
    if (!authoredCell && !isRestCell && !hasHazard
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
    if (!authoredCell && !isRestCell && !isSpawnCell && !isFinishCell
        && rng() < extraEnemyChance) {
      const x = takeSpot(); if (x !== null) slots.push(['E', x, 14]);
    }
    if (!authoredCell && !isRestCell && !isSpawnCell && !isFinishCell
        && stage.id !== 'warmup'
        && rng() < danger.secondEnemyChance) {
      const x = takeSpot(); if (x !== null) slots.push(['E', x, 14]);
    }
    if (!authoredCell && !isRestCell && !isSpawnCell && !isFinishCell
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
    const safeElite = (spawn) => {
      const sensitive = isFinishCell || isEntryCell || isExitCell;
      if (!sensitive || !PROC_LONG_RANGE.has(spawn)) return spawn;
      return ELITE_ENEMIES.find((e) =>
        !PROC_LONG_RANGE.has(e.spawn)).spawn;
    };
    if (!authoredCell && cell.order === route.length - 2) {
      slots.push(['X', eliteSpot([12, 9, 15, 7]), 14,
        safeElite(climaxElite.spawn)]);
    }
    if (theme && isFinishCell) {
      slots.push(['X', eliteSpot([11, 9, 13, 7]), 14,
        safeElite(theme.miniBoss.spawn)]);
    }

    // Hazard fairness guardrails (Milestone 5). Baseline over
    // 500 seeds: 331 floor-hazard pairs with <2 tiles of safe
    // ground between them (min gap -1, overlapping), 726 enemy
    // placements inside a hazard span, 1721 in its 2-tile
    // landing, 407 hazards in the landing approach. Rules for
    // generated (non-authored) rooms; authored templates are
    // hand-fixed to the same thresholds and audited alike:
    //  * >=3 tiles of safe ground between floor hazards in a
    //    row (edge gap, across room boundaries too);
    //  * no floor hazard in the landing/spawn approach (u<11),
    //    the finish approach (u>12) or the drop-shaft takeoff
    //    (exit u>12) — never unavoidable on the required route;
    //  * no floor hazard within 4 tiles of a checkpoint slot
    //    (respawn must not land in a spike bed);
    //  * no floor enemy inside a hazard span or its 2-tile
    //    landing — relocated to safe ground, dropped only if
    //    the room keeps another enemy.
    // A dropped stage-guaranteed hazard is relocated to the
    // first candidate spot that satisfies every rule.
    {
      const uOf = (sx) => (dir > 0 ? sx : CHUNK_W - 1 - sx);
      const progOf = (sx) => cell.order * CHUNK_W + uOf(sx);
      const widthOf = ([kind, , , extra]) => kind === 'L' ? 1
        : (extra?.width ?? danger.spikeWidth);
      const isFloorHazard = ([kind, , sy]) =>
        (kind === 'H' && sy >= 14) || kind === 'L';
      // Planned checkpoints count too (Milestone E): the
      // entry landing checkpoint (u10), spawn checkpoint
      // (u6) and pre-finale checkpoint (u14) are added
      // outside this pass, and enemies used to respawn-
      // camp them because fairness never saw them.
      const checkpointUs = slots.filter(([k]) => k === 'C')
        .map(([, sx]) => uOf(sx));
      if (isEntryCell
          && !slots.some(([k]) => k === 'C')) {
        checkpointUs.push(10);
      }
      if (isSpawnCell) checkpointUs.push(6);
      if (isFinishCell) checkpointUs.push(14);
      const hazardOk = (sx, width, kept) => {
        const u = uOf(sx);
        if (isEntryCell && u < 14) return false;
        if (isSpawnCell && u < 11) return false;
        if (isFinishCell && u > 11) return false;
        if (isExitCell && u > 12) return false;
        if (checkpointUs.some((cu) => Math.abs(cu - u) < 4)) {
          return false;
        }
        const prev = kept.length ? kept[kept.length - 1]
          : (prevFloorHazard?.row === row ? prevFloorHazard
            : null);
        if (prev && progOf(sx) - prev.prog
            < (width + prev.width) / 2 + 3) return false;
        return true;
      };
      let keptHazards = [];
      if (!authoredCell && !isRestCell) {
        const hazards = slots.filter(isFloorHazard)
          .sort((a, b) => progOf(a[1]) - progOf(b[1]));
        for (const hz of hazards) {
          if (hazardOk(hz[1], widthOf(hz), keptHazards)) {
            keptHazards.push({ prog: progOf(hz[1]),
              width: widthOf(hz), slot: hz });
          }
        }
        const keptSlots = new Set(keptHazards.map((h) => h.slot));
        slots = slots.filter((slot) => !isFloorHazard(slot)
          || keptSlots.has(slot));
        if (hazardGuaranteed && !keptHazards.length) {
          for (const u of [12, 14, 10, 16, 9, 15, 18, 7, 19, 5]) {
            const x = ux(u, dir);
            const laser = biomeIdx >= 3;
            const width = laser ? 1 : danger.spikeWidth;
            if (!hazardOk(x, width, keptHazards)) continue;
            const slot = laser ? ['L', x, 10] : ['H', x, 14];
            slots.push(slot);
            keptHazards.push({ prog: progOf(x), width, slot });
            break;
          }
        }
        // Enemy landing relocation.
        const enemyCount = () =>
          slots.filter(([k]) => k === 'E').length;
        slots = slots.filter((slot) => {
          const [kind, sx, sy] = slot;
          if (!((kind === 'E' || kind === 'X') && sy >= 14)) {
            return true;
          }
          const bad = keptHazards.some((h) => {
            const d = progOf(sx) - h.prog;
            return Math.abs(d) <= h.width / 2
              || (d > h.width / 2 && d < h.width / 2 + 2);
          });
          if (!bad) return true;
          for (const minSep of [2, 1]) {
           for (const u of [6, 18, 9, 15, 12, 5, 19, 8, 16,
              4, 20, 7, 17, 10, 14, 11, 13, 3, 21]) {
            const x = ux(u, dir);
            if (pocket && inSpan(x, pocket)) continue;
            if (dropSpan && inSpan(x, dropSpan)) continue;
            if (slots.some(([k, tx, ty]) => ty >= 14
                && k !== 'T' && Math.abs(tx - x) < minSep)) {
              continue;
            }
            const clash = keptHazards.some((h) => {
              const d = progOf(x) - h.prog;
              return Math.abs(d) <= h.width / 2 + 2;
            });
            if (clash) continue;
            slot[1] = x;
            return true;
           }
          }
          return kind === 'X' || enemyCount() <= 1;
        });
        // Enemy separation + checkpoint distance (Milestone
        // E). Baseline: 27% of adjacent floor-enemy pairs
        // stood <4 tiles apart (min 0 — stacked on one
        // tile), so fights opened as a single blob with
        // overlapping telegraphs; respawns could also land
        // next to a floor enemy. Floor enemies in generated
        // rooms now keep >=3 tiles from each other (across
        // room boundaries in the same row too) and >=3
        // tiles from any checkpoint in the room. Elites (X)
        // claim their spot first; a plain enemy that cannot
        // be separated is dropped only above the stage
        // floor (mixed/climax keep their 2-enemy guarantee).
        const checkpointProgs = checkpointUs
          .map((cu) => cell.order * CHUNK_W + cu);
        const keptEnemies = [];
        if (prevFloorEnemy?.row === row) {
          keptEnemies.push(prevFloorEnemy.prog);
        }
        const floorEnemies = slots
          .filter(([k, , sy]) => (k === 'E' || k === 'X')
            && sy >= 14)
          .sort((a, b) => (b[0] === 'X') - (a[0] === 'X')
            || progOf(a[1]) - progOf(b[1]));
        const dropEnemies = new Set();
        for (const slot of floorEnemies) {
          const clashAt = (x) => {
            const prog = progOf(x);
            return keptEnemies.some((p) => Math.abs(p - prog) < 3)
              || checkpointProgs.some(
                (p) => Math.abs(p - prog) < 3)
              || keptHazards.some((h) => {
                const d = prog - h.prog;
                return Math.abs(d) <= h.width / 2
                  || (d > h.width / 2 && d < h.width / 2 + 2);
              });
          };
          if (clashAt(slot[1])) {
            let moved = false;
            for (const u of [6, 18, 9, 15, 12, 5, 19, 8, 16,
                4, 20, 7, 17, 10, 14, 11, 13, 21, 3]) {
              const x = ux(u, dir);
              if (pocket && inSpan(x, pocket)) continue;
              if (dropSpan && inSpan(x, dropSpan)) continue;
              if (clashAt(x)) continue;
              slot[1] = x;
              moved = true;
              break;
            }
            if (!moved && slot[0] === 'E') {
              // An elite (X) in the room counts toward the
              // 2-enemy stage floor: elite + 1 plain enemy
              // is still the guaranteed fight.
              const floor = slots.some(([k]) => k === 'X') ? 1
                : (stage.id === 'mixed'
                  || stage.id === 'climax') ? 2 : 1;
              if (enemyCount() - dropEnemies.size > floor) {
                dropEnemies.add(slot);
                continue;
              }
            }
          }
          keptEnemies.push(progOf(slot[1]));
        }
        if (dropEnemies.size) {
          slots = slots.filter((slot) => !dropEnemies.has(slot));
        }
      } else {
        keptHazards = slots.filter(isFloorHazard)
          .map((hz) => ({ prog: progOf(hz[1]),
            width: widthOf(hz), slot: hz }));
      }
      if (keptHazards.length) {
        const last = keptHazards[keptHazards.length - 1];
        prevFloorHazard = { row, prog: last.prog,
          width: last.width };
      }
      const floorEnemyProgs = slots
        .filter(([k, , sy]) => (k === 'E' || k === 'X')
          && sy >= 14)
        .map(([, sx]) => progOf(sx));
      if (floorEnemyProgs.length) {
        prevFloorEnemy = { row,
          prog: Math.max(...floorEnemyProgs) };
      }
    }

    // Dual line: most middle rooms get an optional upper
    // platform line (entry step py11 = 4-tile rise, inside the
    // 144.5px ground jump; then py10 segments) — faster than
    // the floor route, coin-rewarded, and trimmed over hazards
    // below so it never becomes a safe bypass: the gap over a
    // spike bed/laser is the risk. Entry/exit rooms are
    // excluded (landing/drop shafts own those columns).
    const dualEligible = !authoredCell && !isRestCell
      && !isSpawnCell && !isFinishCell;
    if (dualEligible && rng() < archetype.dualChance) {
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
    if (!authoredCell) platforms = trimPlatforms(platforms, blocked);
    // An enemy whose perch was trimmed away drops to the floor
    // route instead of floating (turrets included: a floor
    // turret still covers the hall, LOS rules apply as usual).
    const supported = (sx, sy) => platforms.some(([px, py, pw]) =>
      py === sy + 1 && sx >= px && sx < px + pw);
    if (!authoredCell) {
      slots = slots.map(([kind, sx, sy, ...rest]) =>
        kind === 'E' && sy < 14 && !supported(sx, sy)
          ? [kind, sx, 14, ...rest] : [kind, sx, sy, ...rest]);
      // A perch enemy dropped to the floor must not land in a
      // hazard span/landing, stacked on another floor enemy,
      // or next to a checkpoint (fairness pass above ran
      // before trimming): shift it to the first safe floor
      // spot (Milestone E separation rules included).
      const floorHaz = slots.filter(([k, , sy]) =>
        (k === 'H' && sy >= 14) || k === 'L');
      const uOfSlot = (sx) => dir > 0 ? sx : CHUNK_W - 1 - sx;
      const dropSlots = new Set();
      for (const slot of slots) {
        if (slot[0] !== 'E' || slot[2] < 14) continue;
        const others = slots.filter((o) => o !== slot
          && ((o[0] === 'E' || o[0] === 'X') && o[2] >= 14
            || o[0] === 'C'));
        const plannedCpUs = [
          ...(isEntryCell
            && !slots.some(([k]) => k === 'C') ? [10] : []),
          ...(isSpawnCell ? [6] : []),
          ...(isFinishCell ? [14] : []),
        ];
        const clash = (candU) => plannedCpUs.some(
          (cu) => Math.abs(cu - candU) < 3)
          || floorHaz.some(
          ([k, hx, , extra]) => {
            const hu = uOfSlot(hx);
            const w = k === 'L' ? 1
              : (extra?.width ?? danger.spikeWidth);
            const d = candU - hu;
            return Math.abs(d) <= w / 2
              || (d > w / 2 && d < w / 2 + 2);
          }) || others.some(([k, tx]) =>
            Math.abs(uOfSlot(tx) - candU) < 3);
        if (!clash(uOfSlot(slot[1]))) continue;
        let moved = false;
        for (const candU of [6, 18, 9, 15, 12, 5, 19, 8, 16,
            4, 20, 7, 17, 10, 14, 11, 13, 21, 3]) {
          const x = ux(candU, dir);
          if (pocket && inSpan(x, pocket)) continue;
          if (dropSpan && inSpan(x, dropSpan)) continue;
          if (clash(candU)) continue;
          slot[1] = x;
          moved = true;
          break;
        }
        // Crowded room with no safe floor spot: drop the
        // perch enemy rather than stack it in the spikes /
        // on a checkpoint (the room keeps its other enemies
        // + elite; stage floor still respected).
        if (!moved) {
          const floor = slots.some(([k]) => k === 'X') ? 1
            : (stage.id === 'mixed'
              || stage.id === 'climax') ? 2 : 1;
          if (slots.filter(([k]) => k === 'E').length
              - dropSlots.size > floor) {
            dropSlots.add(slot);
          }
        }
      }
      if (dropSlots.size) {
        slots = slots.filter((slot) => !dropSlots.has(slot));
      }
    }

    // Floor slab (drop-shaft gap in exit rooms), platforms.
    for (let x = 0; x < CHUNK_W; x++) {
      if (dropSpan && inSpan(x, dropSpan)) continue;
      set(ox + x, oy + 15, biome.gid);
    }
    for (const [px, py, pw] of platforms) {
      for (let x = px; x < px + pw; x++) {
        set(ox + x, oy + py, archetype.accentGid ?? biome.gid);
      }
    }

    const usedInCell = new Set();
    const spawnEnemy = (sx, sy) => {
      // Daily roster theme claims most spawns; the rest stay
      // biome-native so depth identity survives the theme.
      let pool2 = biome.enemies;
      if (theme && theme.roster.enemies.length && rng() < 0.65) {
        pool2 = theme.roster.enemies;
      } else if (rng() < archetype.ecosystemChance) {
        // Archetype ecosystem overlay (Pillar 6): the spire's
        // flyers, the citadel's brutes, etc., over biome natives.
        pool2 = archetype.ecosystem;
      }
      // Placement fairness (Milestone 5): long-range types
      // never spawn where they would snipe a landing/shaft/
      // spawn/finish pocket, and ground snap verbs (anvil/
      // metronome/urchin/trestle/abacus) never perch — their
      // telegraphs are floor shapes. Kite/gimbal (flyers),
      // prism (beam) and plumb (player-locked) may perch.
      const u = dir > 0 ? sx : CHUNK_W - 1 - sx;
      const sensitive = isSpawnCell || isFinishCell
        || (isEntryCell && u < 12) || (isExitCell && u > 11);
      if (sensitive) {
        const safe = pool2.filter((n) => !PROC_LONG_RANGE.has(n));
        if (safe.length) pool2 = safe;
      }
      if (sy < 14) {
        const grounded = pool2.filter((n) =>
          !['spawnAnvil', 'spawnMetronome', 'spawnUrchin',
            'spawnTrestle', 'spawnAbacus', 'spawnSluice',
            'spawnKiln'].includes(n));
        if (grounded.length) pool2 = grounded;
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
    const spawnSpikes = (sx, sy = 14, width = danger.spikeWidth) =>
      add('spawnSpikes', ox + sx, oy + sy,
        [prop('width', 'int', width),
         prop('damage', 'int', danger.spikeDamage)], true);
    for (const [kind, sx, sy, extra] of slots) {
      if (kind === 'E') {
        spawnEnemy(sx, sy);
      } else if (kind === 'X') {
        add(extra, ox + sx, oy + sy - 1);
      } else if (kind === 'T') {
        for (let i = 0; i < 3; i++) {
          // Clamp into the playable interior (2-tile outer
          // shell) and off solid tiles: on edge chunks the
          // third coin could land inside the shell wall.
          let cx = Math.max(2, Math.min(W - 3,
            ox + sx + dir * i * 2));
          const cy = oy + sy;
          if (walls[cy * W + cx]) {
            // Walk back toward the slot anchor for open space.
            let placed = false;
            for (let d = 1; d <= 6 && !placed; d++) {
              for (const cand of [cx - dir * d, cx + dir * d]) {
                if (cand >= 2 && cand <= W - 3
                    && !walls[cy * W + cand]) {
                  cx = cand; placed = true; break;
                }
              }
            }
            if (!placed) continue;
          }
          add('spawnCoin', cx, cy,
            [prop('float', 'bool', true)]);
        }
      } else if (kind === 'H') {
        spawnSpikes(sx, sy, extra?.width ?? danger.spikeWidth);
      } else if (kind === 'S') {
        add('spawnSwitch', ox + sx, oy + sy, [
          prop('link', 'string', extra.link),
          prop('duration', 'int', extra.duration)], true);
      } else if (kind === 'D') {
        add('spawnDoor', ox + sx, oy + sy, [
          prop('link', 'string', extra.link),
          prop('height', 'int', extra.height)], true);
      } else if (kind === 'P') {
        add('spawnPressurePlate', ox + sx, oy + sy, [
          prop('link', 'string', extra.link),
          prop('hold', 'int', extra.hold)], true);
      } else if (kind === 'G') {
        // Bonus loop shard. ProceduralLevel is editorPlaytest,
        // so it never persists to the save; it respawns each
        // entry and pays like a shard pickup (provisional).
        add('spawnShard', ox + sx, oy + sy,
          [prop('id', 'string', extra.id)], true);
      } else if (kind === 'L') {
        // Flicker laser firing down to the floor across the
        // route. Milestone 5 fairness, tightened in
        // Milestones E and C: the safe (off) window never
        // drops below 1600ms (was 1450; baseline deep lasers
        // gave 1000ms), on-time is 1850ms so waiting reads
        // as timing, and phases stagger deterministically by
        // laser index so neighbouring beams never sync into
        // one long wall. Timing it is the test, not tanking it.
        add('spawnLaser', ox + sx, oy + sy, [
          prop('length', 'int', 128),
          prop('index', 'int', ++laserIdx),
          prop('doesFlicker', 'bool', true),
          prop('start', 'int', extra?.start
            ?? (laserIdx * 733) % 3450),
          prop('onTime', 'int', 1850),
          prop('offTime', 'int',
            Math.round(1850 - 250 * danger.depth)),
        ], false, 90);
      } else if (kind === 'C') {
        // Every checkpoint slot spawns, row 0 included
        // (Milestone E cadence: an authored/chunk C slot in
        // the top row used to be silently dropped, stretching
        // the checkpoint gap past the cadence bound).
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
      // Skip when the room already carries a checkpoint
      // slot anywhere in it (Milestone E): a second
      // checkpoint 8 tiles from the first crowded the
      // fairness pass into respawn-camping enemies.
      const near = slots.some(([k]) => k === 'C')
        || objects.some((o) => o.name === 'spawnCheckpoint'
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
        && archetype.biomeBands[row]
          !== archetype.biomeBands[row - 1]) {
      const sign = add('spawnText', ox + ux(4, dir), oy + 4);
      sign.text = { text: biome.name, wrap: true };
    }
    // Main-path signage (Milestone 5): every bend, rest beat
    // and the finale choice is signed in the direction of
    // travel, so the route reads without a minimap. Archetype
    // identity is already carried by palette/ecosystem/spawn
    // sign; these are the flow landmarks.
    const arrow = dir > 0 ? '\u2192' : '\u2190';
    if (isExitCell) {
      const sign = add('spawnText', ox + ux(12, dir), oy + 4);
      sign.text = { text: `DROP \u25bc ${arrow}`, wrap: true };
    }
    if (isEntryCell) {
      const sign = add('spawnText', ox + ux(10, dir), oy + 4);
      sign.text = { text: `CONTINUE ${arrow}`, wrap: true };
    }
    if (isRestCell) {
      const sign = add('spawnText', ox + ux(10, dir), oy + 4);
      sign.text = { text: `REST \u2014 CHECKPOINT ${arrow}`,
        wrap: true };
    }
    if (isFinishCell) {
      const sign = add('spawnText', ox + ux(10, dir), oy + 4);
      sign.text = {
        text: `FINISH ${arrow} THEN OPTIONAL FINALE: `
          + `${finale.name.toUpperCase()} (PORTAL PAST FINISH)`,
        wrap: true,
      };
    }
  }

  // Anti-wall-run baffles: narrow archetypes are taller than
  // wide, so the open shell column beside the side wall would
  // read as a wall-run shaft past multiple slabs (map lint).
  // A baffle tile at each slab row on both shell columns
  // breaks that column; the drop shaft stays 5 tiles wide.
  for (let row = 0; row < rows - 1; row++) {
    const slabY = 2 + row * CHUNK_H + 15;
    const gid = BIOMES[archetype.biomeBands[row]].gid;
    set(2, slabY, gid);
    set(W - 3, slabY, gid);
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

  // --- Optional boss finale annex (Milestone 5) -------------
  // Solid band below the route with a carved 34x32 arena
  // (BossArena geometry: floor-4 side ledges, floor-7 centre
  // ledge, boss 8 tiles over the floor at centre+0 so its
  // arena probe column is clear). Baffle tiles on both inner
  // walls break wall-run columns (lint) without touching the
  // probe row (floor-5). Entry portal past the finish line;
  // annex portal is the return/bail-out. Portal rotation =
  // exit direction at the far end (portal.js): entry portal
  // exits east into the arena, return portal exits back
  // toward the finish line. A checkpoint before the finish
  // makes a finale death replay only the choice, not the row.
  {
    const emberGid = BIOMES[4].gid;
    const ax = Math.max(2, Math.floor((W - 34) / 2));
    const top = routeH;
    const floorTy = top + 34;
    for (let y = top; y < H; y++) {
      for (let x = 0; x < W; x++) set(x, y, emberGid);
    }
    for (let y = top + 2; y < floorTy; y++) {
      for (let x = ax; x < ax + 34; x++) walls[y * W + x] = 0;
    }
    const ledge = (x0, x1, ty) => {
      for (let x = x0; x <= x1; x++) {
        set(x, ty, archetype.accentGid ?? emberGid);
      }
    };
    ledge(ax + 3, ax + 7, floorTy - 4);
    ledge(ax + 26, ax + 30, floorTy - 4);
    ledge(ax + 11, ax + 16, floorTy - 7);
    for (const dy of [10, 18, 26]) {
      set(ax, floorTy - dy, emberGid);
      set(ax + 33, floorTy - dy, emberGid);
    }
    // Boss module (Milestone B): rect spans the annex interior
    // (32x20 tiles, gates just inside the walls, bail portal
    // inside the gates). Boss spawns at the module anchor,
    // centre floor-256px — the old tilemap spawn spot.
    add('spawnCoopModule', ax + 17, floorTy - 11, [
      prop('module', 'string', 'boss'),
      prop('boss', 'string', finale.key),
      prop('finale', 'bool', true),
      prop('link', 'string', ''),
      prop('width', 'int', 32),
      prop('height', 'int', 20),
    ], true);
    const annexSign = add('spawnText', ax + 17, top + 4);
    annexSign.text = {
      text: `OPTIONAL FINALE \u2014 ${finale.name.toUpperCase()}`
        + ' \u00b7 CLEAR = DRAFT PICK (NOT DAILY)'
        + ' \u00b7 PORTAL = BAIL OUT',
      wrap: true,
    };
    add('spawnShard', ax + 29, floorTy - 2,
      [prop('id', 'string',
        `proc-finale-${hashSeed(String(seed)).toString(16)}`)],
      true);
    for (const cx of [ax + 23, ax + 25, ax + 27]) {
      add('spawnCoin', cx, floorTy - 2,
        [prop('float', 'bool', true)]);
    }
    const finishOy = 2 + (rows - 1) * CHUNK_H;
    add('spawnCheckpoint',
      finishCol * CHUNK_W + ux(14, finishDir), finishOy + 13,
      [prop('index', 'int', 0)]);
    add('spawnPortal',
      finishCol * CHUNK_W + ux(22, finishDir), finishOy + 12,
      [prop('index', 'int', 1), prop('otherPortal', 'int', 2),
       prop('color', 'int', 0x818cf8)], true, 90);
    add('spawnPortal', ax + 3, floorTy - 2,
      [prop('index', 'int', 2), prop('otherPortal', 'int', 1),
       prop('color', 'int', 0x818cf8)], true,
      finishDir > 0 ? 270 : 90);
  }

  add('spawnPlayer', spawnTx, 2 + 11);
  add('spawnCheckpoint', startCol * CHUNK_W + ux(6, startDir), 2 + 13,
    [prop('index', 'int', 0)]);
  add('spawnFinishLine', finishTx, 2 + (rows - 1) * CHUNK_H + 13);
  const sign = add('spawnText', startCol * CHUNK_W + ux(3, startDir), 2 + 4);
  sign.text = { text: `${archetype.name.toUpperCase()} — `
    + `PROC ${String(seed).slice(0, 24)}`, wrap: true };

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

// --- Flow solver (Pillar 6) ----------------------------------
// Tile-graph proof over the shipped geometry (not generator
// internals): standable cells (open feet tile, solid below,
// 2 open above = 3-tile corridor, body + headroom) with walk /
// fall / ground-jump edges (rise <= 2, jump reach <= 3 — no
// flap, no wall-run, conservative vs the 144.5px jump). Door
// links are BFS state: a switch/plate cell sets its link bit
// (timed/hold sources only if the door is inside their time
// budget at a conservative 7 tiles/s), door columns block
// edges that cross them below the door top until the bit is
// set. Proves finish/shard/switch/plate reachability, that
// every gate on the route opens, and zero trap/dead-end cells
// (every spawn-reachable cell can still reach the finish with
// doors open — side loops rejoin, nothing is a one-way pocket).
export function solveProcMap(map, { portals = true } = {}) {
  const W = map.width, H = map.height;
  const walls = map.layers.find((l) => l.name === 'walls').data;
  const objects = map.layers.find((l) => l.objects).objects;
  const solid = (x, y) => x < 0 || x >= W || y < 0 || y >= H
    ? 1 : (walls[y * W + x] ? 1 : 0);
  const standable = new Uint8Array(W * H);
  for (let y = 2; y < H - 1; y++) {
    for (let x = 0; x < W; x++) {
      if (!solid(x, y) && solid(x, y + 1)
          && !solid(x, y - 1) && !solid(x, y - 2)) {
        standable[y * W + x] = 1;
      }
    }
  }
  const propsOf = (o) => Object.fromEntries(
    (o.properties || []).map((p) => [p.name, p.value]));
  const tileOf = (o) => [Math.floor(o.x / 32), Math.floor(o.y / 32)];
  const doors = [], sources = [];
  const linkBit = new Map();
  const bitFor = (link) => {
    if (!linkBit.has(link)) linkBit.set(link, 1 << linkBit.size);
    return linkBit.get(link);
  };
  for (const o of objects) {
    const [tx, ty] = tileOf(o);
    const props = propsOf(o);
    if (o.name === 'spawnDoor') {
      doors.push({ tx, ty, height: props.height ?? 4,
        link: props.link, bit: bitFor(props.link) });
    } else if (o.name === 'spawnSwitch'
        || o.name === 'spawnPressurePlate') {
      sources.push({ tx, ty, link: props.link,
        bit: bitFor(props.link), name: o.name,
        budget: o.name === 'spawnSwitch'
          ? (props.duration > 0 ? props.duration : Infinity)
          : (props.hold ?? 0) });
    }
  }
  // A timed/hold source only counts if its door is reachable
  // inside the budget (Manhattan tiles at 7 tiles/s, well under
  // the 250px/s run speed — generous templates pass easily).
  for (const s of sources) {
    s.active = doors.filter((d) => d.link === s.link)
      .every((d) => Math.abs(d.tx - s.tx) + Math.abs(d.ty - s.ty)
        <= s.budget * 7);
  }
  const cellBits = new Map(); // cell idx -> bits set by standing
  for (const s of sources) {
    if (!s.active) continue;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = s.tx + dx, y = s.ty + dy;
        if (x >= 0 && x < W && y >= 0 && y < H
            && standable[y * W + x]) {
          cellBits.set(y * W + x,
            (cellBits.get(y * W + x) ?? 0) | s.bit);
        }
      }
    }
  }
  const doorReq = (x, y, nx, ny) => {
    let req = 0;
    for (const d of doors) {
      const crosses = (x < d.tx && nx >= d.tx)
        || (x > d.tx && nx <= d.tx);
      const inside = nx === d.tx && ny > d.ty - d.height
        && ny <= d.ty;
      if ((crosses && Math.min(y, ny) > d.ty - d.height)
          || inside) req |= d.bit;
    }
    return req;
  };
  // Adjacency: cell idx -> flat [to, reqMask, rise, ...].
  const adj = new Map();
  const radj = new Map();
  const addEdge = (from, to, req, rise) => {
    if (!adj.has(from)) adj.set(from, []);
    adj.get(from).push(to, req, rise);
    if (!radj.has(to)) radj.set(to, []);
    radj.get(to).push(from);
  };
  for (let y = 2; y < H - 1; y++) {
    for (let x = 0; x < W; x++) {
      if (!standable[y * W + x]) continue;
      const from = y * W + x;
      const edge = (nx, ny, rise) => {
        if (nx < 0 || nx >= W || ny < 2 || ny >= H - 1) return;
        if (!standable[ny * W + nx]) return;
        addEdge(from, ny * W + nx, doorReq(x, y, nx, ny), rise);
      };
      for (const dx of [-1, 1]) {
        if (standable[y * W + x + dx]) edge(x + dx, y, 0);
        else {
          // Step off and fall: first standable below in the
          // next column, body column clear on the way down.
          for (let yy = y + 1; yy < H - 1; yy++) {
            if (solid(x + dx, yy)) break;
            if (standable[yy * W + x + dx]) {
              edge(x + dx, yy, 0);
              break;
            }
          }
        }
      }
      // Ground jumps: rise <= 2 (stair rule), reach <= 3.
      if (!solid(x, y - 3)) {
        for (let rise = 1; rise <= 2; rise++) {
          for (let dx = -3; dx <= 3; dx++) {
            if (dx) edge(x + dx, y - rise, rise);
          }
        }
        for (const dx of [-3, -2, 2, 3]) edge(x + dx, y, 0);
      }
    }
  }
  // Portal edges (Milestone 5 finale): standing near a portal
  // reaches standable ground near its pair. This proves the
  // optional finale is reachable AND returnable (annex cells
  // are not traps) while the finish proof below never needs
  // the portal — optionality is the solver's finishReachable
  // on the walking graph, pinned by audit.finale.optional.
  if (portals) {
    const byIndex = new Map();
    for (const o of objects) {
      if (o.name === 'spawnPortal') {
        byIndex.set(propsOf(o).index, o);
      }
    }
    const landNear = (tx, ty) => {
      for (let y = Math.max(2, ty - 2); y < H - 1; y++) {
        for (let x = Math.max(0, tx - 2);
             x <= Math.min(W - 1, tx + 2); x++) {
          if (standable[y * W + x]) return y * W + x;
        }
      }
      return -1;
    };
    for (const o of objects) {
      if (o.name !== 'spawnPortal') continue;
      const other = byIndex.get(propsOf(o).otherPortal);
      if (!other) continue;
      const [ox2, oy2] = tileOf(o);
      const [tx2, ty2] = tileOf(other);
      const land = landNear(tx2, ty2);
      if (land < 0) continue;
      for (let y = oy2 - 3; y <= oy2 + 3; y++) {
        for (let x = ox2 - 3; x <= ox2 + 3; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          if (standable[y * W + x]) {
            addEdge(y * W + x, land, 0, 0);
          }
        }
      }
    }
  }
  const spawn = objects.find((o) => o.name === 'spawnPlayer');
  const finish = objects.find((o) => o.name === 'spawnFinishLine');
  const [sx, sy] = tileOf(spawn);
  const [fx, fy] = tileOf(finish);
  let start = -1;
  outer: for (let y = Math.max(2, sy); y < H - 1; y++) {
    for (let x = Math.max(0, sx - 2); x <= Math.min(W - 1, sx + 2);
         x++) {
      if (standable[y * W + x]) { start = y * W + x; break outer; }
    }
  }
  const nearFinish = (idx) => {
    const x = idx % W, y = Math.floor(idx / W);
    return Math.abs(x - fx) <= 1 && y >= fy - 3 && y <= fy + 1;
  };
  // State BFS over (cell, opened-link mask).
  const nMasks = 1 << linkBit.size;
  const visited = new Uint8Array(W * H * nMasks);
  const stateCell = [], stateMask = [], stateParent = [],
    stateRise = [];
  const queue = [];
  const pushState = (cell, mask, parent, rise) => {
    const key = cell * nMasks + mask;
    if (visited[key]) return -1;
    visited[key] = 1;
    const id = stateCell.length;
    stateCell.push(cell); stateMask.push(mask);
    stateParent.push(parent); stateRise.push(rise);
    queue.push(id);
    return id;
  };
  if (start >= 0) pushState(start, 0, -1, 0);
  const visitedCells = new Set();
  let finishState = -1;
  for (let qi = 0; qi < queue.length; qi++) {
    const id = queue[qi];
    const cell = stateCell[id], mask = stateMask[id];
    visitedCells.add(cell);
    if (finishState < 0 && nearFinish(cell)) finishState = id;
    const bits = cellBits.get(cell) ?? 0;
    if (bits & ~mask) pushState(cell, mask | bits, id, 0);
    const edges = adj.get(cell) ?? [];
    for (let i = 0; i < edges.length; i += 3) {
      const req = edges[i + 1];
      if (req & ~mask) continue;
      pushState(edges[i], mask, id, edges[i + 2]);
    }
  }
  // Trap/dead-end audit with all doors open: forward-reachable
  // cells that cannot reach the finish region in reverse.
  const forward = new Set();
  if (start >= 0) {
    const q = [start]; forward.add(start);
    for (let qi = 0; qi < q.length; qi++) {
      const edges = adj.get(q[qi]) ?? [];
      for (let i = 0; i < edges.length; i += 3) {
        if (!forward.has(edges[i])) {
          forward.add(edges[i]); q.push(edges[i]);
        }
      }
    }
  }
  const canFinish = new Set();
  {
    const q = [];
    for (const idx of forward) {
      if (nearFinish(idx)) { canFinish.add(idx); q.push(idx); }
    }
    for (let qi = 0; qi < q.length; qi++) {
      for (const from of radj.get(q[qi]) ?? []) {
        if (!canFinish.has(from)) {
          canFinish.add(from); q.push(from);
        }
      }
    }
  }
  let trapCells = 0;
  for (const idx of forward) if (!canFinish.has(idx)) trapCells++;
  const objectReachable = (name) => objects
    .filter((o) => o.name === name)
    .every((o) => {
      const [tx, ty] = tileOf(o);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (visitedCells.has((ty + dy) * W + tx + dx)) {
            return true;
          }
        }
      }
      return false;
    });
  let maxRise = 0, pathCells = 0, minHeadroom = 99;
  let pathMaxTileY = 0;
  // Turnaround proof (Milestone E): direction reversals on
  // the shortest spawn->finish path. The serpentine bends
  // once per row edge; anything beyond that is a forced
  // turnaround (switch detour / dead-end backtrack), so the
  // audit can bound it instead of trusting the route shape.
  let pathReversals = 0;
  if (finishState >= 0) {
    const pathX = [];
    for (let id = finishState; id >= 0; id = stateParent[id]) {
      maxRise = Math.max(maxRise, stateRise[id]);
      pathCells++;
      const cell = stateCell[id];
      const x = cell % W, y = Math.floor(cell / W);
      pathX.push(x);
      pathMaxTileY = Math.max(pathMaxTileY, y);
      let head = 0;
      while (head < 4 && !solid(x, y - head)) head++;
      minHeadroom = Math.min(minHeadroom, head);
    }
    pathX.reverse();
    let lastSign = 0;
    for (let i = 1; i < pathX.length; i++) {
      const dx = Math.sign(pathX[i] - pathX[i - 1]);
      if (!dx) continue;
      if (lastSign && dx !== lastSign) pathReversals++;
      lastSign = dx;
    }
  }
  const finishMask = finishState >= 0 ? stateMask[finishState] : 0;
  return {
    finishReachable: finishState >= 0,
    shardReachable: objectReachable('spawnShard'),
    switchesReachable: objectReachable('spawnSwitch'),
    platesReachable: objectReachable('spawnPressurePlate'),
    doors: doors.length,
    links: linkBit.size,
    gatesOpened: [...linkBit.values()]
      .filter((b) => finishMask & b).length,
    trapCells,
    deadEndCells: trapCells,
    reachableCells: forward.size,
    maxRise,
    minHeadroom: finishState >= 0 ? minHeadroom : 0,
    pathCells,
    pathMaxTileY,
    pathReversals,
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
  const { route, dirs, archetype } = procLayout(seed);
  const cols = archetype.cols, rows = archetype.rows;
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
         x <= exit.col * CHUNK_W + b; x++) {
      // Shell-column baffles narrow the shaft by one tile.
      if (x !== 2 && x !== W - 3) expected.push(x);
    }
    if (JSON.stringify(gapCols) === JSON.stringify(expected)) {
      dropAlignments++;
    } else {
      straySlabGaps += gapCols.length;
    }
  }

  const enemyNames = new Set([
    ...BIOMES.flatMap((b) => b.enemies),
    ...PROC_ARCHETYPES.flatMap((a) => a.ecosystem),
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
  let coinsInSolid = 0;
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
    if (o.name === 'spawnCoin' && solid(tx, ty)) coinsInSolid++;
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
        ? ty === oy + 14 || solid(tx, ty + 1)
        : ty + Math.round((props.length ?? 0) / 32) >= oy + 14;
      if (onRoute) hazardsOnRoute++;
      // Platform bypass: solid tiles in the chunk interior over
      // the hazard span (spikes +-2, laser +-1).
      const half = o.name === 'spawnSpikes' ? 2 : 1;
      const bypassTop = o.name === 'spawnSpikes'
        ? Math.min(oy + 12, ty - 3) : oy + 12;
      for (let x = tx - half; x <= tx + half; x++) {
        for (let y = oy + 5; y <= bypassTop; y++) {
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
  let stairMinTread = Infinity;
  for (const c of route) {
    const oy = 2 + c.row * CHUNK_H;
    let tread = 0;
    for (let x = c.col * CHUNK_W; x < (c.col + 1) * CHUNK_W; x++) {
      if (x < 2 || x >= W - 2) continue;
      // Authored stair step: filled rows 13-14 with 3 open
      // rows above — a rise-2 step you stand on, not a blocked
      // corridor. Its tread run is pinned >= 3 by the audit.
      const stepCol = solid(x, oy + 13) && solid(x, oy + 14)
        && !solid(x, oy + 12) && !solid(x, oy + 11)
        && !solid(x, oy + 10);
      if (stepCol) { tread++; continue; }
      if (tread) {
        stairMinTread = Math.min(stairMinTread, tread);
        tread = 0;
      }
      for (let y = oy + 12; y <= oy + 14; y++) {
        if (solid(x, y)) corridorBlocked++;
      }
    }
    if (tread) stairMinTread = Math.min(stairMinTread, tread);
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
      hazards: 0, types: new Set(), dualLineCells: 0,
      restCells: 0 };
  }
  let dualLineCells = 0, dualLineEligible = 0;
  const allTypes = new Set();
  // Rest rooms are signed in the shipped map (Milestone 5).
  const restOrders = new Set();
  const signCounts = { rest: 0, drop: 0, continue: 0,
    finale: 0, biome: 0 };
  for (const o of objects) {
    if (o.name !== 'spawnText') continue;
    const text = o.text?.text ?? '';
    const { col, row } = cellOf(o);
    const cell = route.find((c) => c.row === row && c.col === col);
    if (text.startsWith('REST')) {
      signCounts.rest++;
      if (cell && o.y < (rows * CHUNK_H + 6) * 32) {
        restOrders.add(cell.order);
      }
    } else if (text.startsWith('DROP')) signCounts.drop++;
    else if (text.startsWith('CONTINUE')) signCounts.continue++;
    else if (text.includes('FINALE')) signCounts.finale++;
    else signCounts.biome++;
  }
  for (const cell of perCell.values()) {
    const c = cell.routeCell;
    const agg = stages[cell.stage];
    agg.cells++;
    if (restOrders.has(c.order)) agg.restCells++;
    agg.enemies += cell.enemy;
    agg.hazards += cell.hazard;
    if (cell.hazard > 0) agg.hazardCells++;
    for (const t of cell.types) { agg.types.add(t); allTypes.add(t); }
    const eligible = c.order > 0
      && c.order < route.length - 1
      && !restOrders.has(c.order);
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
    const dual = covered.length >= 8
      && (covered[covered.length - 1] >= 14
        || (c.type === 2 && covered[covered.length - 1] >= 10))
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
  // Pillar 6 metrics: set-piece wiring + solver proof + loops
  // (a loop room carries walkway spikes above the floor line).
  const countName = (name) =>
    objects.filter((o) => o.name === name).length;
  const linkOf = (o) => (o.properties || [])
    .find((pr) => pr.name === 'link')?.value;
  const sourceLinks = new Set(objects
    .filter((o) => o.name === 'spawnSwitch'
      || o.name === 'spawnPressurePlate').map(linkOf));
  const loopRoomKeys = new Set();
  for (const o of objects) {
    if (o.name !== 'spawnSpikes') continue;
    const { ty, col, row } = cellOf(o);
    if (ty < 2 + row * CHUNK_H + 14) loopRoomKeys.add(`${row},${col}`);
  }
  const solver = solveProcMap(map);

  // --- Milestone 5 quality audit ------------------------------
  const routeH = rows * CHUNK_H + 6;
  const propsOf = (o) => Object.fromEntries(
    (o.properties || []).map((pr) => [pr.name, pr.value]));
  const progOfObj = (o) => {
    const { tx, col, row } = cellOf(o);
    const cell = route.find((c) => c.row === row && c.col === col);
    const lx = tx - col * CHUNK_W;
    const u = cell.dir > 0 ? lx : CHUNK_W - 1 - lx;
    return { cell, u, prog: cell.order * CHUNK_W + u, tx,
      ty: Math.floor(o.y / 32) };
  };
  // Pacing beats: rest rooms + longest high-intensity run
  // (enemy>=2 or hazard) without a rest/low room.
  const orderedCells = [...perCell.values()]
    .sort((a, b) => a.routeCell.order - b.routeCell.order);
  let maxHighRun = 0, highRun = 0;
  for (const cell of orderedCells) {
    const high = !restOrders.has(cell.routeCell.order)
      && (cell.enemy >= 2 || cell.hazard > 0);
    highRun = high ? highRun + 1 : 0;
    maxHighRun = Math.max(maxHighRun, highRun);
  }
  const restCellsClean = orderedCells
    .filter((c) => restOrders.has(c.routeCell.order))
    .every((c) => c.enemy === 0 && c.hazard === 0);
  // Hazard fairness from shipped objects.
  const floorHazards = objects
    .filter((o) => (o.name === 'spawnSpikes'
      || o.name === 'spawnLaser')
      && Math.floor(o.y / 32) < routeH)
    .map((o) => {
      const at = progOfObj(o);
      const oy = 2 + at.cell.row * CHUNK_H;
      return { o, ...at,
        floor: o.name === 'spawnLaser' || at.ty >= oy + 14,
        width: o.name === 'spawnLaser' ? 1
          : (propsOf(o).width ?? 1) };
    })
    .filter((h) => h.floor)
    .sort((a, b) => a.prog - b.prog);
  let minHazardGap = Infinity, hazardGapViolations = 0;
  for (let i = 1; i < floorHazards.length; i++) {
    if (floorHazards[i].cell.row
        !== floorHazards[i - 1].cell.row) continue;
    const gap = floorHazards[i].prog - floorHazards[i - 1].prog
      - (floorHazards[i].width + floorHazards[i - 1].width) / 2;
    minHazardGap = Math.min(minHazardGap, gap);
    if (gap < 3) hazardGapViolations++;
  }
  let hazardPocketViolations = 0;
  for (const h of floorHazards) {
    if ((h.cell.type === 3 && h.u < 11)
        || (h.cell.order === 0 && h.u < 11)
        || (h.cell.type === 2 && h.u > 12)
        || (h.cell.order === route.length - 1 && h.u > 11)) {
      hazardPocketViolations++;
    }
  }
  const checkpointProgs = objects
    .filter((o) => o.name === 'spawnCheckpoint')
    .map((o) => progOfObj(o));
  let hazardCheckpointViolations = 0;
  for (const h of floorHazards) {
    if (checkpointProgs.some((c) => c.cell.row === h.cell.row
        && Math.abs(c.prog - h.prog) < 4)) {
      hazardCheckpointViolations++;
    }
  }
  const routeEnemies = objects
    .filter((o) => enemyNames.has(o.name)
      && Math.floor(o.y / 32) < routeH)
    .map((o) => ({ o, ...progOfObj(o) }));
  let enemyHazardViolations = 0;
  for (const e of routeEnemies) {
    const oy = 2 + e.cell.row * CHUNK_H;
    if (e.ty < oy + 13) continue; // perch/flyer, not floor
    if (floorHazards.some((h) => {
      if (h.cell.row !== e.cell.row) return false;
      const d = e.prog - h.prog;
      return Math.abs(d) <= h.width / 2
        || (d > h.width / 2 && d < h.width / 2 + 2);
    })) enemyHazardViolations++;
  }
  // Milestone E flow metrics: rest cadence, checkpoint
  // cadence, enemy separation / checkpoint distance in
  // generated (non-authored, non-rest) rooms — authored
  // set-pieces keep their hand-tuned spacing and are
  // excluded, exactly as the generator guardrails scope.
  const authoredOrders = new Set(
    planAuthoredRooms(archetype, route).keys());
  const restSorted = [...restOrders].sort((a, b) => a - b);
  const restSegs = restSorted.length ? [
    restSorted[0],
    ...restSorted.slice(1).map((o, i) => o - restSorted[i] - 1),
    route.length - 1 - restSorted[restSorted.length - 1],
  ] : [route.length];
  const restGapMax = Math.max(...restSegs);
  const cpProgsSorted = checkpointProgs
    .map((c) => c.prog).sort((a, b) => a - b);
  let checkpointGapMaxTiles = 0;
  for (let i = 1; i < cpProgsSorted.length; i++) {
    checkpointGapMaxTiles = Math.max(checkpointGapMaxTiles,
      cpProgsSorted[i] - cpProgsSorted[i - 1]);
  }
  const floorRouteEnemies = routeEnemies
    .filter((e) => e.ty >= 2 + e.cell.row * CHUNK_H + 13)
    .sort((a, b) => a.prog - b.prog);
  let enemySeparationViolations = 0;
  let minEnemySep = Infinity;
  for (let i = 1; i < floorRouteEnemies.length; i++) {
    const a = floorRouteEnemies[i - 1];
    const b = floorRouteEnemies[i];
    if (a.cell.row !== b.cell.row) continue;
    if (authoredOrders.has(b.cell.order)
        || restOrders.has(b.cell.order)) continue;
    minEnemySep = Math.min(minEnemySep, b.prog - a.prog);
    if (b.prog - a.prog < 3) enemySeparationViolations++;
  }
  let enemyCheckpointViolations = 0;
  for (const e of floorRouteEnemies) {
    if (authoredOrders.has(e.cell.order)
        || restOrders.has(e.cell.order)) continue;
    if (checkpointProgs.some((c) => c.cell.row === e.cell.row
        && Math.abs(c.prog - e.prog) < 3)) {
      enemyCheckpointViolations++;
    }
  }
  const lasers = objects.filter((o) => o.name === 'spawnLaser');
  const laserMinOff = lasers.length ? Math.min(
    ...lasers.map((o) => propsOf(o).offTime ?? 0)) : Infinity;
  const laserMaxOn = lasers.length ? Math.max(
    ...lasers.map((o) => propsOf(o).onTime ?? 0)) : 0;
  // Enemy placement LOS / on-screen audit. Route floor points
  // every tile; LOS sampled against solid tiles (the same
  // walls-block-sight rule as combatFeel.js).
  const losClear = (x0, y0, x1, y1) => {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.floor(dist / 8));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (t * dist < 16 || (1 - t) * dist < 16) continue;
      const tx = Math.floor((x0 + (x1 - x0) * t) / 32);
      const ty = Math.floor((y0 + (y1 - y0) * t) / 32);
      if (tx < 0 || ty < 0 || tx >= W || ty >= map.height
          || solid(tx, ty)) return false;
    }
    return true;
  };
  const routePoints = [];
  for (const c of route) {
    const oy = 2 + c.row * CHUNK_H;
    for (let u = 0; u < CHUNK_W; u++) {
      const tx = c.col * CHUNK_W + ux(u, c.dir);
      routePoints.push({ prog: c.order * CHUNK_W + u,
        row: c.row, x: tx * 32 + 16, y: (oy + 13) * 32 + 16 });
    }
  }
  // Standable cells (solver definition) in the route area:
  // the places a player can actually stand and fight from,
  // floor line and upper dual line alike.
  const standablePts = [];
  for (let y = 2; y < routeH - 1; y++) {
    for (let x = 0; x < W; x++) {
      if (!solid(x, y) && solid(x, y + 1)
          && !solid(x, y - 1) && !solid(x, y - 2)) {
        const col = Math.min(cols - 1, Math.floor(x / CHUNK_W));
        const row = Math.min(rows - 1, Math.max(0,
          Math.floor((y - 2) / CHUNK_H)));
        const cell = route.find(
          (c) => c.row === row && c.col === col);
        const lx = x - col * CHUNK_W;
        const u = cell.dir > 0 ? lx : CHUNK_W - 1 - lx;
        standablePts.push({ x: x * 32 + 16, y: y * 32 + 16,
          row, prog: cell.order * CHUNK_W + u });
      }
    }
  }
  let enemiesInCover = 0, crossRowAggro = 0;
  let longRangeInPocket = 0;
  let maxFirstSightPx = 0;
  // Milestone C true first sight: walking the approach in
  // route order, the distance at which the enemy first
  // becomes visible. The nearest-LOS metric above proves a
  // fight CAN start on screen; this proves it does not
  // start point-blank around a corner (no LOS until the
  // player is already inside 160px).
  let minFirstSightPx = Infinity;
  let pointBlankSight = 0;
  const pointBlankList = [];
  const newEnemyCounts = {};
  for (const e of routeEnemies) {
    if (['spawnKite', 'spawnAnvil', 'spawnMetronome',
      'spawnPrism', 'spawnUrchin', 'spawnGimbal', 'spawnPlumb',
      'spawnTrestle', 'spawnAbacus', 'spawnPennant',
      'spawnSluice', 'spawnTrowel', 'spawnKiln'].includes(e.o.name)) {
      newEnemyCounts[e.o.name] =
        (newEnemyCounts[e.o.name] ?? 0) + 1;
    }
    if (PROC_LONG_RANGE.has(e.o.name)
        && (e.cell.order === 0
          || e.cell.order === route.length - 1
          || (e.cell.type === 3 && e.u < 12)
          || (e.cell.type === 2 && e.u > 11))) {
      longRangeInPocket++;
    }
    const ex = e.o.x + 16, ey = e.o.y + 16;
    // On-screen fight proof (Milestone E): every route
    // enemy must be visible (LOS, walls block sight) from
    // some standable cell inside the aggro cap — the fight
    // starts on screen, never through a wall. The old
    // floor-line-only check counted every perch enemy as
    // "in cover" (its own platform blocks floor LOS) even
    // though the upper line sees it plainly; standable
    // cells are the honest set. firstSight = nearest such
    // cell, bounded by the cap by construction.
    // Approach cells only: same row, earlier on the route,
    // at least 2 tiles away (standing on the enemy does not
    // count as seeing it coming).
    const near = standablePts
      .filter((pt) => pt.row === e.cell.row && pt.prog < e.prog)
      .map((pt) => ({ pt,
        d: Math.hypot(pt.x - ex, pt.y - ey) }))
      .filter(({ d }) => d >= 64 && d <= PROC_AGGRO_CAP_PX)
      .sort((a, b) => a.d - b.d);
    const sight = near.find(({ pt }) =>
      losClear(pt.x, pt.y, ex, ey));
    if (!sight) enemiesInCover++;
    else maxFirstSightPx = Math.max(maxFirstSightPx, sight.d);
    const approach = standablePts
      .filter((pt) => pt.row === e.cell.row
        && pt.prog < e.prog && pt.prog >= e.prog - 24)
      .sort((a, b) => a.prog - b.prog);
    let firstSight = null;
    for (const pt of approach) {
      if (losClear(pt.x, pt.y, ex, ey)) {
        firstSight = Math.hypot(pt.x - ex, pt.y - ey);
        break;
      }
    }
    if (firstSight !== null) {
      minFirstSightPx = Math.min(minFirstSightPx, firstSight);
      if (firstSight < 160) {
        pointBlankSight++;
        pointBlankList.push({ name: e.o.name,
          order: e.cell.order, type: e.cell.type, u: e.u,
          px: Math.round(firstSight) });
      }
    }
    const prevRow = route.filter((c) => c.row === e.cell.row - 1);
    const eyCross = e.o.y + 32;
    const cross = prevRow.length ? routePoints
      .slice(prevRow[0].order * CHUNK_W,
        (prevRow[prevRow.length - 1].order + 1) * CHUNK_W)
      .filter((pt) =>
        Math.hypot(pt.x - ex, pt.y - eyCross) <= PROC_AGGRO_CAP_PX)
      : [];
    if (cross.some((pt) => losClear(pt.x, pt.y, ex, eyCross))) {
      crossRowAggro++;
    }
  }
  // Finale audit: boss, annex geometry (boss arena probe),
  // portal pair past the finish, optionality proof.
  const finaleDef = finaleForSeed(seed);
  // Finale boss is a boss module object (Milestone B); the
  // audit reads its boss prop back to the roster spawn name.
  const bossObj = objects.find((o) =>
    o.name === 'spawnCoopModule' && propsOf(o).finale);
  const finaleBossSpawn = FINALE_BOSSES.find(
    (b) => b.key === propsOf(bossObj ?? {}).boss)?.spawn ?? null;
  const portals = objects.filter((o) => o.name === 'spawnPortal');
  const portalPairLinked = portals.length === 2
    && propsOf(portals[0]).otherPortal === propsOf(portals[1]).index
    && propsOf(portals[1]).otherPortal === propsOf(portals[0]).index;
  let finaleGeom = null;
  if (bossObj) {
    const bx = Math.floor(bossObj.x / 32);
    const by = Math.floor(bossObj.y / 32);
    let floorTy = by;
    while (floorTy < map.height && !solid(bx, floorTy)) floorTy++;
    const probeY = floorTy - 5;
    let left = bx;
    while (left > 0 && !solid(left - 1, probeY)) left--;
    let right = bx;
    while (right < W - 1 && !solid(right + 1, probeY)) right++;
    let ceilTy = by;
    while (ceilTy > 0 && !solid(bx, ceilTy - 1)) ceilTy--;
    finaleGeom = { interiorW: right - left + 1,
      interiorH: floorTy - ceilTy, floorTy, left, right };
  }
  const entryPortal = portals.find((o) =>
    Math.floor(o.y / 32) < routeH);
  const annexPortal = portals.find((o) =>
    Math.floor(o.y / 32) >= routeH);
  const finaleAudit = {
    boss: finaleBossSpawn,
    bossName: finaleDef.name,
    bossMatchesSeed: finaleBossSpawn === finaleDef.spawn,
    module: !!bossObj
      && propsOf(bossObj).module === 'boss',
    excluded: FINALE_EXCLUDED.map((b) => b.spawn),
    portalPairLinked,
    portalPastFinish: !!entryPortal && !!finish
      && progOfObj(entryPortal).prog > progOfObj(finish).prog,
    returnPortalInAnnex: !!annexPortal,
    interiorW: finaleGeom?.interiorW ?? 0,
    interiorH: finaleGeom?.interiorH ?? 0,
    // Shortest solver path staying in the route proves the
    // finish never needs the finale portal; fall back to a
    // portal-free solve if it ever detoured through the annex.
    optional: solver.pathMaxTileY < routeH
      || solveProcMap(map, { portals: false }).finishReachable,
    reachable: solver.shardReachable && solver.trapCells === 0,
    rewardShard: objects.some((o) => o.name === 'spawnShard'
      && Math.floor(o.y / 32) >= routeH),
    rewardCoins: objects.filter((o) => o.name === 'spawnCoin'
      && Math.floor(o.y / 32) >= routeH).length,
  };
  const totalEnemies = routeEnemies.length + (bossObj ? 1 : 0);

  return {
    archetype: { id: archetype.id, name: archetype.name,
      cols, rows },
    setPieces: {
      switches: countName('spawnSwitch'),
      doors: countName('spawnDoor'),
      plates: countName('spawnPressurePlate'),
      shards: objects.filter((o) => o.name === 'spawnShard'
        && !String((o.properties || [])
          .find((pr) => pr.name === 'id')?.value ?? '')
          .startsWith('proc-finale-')).length,
      timedSwitches: objects.filter((o) =>
        o.name === 'spawnSwitch'
        && (o.properties || []).find((pr) =>
          pr.name === 'duration')?.value > 0).length,
      linksMatched: objects.filter((o) =>
        o.name === 'spawnDoor')
        .every((o) => sourceLinks.has(linkOf(o))),
    },
    loopRooms: loopRoomKeys.size,
    stairMinTread: stairMinTread === Infinity ? 0 : stairMinTread,
    solver,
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
    coinsInSolid,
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
    // Milestone 5 quality metrics.
    restRooms: restOrders.size,
    restOrders: [...restOrders].sort((a, b) => a - b),
    restCellsClean,
    maxHighRun,
    restGapMax,
    checkpointGapMaxTiles,
    signCounts,
    hazardFairness: {
      floorHazards: floorHazards.length,
      minGap: minHazardGap === Infinity ? 99 : minHazardGap,
      gapViolations: hazardGapViolations,
      pocketViolations: hazardPocketViolations,
      checkpointViolations: hazardCheckpointViolations,
      enemyViolations: enemyHazardViolations,
      laserMinOff, laserMaxOn,
    },
    enemyPlacement: {
      totalEnemies,
      newEnemyCounts,
      enemiesInCover,
      maxFirstSightPx: Math.round(maxFirstSightPx),
      minFirstSightPx: minFirstSightPx === Infinity
        ? 999 : Math.round(minFirstSightPx),
      pointBlankSight,
      pointBlankList,
      crossRowAggro,
      longRangeInPocket,
      separationViolations: enemySeparationViolations,
      minEnemySep: minEnemySep === Infinity ? 99 : minEnemySep,
      checkpointViolations: enemyCheckpointViolations,
      aggroCapPx: PROC_AGGRO_CAP_PX,
      maxEffectiveRange: Math.min(PROC_AGGRO_CAP_PX,
        Math.max(0, ...routeEnemies.map((e) =>
          PROC_ENEMY_RANGES[e.o.name] ?? 450))),
    },
    finale: finaleAudit,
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

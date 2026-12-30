import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";
import { formatTenthsMs } from "../things/timeFormat.js";
import { activateModal, closeModalById } from "../domStuff/domPanels.js";
import { seedRng, dailyDateKey } from "../things/procgen.js";
import { WEAPON_DEFS } from "../weapons/weaponDefs.js";
import { RELICS, RELIC_EQUIP_MAX, ownsRelic, isRelicEquipped,
    toggleRelicEquip, equippedRelics, grantRelicForFlag }
    from "../things/relics.js";
import { synergyCallouts } from "../things/loadoutSynergy.js";
import { ARENA_MODIFIERS, arenaModKey, arenaTeleRateMult,
    normalizeArenaMods, migrateArenaModBestKey, arenaDuoOffset,
    arenaModUnlocked, arenaModGoldRequired, filterUnlockedMods }
    from "../things/arenaMods.js";
import { openBestiary } from "../domStuff/bestiaryPanel.js";
import { waveComposition, recordWaveBest, WAVE_MAX_CONCURRENT,
    waveKind, masteryBadges, masterySummary, recordWaveDraft }
    from "../things/bestiary.js";
import { WAVE_PERK_BY_KEY, applyPerkPick,
    sanitizePerkCounts, perkTurretPeriodMs, perkTurretDamage,
    PERK_TURRET_RADIUS, PERK_TURRET_TELE_MS }
    from "../things/waveDraft.js";
import { grantWaveShield } from "../things/wavePerkRuntime.js";
import { waveDraftHand, applyRunDraftPick, sanitizeRunRelics,
    runDraftCardDef, isRunRelicCard } from "../things/runDraft.js";
import { showDraftPanel, hideDraftPanel }
    from "../domStuff/draftPanel.js";
import { hasLineOfSight } from "../things/combatFeel.js";
import { playCombatCue } from "../things/combatAudio.js";
import { loadTouchSettings } from "../domStuff/TouchControls.js";
import TrainingDummy from "../things/trainingDummy.js";
import { PbGhostSession, pbGhostEnabled, setPbGhostEnabled }
    from "../things/pbGhost.js";
import { TimeTrialRecorder, TimeTrialGhost }
    from "../things/timeTrialGhost.js";
import { COOP_ENCOUNTERS, COOP_BY_KEY, createCoopState,
    tickCoop, setScaled, coopSnapshot, sanitizeCoopSnapshot }
    from "../things/coopEncounters.js";

// BOSS ARENA / BOSS RUSH (Part 2; Arena 2.0). One generic arena
// reusing the existing boss classes through SpawnManager, entered
// from the hub's BOSS ARENA portal (west hall). Practice: pick any
// of the thirty-three, fight it alone (or tag-team duo), menu returns
// on the kill. Gauntlet: the same thirty-three in order against a
// running timer, local best saved. The Clockwright + Lamplighter
// joined as bosses eight and nine (old seven-boss best archived
// as bossRushBest7Ms/bossRushMedal7); the Tollkeeper +
// Mirrorwright + Gatewright joined as ten, eleven and twelve
// (nine-boss best archived as bossRushBest9Ms/Medal9); six
// crazy bosses (Checkerboard King..Examiner) joined Dec 24 as
// thirteen..eighteen, twelve-boss best archived likewise
// (bossRushBest12Ms/Medal12), never silently compared.
// Cartographer/Archivist/Prismarch joined as nineteen..
// twenty-one, eighteen-boss best archived likewise
// (bossRushBest18Ms/Medal18); Harrow/Sievewright/Anchorwright
// joined as twenty-two..twenty-four, twenty-one-boss best
// archived likewise (bossRushBest21Ms/Medal21);
// Turnstile/Combwright/Aureole joined as twenty-five..
// thirty-three, twenty-four-boss best archived likewise
// (bossRushBest24Ms/Medal24).
// Arena 2.0 additions: Phase Practice (jump straight into Phase
// 2/3), opt-in challenge modifiers with separate PBs/medals, and
// a post-fight breakdown card. See arenaMods.js for modifier
// terms (no movement/physics modifiers, ever).
// Arena 3.0 co-op/gauntlet: stacked dual HP bars in Tag-Team
// Duo, host-authoritative breakdown/wave-best sync to guests
// (guests see the card and record their own local PB from the
// host's splits), a Ready-Up gate on Rush/gauntlet/Duo launches
// in co-op (solo launches immediately, as before), FASTER
// TELEGRAPHS renamed OVERCLOCKED (rateMult speeds sweeps and
// swings too — see arenaMods.js; old PB keys migrate), and a
// Custom Gauntlet builder (pick 3-5) plus a seeded daily
// Random 5, both with per-signature PBs and HP-scaled medals.
//
// Policies (provisional, flagged for Evan/Yaya):
//   * Loadout as-is: relics work (campaign-wide by design),
//     World 6/7 weapon mods stay inert outside their worlds.
//     The gauntlet best is a local personal best, not a board,
//     so loadout differences only compete with yourself.
//   * Pillar 2 exception, provisional (flagged for Evan): the
//     four trigger relics have no world boss, so Arena/Wave
//     milestones grant them (wave 5/10, rush clear, rush
//     silver+) via grantMilestoneRelic. Everything else below
//     still holds.
//   * No rewards and no death penalty in here: bounty/card/loot
//     are suppressed (scene.bossArena guards in _baseEnemy), and
//     money + entry health are snapshotted and restored on every
//     scene shutdown, so a practice death cannot wipe Source the
//     way Player.Died does in the campaign, and entering cannot
//     farm a heal. Gauntlet best (flags.bossRushBestMs) is the
//     one thing that persists out.
//   * Bosses always spawn in normal mode (never rematch-hard),
//     so practice and gauntlet times are comparable run to run.
//   * Full heal on entry and between gauntlet bosses; the timer
//     is the challenge. Death restarts the scene, respawns the
//     current boss, and the gauntlet clock keeps running.
//   * Multiplayer: host-authoritative like everywhere else. The
//     host picks; guests get the boss as a puppet with synced
//     telegraph constructs and cannot start a competing fight.
//   * Wave Survival (Wave 2.0): endless escalating mixed
//     waves from the full enemy roster; mini-boss (Bombardier)
//     every 3rd wave with escort from wave 9, Arena boss every
//     5th, DUO bosses on boss waves from wave 10 (15/30 are
//     duo waves, mini-boss skips them). Full heal between
//     waves, PB = highest wave cleared (flags.bestiary.
//     waveBest). Standard terms only — phase/modifiers do not
//     apply (modifier-free rule kept); instead, between waves
//     the host takes a 3-card Draft Pick of temporary combat
//     perks (waveDraft.js: no movement/physics perks, stack-
//     capped, party-wide in co-op — guests see the draft and
//     the pick syncs; decoy turret damage is host-authoritative
//     with a guest visual mirror). Perks expire on run end and
//     on host death (guest death does not expire the party's
//     perks — host-authoritative expiry, flagged provisional).
//     Host spawns; guests puppet through the normal enemy sync
//     and their menu follows the fight. Death restarts the
//     current wave (gauntlet precedent: the run survives, the
//     wave retries — perkless, after a host death).
//     Co-op Ready-Up (Arena 3.0) gates Rush/gauntlet/Duo
//     launches when another player is in the arena: the host's
//     pick becomes a pending launch (host ready), the guest
//     readies up, then it launches. Pending expires after 60s,
//     the host can cancel, a guest leaving clears it, and solo
//     is unaffected. Single practice + Wave stay host-immediate
//     (flagged).
//   * Training dummy (provisional, flagged for Evan): a
//     labelled DPS-meter target in the lobby's east corner for
//     live-testing weapons/synergies/relics between runs. It
//     is local-only (never spawned through SpawnManager, no
//     netId/sync, each client builds its own), armed only
//     while no run/guestRun is live, and hitting it can never
//     touch PBs, medals, milestones, bestiary, money, or
//     hits-landed — see trainingDummy.js / dpsMeter.js.
//   * PB ghost replay (provisional, flagged for Evan): the
//     best run's positions race you as a translucent,
//     visual-only shadow (no body, no netId, no wire — each
//     client records/races its own, guests included). Keyed
//     exactly like the PBs (practice boss/phase/mods,
//     gauntlet variant/signature/date/mods; standard rush and
//     daily rush carry their PBs in flags, so their ghost
//     keys spell the standard terms out). Only a PB-beating
//     clear replaces the stored ghost; partial/death-abandoned
//     and slower clears never overwrite. Wave Survival has
//     no ghost (its PB is a wave count, not a time). Toggle
//     in the arena menu, persisted; recording continues
//     while hidden. See pbGhost.js.
//   * Co-op encounters (Milestone 3, provisional): four
//     split-role objective fights (Twin Bells split targets,
//     Crossfire Plates simultaneous plates, Lantern Escort
//     escort+guard, Divided Choir conduits+shielded boss) in
//     the arena menu. Co-op launches are Ready-Up gated like
//     Duo; solo launches the scaled variant immediately (never
//     hard-locked). Host ticks the pure state machine
//     (coopEncounters.js) and syncs a sanitized snapshot ~4Hz;
//     guests render the same HUD/markers/timers over enemy
//     puppets. Partner leaving flips the run to scaled solo
//     live; host leaving lets the guest adopt the encounter
//     from the last snapshot (scaled if alone) instead of
//     soft-locking. Downed/revive/bleed values unchanged —
//     a downed player simply stops holding plates/ring.
//     PBs are separate co-op vs scaled-solo tracks. Encounter
//     types are exposed for editor templates (Milestone 4)
//     via COOP_EDITOR_TEMPLATES; Wave/procgen cadence is
//     deliberately untouched.
//   * Medals + Daily Rush (provisional, Evan may drop): medal
//     thresholds on any gauntlet clear, best medal persisted;
//     Daily Rush is the same thirty-three in a seeded per-UTC-day order
//     (deterministic like the Daily Map, no server), local best
//     for today only. Same arena policy (relics on, mods inert,
//     no loot) for both variants.
const TILEMAP_KEY = 'bossArenaMap';
const BOSS_X = 1024, BOSS_Y = 896; // tile (32,28), clear probe column
// Training dummy: lobby east corner, feet on the lobby floor
// (floor top y=1152, sprite 104 tall), west of the divider
// (x=448) with the doorway route clear — and it has no player
// collider anyway, so the lobby->arena walk passes through it.
const DUMMY_X = 400, DUMMY_Y = 1100;
export const ARENA_BOSSES = [
    { key: 'boss9', method: 'spawnBoss9', label: 'THE SNIPER', hp: 380 },
    { key: 'boss14', method: 'spawnBoss14', label: 'THE COUNTERWEIGHT', hp: 420 },
    { key: 'boss15', method: 'spawnBoss15', label: 'THE FLOODWARDEN', hp: 440 },
    { key: 'boss16', method: 'spawnBoss16', label: 'THE BELLWRIGHT', hp: 460 },
    { key: 'boss17', method: 'spawnBoss17', label: 'THE ORRERY', hp: 480 },
    { key: 'boss18', method: 'spawnBoss18', label: 'THE LOOMWEAVER', hp: 500 },
    { key: 'boss19', method: 'spawnBoss19', label: 'THE GLASSWRIGHT', hp: 520 },
    { key: 'boss20', method: 'spawnBoss20', label: 'THE CLOCKWRIGHT', hp: 540 },
    { key: 'boss21', method: 'spawnBoss21', label: 'THE LAMPLIGHTER', hp: 560 },
    { key: 'boss22', method: 'spawnBoss22', label: 'THE TOLLKEEPER', hp: 540 },
    { key: 'boss23', method: 'spawnBoss23', label: 'THE MIRRORWRIGHT', hp: 560 },
    { key: 'boss24', method: 'spawnBoss24', label: 'THE GATEWRIGHT', hp: 580 },
    { key: 'boss25', method: 'spawnBoss25', label: 'THE CHECKERBOARD KING', hp: 560 },
    { key: 'boss26', method: 'spawnBoss26', label: 'THE MOONKEEPER', hp: 580 },
    { key: 'boss27', method: 'spawnBoss27', label: 'THE CAROUSELLE', hp: 600 },
    { key: 'boss28', method: 'spawnBoss28', label: 'THE FURNACE HEART', hp: 620 },
    { key: 'boss29', method: 'spawnBoss29', label: 'THE STARWEAVER', hp: 640 },
    { key: 'boss30', method: 'spawnBoss30', label: 'THE EXAMINER', hp: 660 },
    { key: 'boss31', method: 'spawnBoss31', label: 'THE CARTOGRAPHER', hp: 680 },
    { key: 'boss32', method: 'spawnBoss32', label: 'THE ARCHIVIST', hp: 700 },
    { key: 'boss33', method: 'spawnBoss33', label: 'THE PRISMARCH', hp: 720 },
    { key: 'boss34', method: 'spawnBoss34', label: 'THE HARROW', hp: 740 },
    { key: 'boss35', method: 'spawnBoss35', label: 'THE SIEVEWRIGHT', hp: 760 },
    { key: 'boss36', method: 'spawnBoss36', label: 'THE ANCHORWRIGHT', hp: 780 },
    { key: 'boss37', method: 'spawnBoss37', label: 'THE TURNSTILE', hp: 800 },
    { key: 'boss38', method: 'spawnBoss38', label: 'THE COMBWRIGHT', hp: 820 },
    { key: 'boss39', method: 'spawnBoss39', label: 'THE AUREOLE', hp: 840 },
    { key: 'boss40', method: 'spawnBoss40', label: 'THE SUNDIAL', hp: 860 },
    { key: 'boss41', method: 'spawnBoss41', label: 'THE TIDEGATE', hp: 880 },
    { key: 'boss42', method: 'spawnBoss42', label: 'THE FOUNDRY', hp: 900 },
    { key: 'boss43', method: 'spawnBoss43', label: 'THE MERIDIAN', hp: 920 },
    { key: 'boss44', method: 'spawnBoss44', label: 'THE GREENHOUSE', hp: 940 },
    { key: 'boss45', method: 'spawnBoss45', label: 'THE OBSERVATORY', hp: 960 },
];

// Medal thresholds (PROVISIONAL — flagged for Evan).
// Thirty-three-boss roster HP sums to 21940 (thirty-boss
// 19120 + 920+940+960); thresholds scale the thirty-boss
// 23:42/35:28/53:18 by that HP ratio: gold 27:12,
// silver 40:41, bronze 61:09. Retune from real clears.
export const RUSH_MEDALS = [
    { key: 'gold', label: 'GOLD', maxMs: 1632187 },
    { key: 'silver', label: 'SILVER', maxMs: 2441624 },
    { key: 'bronze', label: 'BRONZE', maxMs: 3669092 },
];
export function medalForMs(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return null;
    return RUSH_MEDALS.find((m) => ms <= m.maxMs) ?? null;
}

// Custom/Random gauntlet medals (PROVISIONAL): the thirty-three-boss
// thresholds scaled by the playlist's share of the full roster
// HP (21940). A 3-boss playlist of light bosses gets a tight
// clock; five heavies get a loose one. Retune from real clears.
export const ROSTER_HP = ARENA_BOSSES.reduce((a, b) => a + b.hp, 0);
export function playlistHp(order) {
    return (order ?? []).reduce(
        (a, i) => a + (ARENA_BOSSES[i]?.hp ?? 0), 0);
}
export function medalsForOrder(order) {
    const ratio = playlistHp(order) / ROSTER_HP;
    return RUSH_MEDALS.map((m) => ({
        ...m, maxMs: Math.round(m.maxMs * ratio),
    }));
}
export function medalForOrder(order, ms) {
    if (!Number.isFinite(ms) || ms <= 0) return null;
    return medalsForOrder(order).find((m) => ms <= m.maxMs) ?? null;
}

// Playlist signature for PB keys: boss keys in pick order
// (order matters — the same five in a different order is a
// different gauntlet). '-' joins because the save sanitizer's
// key alphabet is [a-z0-9+:-].
export function customSignature(order) {
    return (order ?? []).map((i) => ARENA_BOSSES[i]?.key ?? '?')
        .join('-');
}

// Seeded Random 5: five distinct bosses from the daily seed
// (same seeded RNG family as Daily Rush, namespaced). The seed
// is shown in the menu (R5-YYYY-MM-DD) and the PB is per
// seed/date, so every client rolls the identical five.
export function randomFiveOrder(dateKey = dailyDateKey()) {
    const rng = seedRng(`boss-rush-random5-${dateKey}`);
    const pool = ARENA_BOSSES.map((_, i) => i);
    const out = [];
    while (out.length < 5) {
        out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    }
    return out;
}
const MEDAL_RANK = { bronze: 1, silver: 2, gold: 3 };

// Phase Practice entry: every arena boss phases at the same HP
// fractions (phaseFor: P2 at <=66%, P3 at <=33% — Sniper through
// Lamplighter all share it), so phase entry is generic: spawn
// at full, then set HP to the threshold fraction and stamp the
// phase field before the intro, so the first volley already
// runs phase patterns. A boss with no distinct phases would
// map to the same HP-threshold entry (shorter fight, same
// patterns) — none in the current roster needs that fallback.
export const PHASE_ENTRY_FRAC = { 1: 1, 2: 0.66, 3: 0.33 };
export function applyPhaseEntry(boss, phase) {
    if (!boss || phase <= 1) return;
    const frac = PHASE_ENTRY_FRAC[phase] ?? 1;
    boss.health = Math.max(1, Math.floor(boss.maxHealth * frac));
    if (boss.phase !== undefined) boss.phase = phase;
    boss.updateHealthBar?.();
    boss.restoreTint?.();
}

// Daily Rush order: Fisher-Yates over roster indices with the
// Daily Map's seeded RNG, seed namespaced so it never collides
// with a procgen map seed. Same UTC date => same order on every
// client, no server round-trip.
export function dailyRushOrder(dateKey = dailyDateKey()) {
    const rng = seedRng(`boss-rush-daily-${dateKey}`);
    const order = ARENA_BOSSES.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
}

// Run state survives the death-restart (module-level, like the
// Daily Map run). Cleared on exit / gauntlet finish / practice kill.
let run = null; // {mode, variant, order, index, startedAt, bossStartedAt, splits, dateKey, phase, mods, modKey, damageTaken, hitsLanded, duoLeft}
let lastPractice = null; // {index, ms, phase, mods} for the rematch button
// Lobby selections (Arena 2.0): phase + modifiers for the next
// run started. Module-level so they survive the death-restart
// scene rebuild like the run itself.
let selectedPhase = 1;
const selectedMods = new Set();
let selectedPlaylist = []; // Custom Gauntlet picks, in order
let snapshot = null; // {money, health} restored on shutdown
// Co-op mirror + Ready-Up state (Arena 3.0). guestRun is the
// host launch spec a guest is watching (timer/order/duo bars);
// readyState tracks the pending launch gate. Both survive the
// death-restart scene rebuild like `run`, and clear on exit.
let guestRun = null;
const readyState = {
    mine: false, host: false, guests: {},
    pending: null, pendingExpiresAt: 0, hostPlaylist: null,
};
let lastGuestBreakdownRunId = '';
let lastGuestWaveKey = '';
let runIdCounter = 0;
const READY_TIMEOUT_MS = 60000;
function newRunId() {
    return `r${Date.now().toString(36)}-${++runIdCounter}`;
}
function clearReadyState() {
    readyState.mine = false;
    readyState.host = false;
    readyState.guests = {};
    readyState.pending = null;
    readyState.pendingExpiresAt = 0;
}

const fmtMs = (ms) => formatTenthsMs(ms) ?? '--:--';

// Generic arena geometry, generated like ProceduralLevel's map so
// every client builds the identical room (netIds follow the spawn
// point). Lobby west with the HOME portal, divider with a 4-tile
// doorway, 34x32-tile arena (the boss worlds' arenas are 29-35
// wide, 25-33 tall), side ledges at floor-4 and a centre-west
// ledge at floor-7 for the Sniper's low window. Clearance:
// doorway 4 high, ledge rises 4 are optional hops (the required
// route lobby->arena->lobby is flat walk), headroom everywhere
// is the full arena height.
function buildArenaMap() {
    const W = 56, H = 44, STONE = 157;
    const walls = new Array(W * H).fill(0);
    const layer2 = new Array(W * H).fill(0);
    const rect = (layer, x0, y0, x1, y1, gid) => {
        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) layer[y * W + x] = gid;
    };
    rect(walls, 0, 0, 1, H - 1, STONE);
    rect(walls, W - 2, 0, W - 1, H - 1, STONE);
    rect(walls, 0, 0, W - 1, 1, STONE);
    rect(walls, 2, 36, 51, 39, STONE);       // lobby + arena floor
    rect(walls, 2, 40, W - 3, H - 1, STONE); // foundation
    rect(walls, 14, 2, 49, 3, STONE);        // arena ceiling
    rect(walls, 14, 4, 14, 31, STONE);       // divider (doorway 32-35)
    rect(walls, 49, 4, 49, 35, STONE);       // east wall
    rect(walls, 18, 32, 22, 32, STONE);      // west ledge floor-4
    rect(walls, 41, 32, 45, 32, STONE);      // east ledge floor-4
    rect(walls, 26, 29, 31, 29, STONE);      // centre-west ledge floor-7
    // Decor accents (layer2, Worlds 8-10 style gids), clear of the
    // boss probe column (x32) and the doorway.
    for (const [x, y, gid] of [[6, 33, 241], [10, 33, 218], [20, 30, 274],
        [28, 27, 73], [36, 30, 241], [43, 30, 218], [47, 33, 274],
        [16, 10, 43], [47, 10, 44], [32, 6, 465]]) {
        layer2[y * W + x] = gid;
    }
    let nextId = 1;
    const objects = [{
        height: 32, id: nextId++, name: 'spawnPlayer', rotation: 0,
        type: '', visible: true, width: 32, x: 8 * 32, y: 33 * 32,
    }, {
        height: 32, id: nextId++, name: 'spawnText', rotation: 0,
        type: '', visible: true, width: 32, x: 4 * 32, y: 30 * 32,
        text: { text: 'BOSS ARENA', wrap: true },
    }];
    const layer = (id, name, data) => ({
        data, height: H, id, name, opacity: 1, type: 'tilelayer',
        visible: true, width: W, x: 0, y: 0,
    });
    return {
        compressionlevel: -1, height: H, infinite: false,
        layers: [
            layer(1, 'layer1', new Array(W * H).fill(0)),
            layer(2, 'layer2', layer2),
            {
                draworder: 'topdown', id: 3, name: 'objects', objects,
                opacity: 1, type: 'objectgroup', visible: true, x: 0, y: 0,
            },
            layer(4, 'walls', walls),
            layer(5, 'walls2', new Array(W * H).fill(0)),
        ],
        nextlayerid: 6, nextobjectid: nextId, orientation: 'orthogonal',
        properties: [{ name: 'mode', type: 'string', value: 'adventure' }],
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

export default class BossArena extends BaseGame {
    constructor() {
        super('BossArena');
        this.editorPlaytest = true; // pickups/flags never persist
        this.bossArena = true;      // reward/rematch guards
    }

    create() {
        this.migrateRoster9();
        this.migrateRoster12();
        this.migrateRoster18();
        this.migrateRoster21();
        this.migrateRoster24();
        this.migrateRoster27();
        this.migrateRoster30();
        this.migrateRoster33();
        this.migrateOverclockedBests();
        this.readyTimeoutMs = READY_TIMEOUT_MS;
        // Challenge-modifier terms mirror onto the scene for the
        // damage/relic hooks (arenaMods.js). Wave Survival runs
        // standard terms only: a death-restart re-enters create()
        // with the lobby selection still in selectedMods, and
        // mirroring it here would leak modifiers into the wave
        // run startWave() had cleared.
        this.arenaModifiers = run?.mode === 'wave'
            || run?.mode === 'coop'
            ? [] : [...selectedMods];
        // Draft Pick perks mirror (Wave 2.0): the run/guestRun
        // object owns the counts across the death-restart scene
        // rebuild; the scene mirror is what damage hooks read.
        // Host death expiry is applied in the respawn wrap
        // below before the restart, so a resumed wave run after
        // a host death starts perkless.
        this.wavePerks = run?.mode === 'wave'
            ? sanitizePerkCounts(run.perks)
            : guestRun?.mode === 'wave'
                ? sanitizePerkCounts(guestRun.perks) : {};
        // Run-scoped draft relics mirror (Milestone 2): same
        // lifecycle as the perk counts — run/guestRun own the
        // list across the death-restart rebuild, host death
        // expires them with the perks (respawn wrap below).
        this.runRelics = run?.mode === 'wave'
            ? sanitizeRunRelics(run.runRelics)
            : guestRun?.mode === 'wave'
                ? sanitizeRunRelics(guestRun.runRelics) : [];
        // Snapshot BEFORE setup: setupPlayer reads stats.health.
        snapshot = {
            money: GameManager.power.money,
            health: GameManager.stats.health,
        };
        this.events.once('shutdown', () => {
            this.teardownMenu();
            this.teardownDummyHud();
            this.hideBreakdown();
            this.hideDuoBars();
            this.hideDraft();
            this.hidePerkHud();
            this.hideCoopHud();
            this.clearCoopMarkers();
            this.clearTurret();
            if (!run?.resuming && !guestRun?.resuming) {
                this.wavePerks = {};
                this.runRelics = [];
            }
            // Leaving the arena drops any pending ready-up: tell
            // the other side instead of leaving a ghost pending
            // launch counting down. The death restart keeps it
            // (run/guestRun resuming, below).
            if (!run?.resuming && !guestRun?.resuming) {
                if (readyState.pending && this.canPick()) {
                    this.network?.sendArena?.({ kind: 'cancel' });
                } else if (readyState.mine && !this.canPick()) {
                    this.network?.sendArena?.(
                        { kind: 'ready', ready: false });
                }
                clearReadyState();
                readyState.hostPlaylist = null;
                guestRun?.pbGhost?.cancel();
                guestRun = null;
            }
            // Leaving the arena ends the run, however we leave
            // (HOME portal, T key, pause-menu Home/Reset — those
            // bypass exitToHub). The one shutdown that keeps it
            // is the in-arena death restart, which flags
            // run.resuming as it initiates (see below); Phaser's
            // shutdown event carries no next-scene data (restart
            // and start('Home') both queue a bare stop), so the
            // flag is the discriminator.
            if (!run?.resuming) { run?.pbGhost?.cancel(); run = null; }
            if (snapshot) {
                GameManager.power.money = snapshot.money;
                GameManager.stats.health = snapshot.health;
                GameManager.save();
            }
        });
        const map = buildArenaMap();
        if (this.cache.tilemap.exists(TILEMAP_KEY)) {
            this.cache.tilemap.remove(TILEMAP_KEY);
        }
        this.cache.tilemap.add(TILEMAP_KEY, {
            format: Phaser.Tilemaps.Formats.TILED_JSON, data: map,
        });
        GameManager.useLastLocation = false;
        this.setupLevel({
            world: [0, 0, map.width * 32, map.height * 32],
            tilemap: TILEMAP_KEY,
            music: 'music1',
        });
        // HOME portal in the lobby (floor top y=1152).
        this.setupReturnPortal(96, 1042, 0xffd76a, false);
        // Entry heal (restored to entry health on exit, see header).
        this.player.health = this.player.healthMax;
        GameManager.stats.health = this.player.healthMax;

        this.timerText = this.add.text(this.scale.width / 2, 12, '', {
            fontSize: '26px', color: '#ffd76a', fontStyle: 'bold',
            stroke: '#000000', strokeThickness: 5,
        }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(2000);

        // Fresh entry (hub portal / menu exit last time) clears a
        // stale run; only a death-restart resumes it.
        if (run && !run.resuming) { run.pbGhost?.cancel(); run = null; }
        if (run) run.resuming = false;
        if (guestRun && !guestRun.resuming) { guestRun.pbGhost?.cancel(); guestRun = null; }
        if (guestRun) guestRun.resuming = false;
        // Flag the resume when the death restart actually
        // initiates, not at death: Died() only shows the
        // R/T prompt, and T / pause-menu Home from that prompt
        // must end the run (the shutdown handler above clears
        // it). respawnPlayer is the single choke point every
        // restart path funnels through (R key, touch Respawn,
        // pause-menu RESPAWN) and the only caller of
        // scene.restart in Player, so wrap this level's fresh
        // Player instance. Alive respawn stays a manual reset
        // to the menu, as before; downed respawn is a no-op in
        // Player and must not arm the flag either.
        const respawnPlayer = this.player.respawnPlayer.bind(this.player);
        this.player.respawnPlayer = () => {
            if (run && !this.player.alive && !this.player.downed) {
                run.resuming = true;
                run.bossDeaths = (run.bossDeaths ?? 0) + 1;
                // Draft Pick expiry (Wave 2.0): host death ends
                // the party's perks; the wave retries perkless.
                // Sync the clear so guests drop theirs too.
                if (run.mode === 'wave'
                    && (Object.keys(run.perks ?? {}).length
                        || (run.runRelics ?? []).length)) {
                    run.perks = {};
                    run.runRelics = [];
                    run.perksExpired = true;
                    this.wavePerks = {};
                    this.runRelics = [];
                    this.network?.sendArena?.({
                        kind: 'perks', launch: run.spec,
                        pick: null, perks: {}, runRelics: [],
                    });
                }
            }
            if (guestRun && !this.player.alive
                && !this.player.downed) {
                guestRun.resuming = true;
            }
            respawnPlayer();
        };
        // Breakdown damage tracking: wrap this life's player
        // TakeDamage and record actual health lost while a run
        // is live (post-multiplier, heals ignored). Player.js
        // untouched — this is a scene-side observer.
        const takeDamage = this.player.TakeDamage.bind(this.player);
        this.player.TakeDamage = (...args) => {
            const before = this.player.health;
            const ok = takeDamage(...args);
            if (run && this.player.health < before) {
                run.damageTaken += before - this.player.health;
            }
            return ok;
        };
        // Training dummy + DPS HUD (lobby east corner). Built
        // after the stale-run clear above so dummyLive starts
        // correct on a death-restart resume (inert mid-run).
        this.setupTrainingDummy();
        this.buildMenu();
        this.refreshWavePerkHud();
        if (run) {
            // Death restart mid-run: same boss, clock still running.
            this.hideMenu();
            this.spawnCurrent();
        } else {
            this.showMenu();
        }
    }

    update(time, delta) {
        super.update(time, delta);
        if (run && this.timerText) {
            const elapsed = fmtMs(performance.now() - run.startedAt);
            const prefix = run.variant === 'daily' ? 'DAILY '
                : run.variant === 'custom' ? 'CUSTOM '
                : run.variant === 'random5' ? 'RANDOM 5 ' : '';
            this.timerText.setText(run.mode === 'gauntlet'
                ? `${prefix}${run.index + 1}/${run.order.length}  ${elapsed}`
                : run.mode === 'wave'
                    ? `WAVE ${run.wave}  ${elapsed}`
                    : elapsed);
        } else if (guestRun && this.timerText) {
            // Guest mirror timer: the host's launch spec, local
            // clock from the launch packet (splits at the end are
            // the host's authoritative ones).
            const elapsed = fmtMs(
                performance.now() - guestRun.startedAt);
            this.timerText.setText(guestRun.mode === 'gauntlet'
                ? `${guestRun.variant === 'daily' ? 'DAILY '
                    : guestRun.variant === 'custom' ? 'CUSTOM '
                    : guestRun.variant === 'random5'
                        ? 'RANDOM 5 ' : ''}${elapsed}`
                : guestRun.mode === 'wave'
                    ? `WAVE ${guestRun.wave ?? 1}  ${elapsed}`
                    : elapsed);
        } else if (this.timerText?.text) {
            this.timerText.setText('');
        }
        if (run?.mode === 'wave') this.tickWave();
        if (guestRun?.mode === 'gauntlet') this.guestBossIndex();
        // PB ghost: sample + shadow for whichever local run
        // (host run or guest mirror) is live. Visual-only.
        run?.pbGhost?.tick();
        guestRun?.pbGhost?.tick();
        this.tickTrainingDummy();
        this.tickWaveTurret();
        this.tickReadyUp();
        this.syncDuoBars();
        this.tickCoopEncounter(delta);
        this.renderCoopMarkers();
        this.syncCoopHud();
        // Guest menu sync: when the host's fight arrives as
        // puppets (boss, duo, or wave enemies), get the menu
        // out of the way; when it ends and no local run owns
        // the flow, bring the menu back. A grace window covers
        // the between-boss / between-wave spawn gaps so the
        // menu does not flash mid-run.
        const fightActive = [...(this.spawnManager?.netEnemies.values() ?? [])]
            .some((e) => e.active && !e.dead);
        if (fightActive) {
            this._arenaFighting = true;
            this._arenaFightingUntil = performance.now() + 4500;
            if (this.menuPanel?.isConnected) this.hideMenu();
        } else if (this._arenaFighting && !run && !guestRun
            && performance.now() > (this._arenaFightingUntil ?? 0)) {
            // No canPick() gate: a guest whose menu hid for the
            // host's fight and who then becomes host (host left
            // / reloaded) must get the menu back, not soft-lock
            // in an empty arena (mp-test co-op reload exposed
            // this). A live host run is non-null, so this only
            // fires when no local run owns the flow.
            this._arenaFighting = false;
            this.showMenu();
        }
    }

    // Roster grew 7 -> 9 (Arena 2.0): archive the old rush
    // best/medal and clear the daily best (its order changed
    // length) exactly once, so nothing is silently compared
    // against a longer rush. Fresh saves just stamp the flag.
    migrateRoster9() {
        const flags = GameManager.flags;
        if (flags.bossRushRoster9) return;
        if (flags.bossRushBestMs > 0) {
            flags.bossRushBest7Ms = flags.bossRushBestMs;
            flags.bossRushBestMs = 0;
        }
        if (flags.bossRushMedal) {
            flags.bossRushMedal7 = flags.bossRushMedal;
            flags.bossRushMedal = '';
        }
        flags.bossRushDailyBest = null;
        flags.bossRushRoster9 = true;
        GameManager.save();
    }

    // Roster grew 9 -> 12 (Tollkeeper/Mirrorwright/Gatewright):
    // archive the nine-boss rush best/medal, clear the daily
    // best (its order changed length), and archive modifier
    // rush PBs (rush:/daily: mod-best keys) under a 9 suffix,
    // exactly once. Practice PBs are per-boss and carry over.
    // Runs after migrateRoster9, so a pre-9 save archives its
    // seven-boss best first and stamps straight through.
    migrateRoster12() {
        const flags = GameManager.flags;
        if (flags.bossRushRoster12) return;
        if (flags.bossRushBestMs > 0) {
            flags.bossRushBest9Ms = flags.bossRushBestMs;
            flags.bossRushBestMs = 0;
        }
        if (flags.bossRushMedal) {
            flags.bossRushMedal9 = flags.bossRushMedal;
            flags.bossRushMedal = '';
        }
        flags.bossRushDailyBest = null;
        const bests = flags.bossArenaModBests ?? {};
        for (const key of Object.keys(bests)) {
            if (key.startsWith('rush:') || key.startsWith('daily:')) {
                bests[`${key}:roster9`] = bests[key];
                delete bests[key];
            }
        }
        flags.bossRushRoster12 = true;
        GameManager.save();
    }

    // Roster grew 12 -> 18 (six crazy bosses, Dec 24): archive
    // the twelve-boss rush best/medal + modifier rush PBs under
    // a 12 suffix, exactly once. Practice PBs carry over.
    migrateRoster18() {
        const flags = GameManager.flags;
        if (flags.bossRushRoster18) return;
        if (flags.bossRushBestMs > 0) {
            flags.bossRushBest12Ms = flags.bossRushBestMs;
            flags.bossRushBestMs = 0;
        }
        if (flags.bossRushMedal) {
            flags.bossRushMedal12 = flags.bossRushMedal;
            flags.bossRushMedal = '';
        }
        flags.bossRushDailyBest = null;
        const bests = flags.bossArenaModBests ?? {};
        for (const key of Object.keys(bests)) {
            if (key.startsWith('rush:') || key.startsWith('daily:')) {
                bests[`${key}:roster12`] = bests[key];
                delete bests[key];
            }
        }
        flags.bossRushRoster18 = true;
        GameManager.save();
    }

    // Roster grew 18 -> 21 (Cartographer/Archivist/Prismarch):
    // archive the eighteen-boss rush best/medal + modifier rush
    // PBs under an 18 suffix, exactly once. Practice PBs carry.
    migrateRoster21() {
        const flags = GameManager.flags;
        if (flags.bossRushRoster21) return;
        if (flags.bossRushBestMs > 0) {
            flags.bossRushBest18Ms = flags.bossRushBestMs;
            flags.bossRushBestMs = 0;
        }
        if (flags.bossRushMedal) {
            flags.bossRushMedal18 = flags.bossRushMedal;
            flags.bossRushMedal = '';
        }
        flags.bossRushDailyBest = null;
        const bests = flags.bossArenaModBests ?? {};
        for (const key of Object.keys(bests)) {
            if (key.startsWith('rush:') || key.startsWith('daily:')) {
                bests[`${key}:roster18`] = bests[key];
                delete bests[key];
            }
        }
        flags.bossRushRoster21 = true;
        GameManager.save();
    }

    // Roster grew 21 -> 24 (Harrow/Sievewright/Anchorwright):
    // archive the twenty-one-boss rush best/medal + modifier
    // rush PBs under a 21 suffix, exactly once. Practice PBs
    // carry over.
    migrateRoster24() {
        const flags = GameManager.flags;
        if (flags.bossRushRoster24) return;
        if (flags.bossRushBestMs > 0) {
            flags.bossRushBest21Ms = flags.bossRushBestMs;
            flags.bossRushBestMs = 0;
        }
        if (flags.bossRushMedal) {
            flags.bossRushMedal21 = flags.bossRushMedal;
            flags.bossRushMedal = '';
        }
        flags.bossRushDailyBest = null;
        const bests = flags.bossArenaModBests ?? {};
        for (const key of Object.keys(bests)) {
            if (key.startsWith('rush:') || key.startsWith('daily:')) {
                bests[`${key}:roster21`] = bests[key];
                delete bests[key];
            }
        }
        flags.bossRushRoster24 = true;
        GameManager.save();
    }

    // Roster grew 24 -> 27 (Turnstile/Combwright/Aureole):
    // archive the twenty-four-boss rush best/medal + modifier
    // rush PBs under a 24 suffix, exactly once. Practice PBs
    // carry over.
    migrateRoster27() {
        const flags = GameManager.flags;
        if (flags.bossRushRoster27) return;
        if (flags.bossRushBestMs > 0) {
            flags.bossRushBest24Ms = flags.bossRushBestMs;
            flags.bossRushBestMs = 0;
        }
        if (flags.bossRushMedal) {
            flags.bossRushMedal24 = flags.bossRushMedal;
            flags.bossRushMedal = '';
        }
        flags.bossRushDailyBest = null;
        const bests = flags.bossArenaModBests ?? {};
        for (const key of Object.keys(bests)) {
            if (key.startsWith('rush:') || key.startsWith('daily:')) {
                bests[`${key}:roster24`] = bests[key];
                delete bests[key];
            }
        }
        flags.bossRushRoster27 = true;
        GameManager.save();
    }
    migrateRoster30() {
        const flags = GameManager.flags;
        if (flags.bossRushRoster30) return;
        if (flags.bossRushBestMs > 0) {
            flags.bossRushBest27Ms = flags.bossRushBestMs;
            flags.bossRushBestMs = 0;
        }
        if (flags.bossRushMedal) {
            flags.bossRushMedal27 = flags.bossRushMedal;
            flags.bossRushMedal = '';
        }
        flags.bossRushDailyBest = null;
        const bests = flags.bossArenaModBests ?? {};
        for (const key of Object.keys(bests)) {
            if (key.startsWith('rush:') || key.startsWith('daily:')) {
                bests[`${key}:roster27`] = bests[key];
                delete bests[key];
            }
        }
        flags.bossRushRoster30 = true;
        GameManager.save();
    }

    // Roster grew 30 -> 33 (Meridian/Greenhouse/Observatory):
    // archive the thirty-boss rush best/medal + modifier rush
    // PBs under a 30 suffix, exactly once. Practice PBs carry.
    migrateRoster33() {
        const flags = GameManager.flags;
        if (flags.bossRushRoster33) return;
        if (flags.bossRushBestMs > 0) {
            flags.bossRushBest30Ms = flags.bossRushBestMs;
            flags.bossRushBestMs = 0;
        }
        if (flags.bossRushMedal) {
            flags.bossRushMedal30 = flags.bossRushMedal;
            flags.bossRushMedal = '';
        }
        flags.bossRushDailyBest = null;
        const bests = flags.bossArenaModBests ?? {};
        for (const key of Object.keys(bests)) {
            if (key.startsWith('rush:') || key.startsWith('daily:')) {
                bests[`${key}:roster30`] = bests[key];
                delete bests[key];
            }
        }
        flags.bossRushRoster33 = true;
        GameManager.save();
    }

    // Apply lobby modifier terms: mirror to the scene hooks and
    // re-derive max HP (No Relics can drop a relic max-HP bonus)
    // with a lobby heal, so the fight starts on its stated terms.
    applyModTerms() {
        this.arenaModifiers = [...selectedMods];
        if (this.player) {
            this.player.setStats();
            this.player.health = this.player.healthMax;
            GameManager.stats.health = this.player.healthMax;
        }
    }

    // Separate PB tracking per mode/boss/phase/modifier combo
    // (flags.bossArenaModBests). Returns true on a new best;
    // medal badge stored alongside when given.
    recordModBest(key, ms, medal = null) {
        const flags = GameManager.flags;
        flags.bossArenaModBests ??= {};
        const prev = flags.bossArenaModBests[key];
        const isBest = !prev || ms < prev.ms;
        const medalUp = medal && (MEDAL_RANK[medal.key] ?? 0)
            > (MEDAL_RANK[prev?.medal] ?? 0);
        if (isBest || medalUp) {
            flags.bossArenaModBests[key] = {
                ms: isBest ? ms : prev.ms,
                medal: medalUp ? medal.key : (prev?.medal ?? ''),
            };
        }
        return isBest;
    }

    modBest(key) {
        return GameManager.flags.bossArenaModBests?.[key] ?? null;
    }

    // PB ghost key for a launch spec: the PB key the run
    // competes for (recordPracticeResult/recordGauntletResult),
    // namespaced arena:. Standard rush / daily rush keep
    // their PBs in flags rather than mod-bests, so their keys
    // spell the standard terms out (rush:standard,
    // daily:<date>:standard) — one ghost per PB track, never
    // shared across modes/bosses/terms. Wave: no ghost.
    pbGhostKeyForSpec(spec) {
        if (!spec || spec.mode === 'wave'
            || spec.mode === 'coop') return null;
        if (spec.mode === 'practice') {
            const def = ARENA_BOSSES[spec.order?.[0]];
            if (!def) return null;
            return `arena:practice:${def.key}:p${spec.phase}:`
                + arenaModKey(spec.mods);
        }
        const modKey = arenaModKey(normalizeArenaMods(spec.mods)
            .filter((m) => m !== 'duo' && m !== 'farDuo'));
        if (spec.variant === 'custom') {
            return `arena:custom:${customSignature(spec.order)}:${modKey}`;
        }
        if (spec.variant === 'random5') {
            return `arena:random5:${spec.dateKey}:${modKey}`;
        }
        if (spec.variant === 'daily') {
            return `arena:daily:${spec.dateKey}:${modKey}`;
        }
        return `arena:rush:${modKey}`;
    }

    // Start a run's ghost session (recording + PB shadow).
    // The clock reads the run object's own startedAt, captured
    // by reference so a later run never retimes this session;
    // the session rides on the run/guestRun object across the
    // death-restart, like splits/perks. Local-only: nothing
    // is sent on the arena wire.
    makePbGhostSession(spec, runObj) {
        const key = this.pbGhostKeyForSpec(spec);
        if (!key || !this.player) return null;
        return new PbGhostSession({
            scene: this,
            key,
            clock: () => (performance.now() - runObj.startedAt) / 1000,
            Recorder: TimeTrialRecorder,
            Ghost: TimeTrialGhost,
        });
    }

    // OVERCLOCKED rename: stored PB keys carrying the old
    // fastTele token rewrite to overclocked, merging on
    // collision (best time wins, best medal wins). Idempotent.
    migrateOverclockedBests() {
        const bests = GameManager.flags.bossArenaModBests;
        if (!bests) return;
        let changed = false;
        for (const key of Object.keys(bests)) {
            const next = migrateArenaModBestKey(key);
            if (next === key) continue;
            changed = true;
            const cur = bests[next];
            const old = bests[key];
            bests[next] = !cur ? old : {
                ms: Math.min(cur.ms, old.ms),
                medal: (MEDAL_RANK[old.medal] ?? 0)
                    > (MEDAL_RANK[cur.medal] ?? 0)
                    ? old.medal : (cur.medal ?? ''),
            };
            delete bests[key];
        }
        if (changed) GameManager.save();
    }

    // Guests never start a fight: the host's boss arrives as a
    // puppet. Solo/offline isHost() is true.
    canPick() {
        const net = this.network;
        if (!net?.socket?.connected) return true;
        return !this.coopOthers().length || net.isHost();
    }

    // Other players currently in the BossArena (co-op present).
    coopOthers() {
        const net = this.network;
        if (!net?.socket?.connected) return [];
        return Object.entries(net.otherPlayers ?? {})
            .filter(([, p]) => p?.myData?.scene === 'BossArena')
            .map(([id]) => id);
    }

    coopPresent() {
        return this.coopOthers().length > 0;
    }

    // ---- Ready-Up (Arena 3.0) ----
    // Co-op gate on Rush/gauntlet/Duo launches. The host's pick
    // becomes a pending launch (host ready by picking); when
    // every guest in the arena is ready it launches. A guest who
    // readied in advance makes the host's pick launch at once.
    // Solo never gates. Pending expires (60s), the host can
    // cancel, and a guest leaving clears it (tickReadyUp).
    requestReadyLaunch(spec) {
        if (!this.canPick()) return false;
        readyState.pending = spec;
        readyState.mine = true;
        readyState.host = true;
        readyState.pendingExpiresAt = performance.now()
            + (this.readyTimeoutMs ?? READY_TIMEOUT_MS);
        this.network?.sendArena?.({
            kind: 'pending', launch: spec,
            expiresInMs: this.readyTimeoutMs ?? READY_TIMEOUT_MS,
        });
        if (this.allGuestsReady()) {
            this.launchPending();
            return true;
        }
        this.banner('WAITING FOR READY-UP…', 24);
        this.showMenu();
        return false;
    }

    allGuestsReady() {
        const others = this.coopOthers();
        return others.length > 0
            && others.every((id) => readyState.guests[id]);
    }

    launchPending() {
        const spec = readyState.pending;
        if (!spec) return false;
        readyState.pending = null;
        readyState.pendingExpiresAt = 0;
        return this.launchSpec(spec);
    }

    launchSpec(spec) {
        const opts = { readyApproved: true, runId: spec.runId };
        if (spec.mode === 'practice') {
            return this.startPractice(spec.order[0], spec.phase,
                spec.mods, opts);
        }
        if (spec.mode === 'wave') return this.startWave(opts);
        if (spec.mode === 'coop') {
            return this.startCoopEncounter(spec.order[0], opts);
        }
        return this.startGauntlet(spec.variant, {
            ...opts, order: spec.order, seed: spec.seed,
            dateKey: spec.dateKey, mods: spec.mods,
        });
    }

    cancelPending(reason = 'cancelled') {
        if (!readyState.pending) return;
        const wasHost = this.canPick();
        clearReadyState();
        if (wasHost) this.network?.sendArena?.({ kind: 'cancel' });
        this.banner(reason === 'timeout'
            ? 'READY-UP TIMED OUT'
            : reason === 'left'
                ? 'CO-OP LEFT — PENDING CLEARED'
                : 'PENDING LAUNCH CANCELLED', 22);
        if (this.menuPanel?.isConnected) this.showMenu();
    }

    // The one ready button: guests toggle their ready; the host
    // cancels a pending launch (picking IS the host's ready).
    toggleReady() {
        if (this.canPick()) {
            if (readyState.pending) this.cancelPending();
            return;
        }
        readyState.mine = !readyState.mine;
        this.network?.sendArena?.(
            { kind: 'ready', ready: readyState.mine });
        if (this.menuPanel?.isConnected) this.showMenu();
    }

    tickReadyUp() {
        const now = performance.now();
        if (now < (this._readyCheckAt ?? 0)) return;
        this._readyCheckAt = now + 250;
        // Prune ready flags for players who left the arena.
        const others = new Set(this.coopOthers());
        for (const id of Object.keys(readyState.guests)) {
            if (!others.has(id)) delete readyState.guests[id];
        }
        if (!readyState.pending) return;
        if (now > readyState.pendingExpiresAt) {
            this.cancelPending('timeout');
            return;
        }
        if (this.canPick() && !this.coopPresent()) {
            // Guest left mid-pending: back to solo, where the
            // next pick launches immediately (no surprise
            // auto-launch into a fight nobody is watching).
            this.cancelPending('left');
        } else if (readyState.host && !readyState.mine
            && this.canPick()) {
            // I was mirroring the host's pending launch and the
            // host left (I am host/alone now): the pending pick
            // died with them.
            clearReadyState();
            this.banner('HOST LEFT — PENDING CLEARED', 22);
            if (this.menuPanel?.isConnected) this.showMenu();
        }
    }

    // Arena wire inbound (NetworkManager forwards; the server
    // already allowlisted kinds/fields and gated host kinds to
    // the level host — re-validate the sender here anyway).
    onArenaNet(data) {
        const sender = this.network?.otherPlayers?.[data.id];
        if (sender?.myData?.scene !== 'BossArena') return;
        const hostKinds = ['pending', 'cancel', 'launch',
            'breakdown', 'wave', 'playlist', 'draft', 'perks',
            'coop'];
        if (hostKinds.includes(data.kind)) {
            if (this.canPick()) return; // I am host; ignore claims
            if (data.id !== this.network.getEffectiveHostId?.()) {
                return;
            }
        }
        if (data.kind === 'ready') {
            if (!this.canPick()) return;
            readyState.guests[data.id] = data.ready === true;
            if (readyState.pending && this.allGuestsReady()) {
                this.launchPending();
            } else if (this.menuPanel?.isConnected) {
                this.showMenu();
            }
            return;
        }
        if (data.kind === 'pending') {
            readyState.pending = data.launch;
            readyState.host = true;
            readyState.pendingExpiresAt = performance.now()
                + (data.expiresInMs ?? READY_TIMEOUT_MS);
            if (this.menuPanel?.isConnected) this.showMenu();
            else this.banner('HOST READY — OPEN ARENA TO READY UP', 22);
            return;
        }
        if (data.kind === 'cancel') {
            clearReadyState();
            this.banner('PENDING LAUNCH CANCELLED', 22);
            if (this.menuPanel?.isConnected) this.showMenu();
            return;
        }
        if (data.kind === 'playlist') {
            readyState.hostPlaylist = data.order;
            if (this.menuPanel?.isConnected) this.showMenu();
            return;
        }
        if (data.kind === 'launch') {
            guestRun?.pbGhost?.cancel();
            guestRun = {
                ...data.launch, startedAt: performance.now(),
                wave: 1, resuming: false, perks: {}, runRelics: [],
                // Guest's current boss position in the order
                // (gauntlet): tracked from the live puppets in
                // guestBossIndex() so arenaEncounterId changes
                // per boss like the host's run.index.
                index: 0, _bossSeen: false,
            };
            // My own PB ghost for this fight, recorded from my
            // own positions against the launch clock. Local
            // only — the host's ghost/recording never syncs.
            guestRun.pbGhost = this.makePbGhostSession(
                data.launch, guestRun);
            // A fresh launch starts perkless (wave Draft Picks
            // belong to the previous run, if any).
            this.wavePerks = {};
            this.runRelics = [];
            if (this.player) this.player._waveShield = 0;
            this.hideDraft();
            this.refreshWavePerkHud();
            this.clearTurret();
            if (data.launch.order?.length) {
                readyState.hostPlaylist = data.launch.order;
            }
            clearReadyState();
            this.hideBreakdown();
            this.hideMenu();
            this.banner(data.launch.label || 'FIGHT', 24);
            return;
        }
        if (data.kind === 'breakdown') {
            if (data.launch.runId === lastGuestBreakdownRunId) return;
            lastGuestBreakdownRunId = data.launch.runId;
            // No cancel() before finish() below: finish() is the
            // terminal call (shadow down + PB save on a best), so
            // cancelling first was redundant. guestPbGhost is
            // held across guestRun = null so finish still runs.
            const guestPbGhost = guestRun?.pbGhost ?? null;
            guestRun = null;
            clearReadyState();
            // Co-op clear, co-op credit: record my own local PB
            // from the host's authoritative time/splits.
            const medal = data.launch.mode === 'gauntlet'
                ? medalForOrder(data.launch.order, data.totalMs)
                : null;
            const isBest = data.launch.mode === 'practice'
                ? this.recordPracticeResult(data.launch, data.totalMs)
                : data.launch.mode === 'coop'
                    ? this.recordCoopResult(data.launch,
                        data.totalMs)
                    : this.recordGauntletResult(
                        data.launch, data.totalMs, medal);
            // Milestone D relic credit for guests too (the
            // host grants its own in finishCoop / the gauntlet
            // finish): a co-op clear, Random 5 or deep Custom
            // clear earns the guest the same provisional
            // milestone, from the host's authoritative spec.
            if (data.launch.mode === 'coop') {
                this.grantMilestoneRelic('arenaCoopClear');
            } else if (data.launch.mode === 'gauntlet'
                && data.launch.variant === 'random5') {
                this.grantMilestoneRelic('arenaRandom5');
            } else if (data.launch.mode === 'gauntlet'
                && data.launch.variant === 'custom'
                && (data.launch.order?.length ?? 0) >= 8) {
                this.grantMilestoneRelic('arenaCustom8');
            }
            // Milestone C relic credit for guests too, from
            // the host's authoritative spec (same rule).
            if (data.launch.mode === 'gauntlet'
                && data.launch.variant === 'custom'
                && (data.launch.order?.length ?? 0) >= 12) {
                this.grantMilestoneRelic('arenaCustom12');
            }
            if (data.launch.mode === 'gauntlet'
                && data.launch.variant === 'custom'
                && (data.launch.order?.length ?? 0) >= 15) {
                this.grantMilestoneRelic('arenaCustom15');
            }
            if (data.launch.mode === 'gauntlet'
                && data.launch.variant === 'custom'
                && (data.launch.order?.length ?? 0) >= 20) {
                this.grantMilestoneRelic('arenaCustom20');
            }
            if (data.launch.mode === 'gauntlet'
                && data.launch.variant === 'custom'
                && (data.launch.order?.length ?? 0) >= 25) {
                this.grantMilestoneRelic('arenaCustom25');
            }
            if (data.launch.mode === 'gauntlet'
                && data.launch.variant === 'custom'
                && (data.launch.order?.length ?? 0) >= 30) {
                this.grantMilestoneRelic('arenaCustom30');
            }
            if (data.launch.mode === 'gauntlet'
                && data.launch.variant === 'daily') {
                this.grantMilestoneRelic('arenaDailyClear');
            }
            if (data.launch.mode === 'gauntlet'
                && Array.isArray(data.launch.mods)
                && data.launch.mods.length >= 1) {
                this.grantMilestoneRelic('arenaModifierClear');
            }
            // PB ghost replaces only on a PB-beating clear.
            guestPbGhost?.finish(data.totalMs, isBest);
            GameManager.save();
            this.showBreakdown({
                title: data.title, totalMs: data.totalMs,
                splits: data.splits,
                damageTaken: data.damageTaken,
                hitsLanded: data.hitsLanded,
                medal, isBest,
                // Host badges are modifier terms; mastery
                // emblem/title are personal — append my own.
                badges: [...(data.badges ?? []),
                    ...masteryBadges(GameManager.flags.bestiary)],
                statPrefix: 'Host ',
            });
            this.time.delayedCall(1200, () => {
                if (this.sys?.isActive() && !guestRun && !run) {
                    this.showMenu();
                }
            });
            return;
        }
        if (data.kind === 'wave') {
            const key = `${data.launch.runId}:${data.wave}`;
            if (key === lastGuestWaveKey) return;
            lastGuestWaveKey = key;
            if (guestRun) guestRun.wave = data.wave + 1;
            const isBest = recordWaveBest(
                GameManager.flags, data.wave);
            if (data.wave >= 25) {
                this.grantMilestoneRelic('arenaWave25');
            }
            if (data.wave >= 30) {
                this.grantMilestoneRelic('arenaWave30');
            }
            if (data.wave >= 35) {
                this.grantMilestoneRelic('arenaWave35');
            }
            if (data.wave >= 40) {
                this.grantMilestoneRelic('arenaWave40');
            }
            if (data.wave >= 45) {
                this.grantMilestoneRelic('arenaWave45');
            }
            if (data.wave >= 50) {
                this.grantMilestoneRelic('arenaWave50');
            }
            GameManager.save();
            const myBest = GameManager.flags.bestiary?.waveBest ?? 0;
            this.showBreakdown({
                title: data.title, totalMs: data.totalMs,
                splits: data.splits,
                damageTaken: data.damageTaken,
                hitsLanded: data.hitsLanded,
                medal: null, isBest,
                badges: [...(data.badges ?? []),
                    ...masteryBadges(GameManager.flags.bestiary)],
                statPrefix: 'Host ', autoMs: 4500,
                extraRows: [
                    ['Wave cleared', String(data.wave)],
                    ['Your wave best', String(myBest)],
                    ['Host wave best', String(data.waveBest ?? 0)],
                    ['Draft perks', this.perkSummaryText()],
                ],
            });
            return;
        }
        if (data.kind === 'coop') {
            // Host encounter snapshot: same HUD/markers/timers
            // the host sees, over the enemy puppets.
            const snap = sanitizeCoopSnapshot(data.snapshot);
            if (!snap || !guestRun
                || guestRun.mode !== 'coop') return;
            const prevSeq = guestRun.coop?.messageSeq ?? 0;
            guestRun.coop = snap;
            if (snap.message && snap.messageSeq > prevSeq
                && snap.phase === 'active') {
                this.banner(snap.message, 22);
            }
            if (snap.phase === 'failed') {
                this.banner(snap.message || 'ENCOUNTER FAILED',
                    24);
                guestRun = null;
                this.hideCoopHud();
                this.clearCoopMarkers();
                this.time.delayedCall(1200, () => {
                    if (this.sys?.isActive() && !guestRun && !run) {
                        this.showMenu();
                    }
                });
            }
            return;
        }
        if (data.kind === 'draft') {
            // Guest sees the host's Draft Pick (read-only): the
            // offer + current party perks, next-wave preview.
            // The pick itself arrives as a 'perks' packet.
            if (guestRun) {
                guestRun.wave = data.nextWave ?? guestRun.wave;
                guestRun.perks = sanitizePerkCounts(data.perks);
                guestRun.runRelics = sanitizeRunRelics(data.runRelics);
            }
            this.wavePerks = sanitizePerkCounts(data.perks);
            this.runRelics = sanitizeRunRelics(data.runRelics);
            this.refreshWavePerkHud();
            this.hideBreakdown();
            this.showDraft(data.offer ?? [], data.nextWave ?? 1,
                false);
            return;
        }
        if (data.kind === 'perks') {
            // Host pick (or expiry clear: pick null, perks {}).
            // Party-wide counts; consumables resolve on my own
            // player, like shield/heal always do.
            const counts = sanitizePerkCounts(data.perks);
            if (guestRun) {
                guestRun.perks = counts;
                guestRun.runRelics = sanitizeRunRelics(data.runRelics);
            }
            this.wavePerks = counts;
            this.runRelics = sanitizeRunRelics(data.runRelics);
            this.applyConsumable(data.pick);
            this.hideDraft();
            this.refreshWavePerkHud();
            this.anchorTurret();
            const def = WAVE_PERK_BY_KEY[data.pick]
                ?? runDraftCardDef(data.pick);
            this.banner(def
                ? `DRAFT: ${def.icon} ${def.name}`
                : 'DRAFT PERKS EXPIRED', 22);
            // Guest wave horn (Pillar 7): the pick sync is the
            // guest's wave-start signal (host horns in spawnWave).
            playCombatCue(this, 'waveHorn');
            return;
        }
    }

    // Local PB recording shared by host (own run) and guest
    // (host's synced breakdown). Returns true on a new best.
    recordPracticeResult(spec, ms) {
        const def = ARENA_BOSSES[spec.order[0]];
        if (!def) return false;
        const key = `practice:${def.key}:p${spec.phase}:`
            + arenaModKey(spec.mods);
        return this.recordModBest(key, ms);
    }

    recordGauntletResult(spec, ms, medal) {
        const flags = GameManager.flags;
        const modKey = arenaModKey(normalizeArenaMods(spec.mods)
            .filter((m) => m !== 'duo' && m !== 'farDuo'));
        if (spec.variant === 'custom') {
            return this.recordModBest(
                `custom:${customSignature(spec.order)}:${modKey}`,
                ms, medal);
        }
        if (spec.variant === 'random5') {
            return this.recordModBest(
                `random5:${spec.dateKey}:${modKey}`, ms, medal);
        }
        if (modKey !== 'standard') {
            const key = spec.variant === 'daily'
                ? `daily:${spec.dateKey}:${modKey}`
                : `rush:${modKey}`;
            return this.recordModBest(key, ms, medal);
        }
        let isBest = false;
        if (spec.variant === 'daily') {
            const prev = flags.bossRushDailyBest;
            isBest = !prev || prev.date !== spec.dateKey
                || ms < prev.ms;
            if (isBest) {
                flags.bossRushDailyBest = { date: spec.dateKey, ms };
            }
        } else {
            const best = flags.bossRushBestMs || 0;
            isBest = !best || ms < best;
            if (isBest) flags.bossRushBestMs = ms;
        }
        if (medal && (MEDAL_RANK[medal.key] ?? 0)
            > (MEDAL_RANK[flags.bossRushMedal] ?? 0)) {
            flags.bossRushMedal = medal.key;
        }
        return isBest;
    }

    // Broadcast a launch spec so guests mirror the run (order,
    // seed, terms) before the first puppet arrives. Solo no-op.
    sendLaunch(spec) {
        clearReadyState();
        this.network?.sendArena?.({ kind: 'launch', launch: spec });
    }

    sendBreakdown(kind, payload) {
        this.network?.sendArena?.({ kind, ...payload });
    }

    // Phase/modifier args default to the lobby selections; the
    // rematch button passes the last fight's exact terms. Duo
    // practice is Ready-Up gated in co-op; single practice is
    // host-immediate.
    startPractice(index, phase = selectedPhase,
        mods = [...selectedMods], opts = {}) {
        if (!this.canPick()) return false;
        if (this.currentBoss?.active && !this.currentBoss.dead) {
            return false;
        }
        if (run?.mode === 'gauntlet' || run?.mode === 'coop') {
            return false;
        }
        // Mastery-gated mods drop out if locked (lobby disables
        // them; a stale selection must not start one).
        mods = filterUnlockedMods(mods, GameManager.flags);
        const def = ARENA_BOSSES[index];
        const duoOffset = arenaDuoOffset(mods);
        const partner = ARENA_BOSSES[
            (index + duoOffset) % ARENA_BOSSES.length];
        const spec = {
            mode: 'practice', variant: 'standard',
            order: duoOffset ? [index, (index + duoOffset)
                % ARENA_BOSSES.length] : [index],
            phase, mods, dateKey: null, seed: null,
            runId: opts.runId ?? newRunId(),
            label: duoOffset
                ? `${def.label} + ${partner.label}` : def.label,
        };
        if (duoOffset && this.coopPresent()
            && !opts.readyApproved) {
            return this.requestReadyLaunch(spec);
        }
        selectedPhase = phase;
        selectedMods.clear();
        for (const m of mods) selectedMods.add(m);
        this.applyModTerms();
        this.clearWavePerks();
        this.hideBreakdown();
        run?.pbGhost?.cancel();
        run = {
            mode: 'practice', variant: 'standard', order: [index],
            index: 0, startedAt: performance.now(),
            bossStartedAt: null,
            splits: [], phase, mods: [...mods],
            modKey: arenaModKey(mods),
            damageTaken: 0, hitsLanded: 0,
            duoLeft: duoOffset ? 2 : 1, duoDown: [],
            spec, runId: spec.runId,
        };
        run.pbGhost = this.makePbGhostSession(spec, run);
        this.hideMenu();
        this.sendLaunch(spec);
        this.spawnCurrent();
        return true;
    }

    // Gauntlet variants: standard (all thirty-three), daily (seeded
    // order), custom (host-picked 3-5 playlist), random5 (seeded
    // daily five). All Ready-Up gated in co-op.
    startGauntlet(variant = 'standard', opts = {}) {
        if (!this.canPick()) return false;
        if (this.currentBoss?.active && !this.currentBoss.dead) {
            return false;
        }
        if (run?.mode === 'gauntlet' || run?.mode === 'coop') {
            return false;
        }
        const dateKey = opts.dateKey
            ?? (variant === 'daily' || variant === 'random5'
                ? dailyDateKey() : null);
        const seed = variant === 'random5'
            ? (opts.seed ?? `R5-${dateKey}`) : null;
        let order;
        if (variant === 'custom') {
            order = [...(opts.order ?? selectedPlaylist)];
            const valid = order.length >= 3 && order.length <= 5
                && new Set(order).size === order.length
                && order.every((i) => ARENA_BOSSES[i]);
            if (!valid) return false;
        } else if (variant === 'random5') {
            order = opts.order?.length === 5
                ? [...opts.order] : randomFiveOrder(dateKey);
        } else if (variant === 'daily') {
            order = opts.order?.length === ARENA_BOSSES.length
                ? [...opts.order] : dailyRushOrder(dateKey);
        } else {
            order = ARENA_BOSSES.map((_, i) => i);
        }
        // Duo is practice-only: a gauntlet at two-at-a-time is a
        // different mode, not a modifier (flagged). Other
        // modifiers apply and get their own PB/medal track.
        const mods = filterUnlockedMods(
            opts.mods ?? [...selectedMods], GameManager.flags)
            .filter((m) => m !== 'duo' && m !== 'farDuo');
        const names = order.map((i) => ARENA_BOSSES[i].label
            .replace('THE ', '')).join(' → ');
        const label = variant === 'daily'
            ? `DAILY RUSH — ${dateKey}`
            : variant === 'custom'
                ? `CUSTOM GAUNTLET (${order.length}) — ${names}`
                : variant === 'random5'
                    ? `RANDOM 5 — ${seed} — ${names}`
                    : `BOSS RUSH — ${ARENA_BOSSES.length} BOSSES`;
        const spec = {
            mode: 'gauntlet', variant, order, phase: 1, mods,
            dateKey, seed, runId: opts.runId ?? newRunId(), label,
        };
        if (this.coopPresent() && !opts.readyApproved) {
            return this.requestReadyLaunch(spec);
        }
        // The spec's terms win over lobby toggles made while a
        // pending launch was waiting.
        selectedMods.clear();
        for (const m of mods) selectedMods.add(m);
        this.applyModTerms();
        this.clearWavePerks();
        this.hideBreakdown();
        run?.pbGhost?.cancel();
        run = {
            mode: 'gauntlet', variant, order,
            index: 0, startedAt: performance.now(),
            bossStartedAt: null,
            splits: [], dateKey, seed, phase: 1, mods,
            modKey: arenaModKey(mods),
            damageTaken: 0, hitsLanded: 0, duoLeft: 1,
            spec, runId: spec.runId,
        };
        run.pbGhost = this.makePbGhostSession(spec, run);
        this.hideMenu();
        this.banner(label, 24);
        this.sendLaunch(spec);
        this.spawnCurrent();
        return true;
    }

    startCustomGauntlet(order = selectedPlaylist, opts = {}) {
        return this.startGauntlet('custom', { ...opts, order });
    }

    // Deterministic Random 5 order for a date (menu + tests).
    randomFiveOrder(dateKey) { return randomFiveOrder(dateKey); }
    customSignature(order) { return customSignature(order); }
    medalForOrder(order, ms) { return medalForOrder(order, ms); }

    startRandomFive(opts = {}) {
        return this.startGauntlet('random5', opts);
    }

    // ---- Wave Survival 2.0 (draft perks + cadence) ----
    startWave(opts = {}) {
        if (!this.canPick()) return false;
        if (this.currentBoss?.active && !this.currentBoss.dead) {
            return false;
        }
        if (run) return false;
        // Standard terms: modifiers/phase do not apply here
        // (modifier-free wave rule; Draft Pick perks are the
        // wave-only power layer instead).
        this.arenaModifiers = [];
        this.clearWavePerks();
        if (this.player) {
            this.player.setStats();
            this.player.health = this.player.healthMax;
            GameManager.stats.health = this.player.healthMax;
        }
        this.hideBreakdown();
        const spec = {
            mode: 'wave', variant: 'wave', order: [], phase: 1,
            mods: [], dateKey: null, seed: null,
            runId: opts.runId ?? newRunId(),
            label: 'WAVE SURVIVAL',
        };
        run?.pbGhost?.cancel();
        run = {
            mode: 'wave', variant: 'wave', order: [], index: 0,
            wave: 1, queue: [], between: false, spawnCursor: 0,
            startedAt: performance.now(), bossStartedAt: null,
            waveStartedAt: performance.now(),
            splits: [], phase: 1, mods: [], modKey: '',
            damageTaken: 0, hitsLanded: 0, duoLeft: 1, bossDeaths: 0,
            perks: {}, runRelics: [], waveBossesLeft: 0, draftOffer: null,
            spec, runId: spec.runId,
        };
        this.hideMenu();
        this.banner('WAVE SURVIVAL — HOW FAR?', 24);
        this.sendLaunch(spec);
        this.spawnWave();
        return true;
    }

    // Arena boss def for a boss/duo wave: rotation by boss-wave
    // count (wave 5 = roster[0], 10 = roster[1], ...), duo
    // partner is the next roster boss. Mini-boss def is the
    // Bombardier through the same spawnArenaBoss path (die
    // hook, bestiary clock, hits observer).
    waveBossDefs(wave) {
        const kind = waveKind(wave);
        if (kind === 'miniboss') {
            return [{ key: 'miniboss', method: 'spawnMiniboss',
                label: 'THE BOMBARDIER' }];
        }
        const idx = (Math.floor(wave / 5) - 1) % ARENA_BOSSES.length;
        const defs = [ARENA_BOSSES[idx]];
        if (kind === 'duo') {
            defs.push(ARENA_BOSSES[(idx + 1) % ARENA_BOSSES.length]);
        }
        return defs;
    }

    spawnWave() {
        if (!run || run.mode !== 'wave') return;
        // Wave horn (Pillar 7 procedural audio): every wave
        // start, lower for boss/duo/miniboss waves. Host/solo
        // here; guests hear it at the draft-pick sync below.
        playCombatCue(this, 'waveHorn',
            { big: waveComposition(run.wave).kind !== 'wave' });
        run.between = false;
        run.draftOffer = null;
        run.queue = [];
        run.waveStartedAt = performance.now();
        run.waveLabel = `WAVE ${run.wave}`;
        const comp = waveComposition(run.wave);
        this.player.health = this.player.healthMax;
        if (run.perksExpired) {
            run.perksExpired = false;
            this.banner('DRAFT PERKS EXPIRED — WAVE RETRY', 22);
        }
        this.anchorTurret();
        if (comp.kind === 'boss' || comp.kind === 'duo') {
            const defs = this.waveBossDefs(run.wave);
            run.bossStartedAt = performance.now();
            run.bossDeaths = 0;
            run.waveBossesLeft = defs.length;
            run.waveLabel = defs.map((d) => d.label).join(' + ');
            // Duo spawns offset in Y only (practice duo
            // precedent: identical arena bounds, guests puppet
            // both through normal constructs sync).
            this.currentBoss = this.spawnArenaBoss(
                defs[0], BOSS_X, defs.length > 1 ? BOSS_Y - 120 : BOSS_Y);
            this.partnerBoss = defs.length > 1
                ? this.spawnArenaBoss(defs[1], BOSS_X, BOSS_Y + 120)
                : null;
            this.banner(comp.kind === 'duo'
                ? `WAVE ${run.wave} — DUO: ${run.waveLabel}`
                : `WAVE ${run.wave} — ${run.waveLabel}`, 24);
            return;
        }
        if (comp.kind === 'miniboss') {
            const def = this.waveBossDefs(run.wave)[0];
            run.bossStartedAt = performance.now();
            run.bossDeaths = 0;
            run.waveBossesLeft = 1;
            run.waveLabel = def.label;
            run.queue = [...comp.enemies]; // escort (wave 9+)
            this.currentBoss = this.spawnArenaBoss(def, BOSS_X, 800);
            this.partnerBoss = null;
            this.banner(`WAVE ${run.wave} — MINI-BOSS: ${def.label}`, 24);
            this.tickWave();
            return;
        }
        run.waveBossesLeft = 0;
        run.queue = [...comp.enemies];
        this.banner(`WAVE ${run.wave}`, 26);
        this.tickWave();
    }

    // Spawn queued wave enemies as concurrent slots free;
    // wave clears when the queue is empty, no wave boss is
    // left, and nothing wave-spawned (including splitter
    // children / summons, which are real pressure) is alive.
    // Boss/duo waves advance on the boss die hook instead.
    tickWave() {
        if (!run || run.mode !== 'wave' || run.between) return;
        if (waveComposition(run.wave).boss) return; // onBossKilled advances
        const countAlive = () =>
            [...(this.spawnManager?.netEnemies.values() ?? [])]
                .filter((e) => e.active && !e.dead).length;
        let slots = WAVE_MAX_CONCURRENT - countAlive();
        while (slots > 0 && run.queue.length) {
            this.spawnWaveEnemy(run.queue.shift());
            slots--;
        }
        // Recount AFTER spawning: the pre-spawn count is 0 on
        // the wave's first tick, which would clear it instantly.
        if (!run.queue.length && (run.waveBossesLeft ?? 0) === 0
            && countAlive() === 0) {
            this.onWaveCleared();
        }
    }

    spawnWaveEnemy(type) {
        const sm = this.spawnManager;
        const METHODS = {
            duck: 'spawnDuck', bat: 'spawnBat', sunman: 'spawnSunMan',
            turret: 'spawnTurret', charger: 'spawnCharger',
            bomber: 'spawnBomber', spitter: 'spawnSpitter',
            splitter: 'spawnSplitter', harrier: 'spawnHarrier',
            aegis: 'spawnAegis', wisp: 'spawnWisp',
            needler: 'spawnNeedler', percher: 'spawnPercher',
            serpent: 'spawnSerpent', bellcrab: 'spawnBellcrab',
            strider: 'spawnStrider', spool: 'spawnSpool',
            cinder: 'spawnCinder', tick: 'spawnTick',
            gloam: 'spawnGloam', clapper: 'spawnClapper',
            mirrorling: 'spawnMirrorling', latch: 'spawnLatch',
            kite: 'spawnKite', anvil: 'spawnAnvil',
            metronome: 'spawnMetronome', prism: 'spawnPrism',
            urchin: 'spawnUrchin', gimbal: 'spawnGimbal',
            plumb: 'spawnPlumb', trestle: 'spawnTrestle',
            abacus: 'spawnAbacus', pennant: 'spawnPennant',
            sluice: 'spawnSluice', trowel: 'spawnTrowel',
            kiln: 'spawnKiln',
        };
        const FLIERS = new Set(['bat', 'sunman', 'bomber', 'harrier',
            'aegis', 'wisp', 'needler', 'percher', 'kite', 'gimbal',
            'pennant']);
        const xs = [640, 1120, 1360, 880, 760, 1240, 1000, 1480];
        const x = xs[run.spawnCursor++ % xs.length];
        const y = FLIERS.has(type) ? 740 : 1080;
        let enemy;
        if (type === 'swarmer') {
            enemy = sm.spawnSwarmerSingle(x, y, 3);
        } else {
            enemy = sm[METHODS[type]]?.(x, y);
        }
        // Wave ducks must not arm the campaign distance respawn
        // (the arena is wide enough to trip it): drop the
        // once('die') respawn listener spawnDuck registered.
        // The bestiary die hook is a method wrap, not a
        // listener, so kill credit is unaffected.
        if (type === 'duck') enemy?.off?.('die');
        return enemy;
    }

    // Trigger-relic milestone grant (Pillar 2, provisional
    // sourcing): grant BEFORE the flag flips (ownership is
    // flag-derived, same as payBossBounty), banner the relic.
    // Returns the granted def or null. Persists out of the
    // arena like the gauntlet best (snapshot only restores
    // money/health).
    grantMilestoneRelic(flag) {
        const relic = grantRelicForFlag(flag);
        GameManager.flags[flag] = true;
        GameManager.save();
        if (relic) {
            this.time.delayedCall(900, () => {
                if (this.sys?.isActive()) {
                    this.banner(`◆ RELIC: ${relic.name}`, 24);
                }
            });
        }
        return relic;
    }

    onWaveCleared() {
        if (!run || run.mode !== 'wave' || run.between) return;
        run.between = true;
        const cleared = run.wave;
        const now = performance.now();
        run.splits.push({
            label: run.waveLabel ?? `WAVE ${cleared}`,
            ms: Math.round(now - (run.waveStartedAt ?? now)),
        });
        const isBest = recordWaveBest(GameManager.flags, cleared);
        GameManager.save();
        if (cleared >= 5) this.grantMilestoneRelic('arenaWave5');
        if (cleared >= 10) this.grantMilestoneRelic('arenaWave10');
        if (cleared >= 15) this.grantMilestoneRelic('arenaWave15');
        if (cleared >= 20) this.grantMilestoneRelic('arenaWave20');
        if (cleared >= 25) this.grantMilestoneRelic('arenaWave25');
        if (cleared >= 30) this.grantMilestoneRelic('arenaWave30');
        if (cleared >= 35) this.grantMilestoneRelic('arenaWave35');
        if (cleared >= 40) this.grantMilestoneRelic('arenaWave40');
        if (cleared >= 45) this.grantMilestoneRelic('arenaWave45');
        if (cleared >= 50) this.grantMilestoneRelic('arenaWave50');
        this.banner(`WAVE ${cleared} CLEAR${isBest ? ' — NEW BEST' : ''}`, 24);
        // Breakdown + wave best sync (Arena 3.0): host and guest
        // both see the card; guests record their own best. The
        // Draft Pick replaces the card on both sides (below).
        const waveBest = GameManager.flags.bestiary?.waveBest ?? 0;
        const summary = masterySummary(GameManager.flags.bestiary);
        const card = {
            title: `WAVE ${cleared} CLEAR`,
            totalMs: Math.round(now - run.startedAt),
            splits: run.splits.slice(-12),
            damageTaken: run.damageTaken,
            hitsLanded: run.hitsLanded,
            medal: null, isBest, badges: [],
        };
        this.showBreakdown({ ...card, autoMs: 4500,
            badges: masteryBadges(GameManager.flags.bestiary),
            extraRows: [
                ['Wave cleared', String(cleared)],
                ['Your wave best', String(waveBest)],
                ['Draft perks', this.perkSummaryText()],
                ['Mastery', `🥇×${summary.counts.gold} `
                    + `🥈×${summary.counts.silver} `
                    + `🥉×${summary.counts.bronze}`],
            ] });
        this.sendBreakdown('wave', {
            launch: run.spec, ...card, medalKey: null,
            wave: cleared, waveBest,
        });
        run.wave++;
        run.bossStartedAt = null;
        // Between-wave Draft Pick: host picks 1 of 3, guests
        // see the same hand read-only and the pick syncs
        // party-wide. The next wave spawns on the pick (solo
        // waits for the player; co-op auto-picks after 60s so
        // a guest is never stalled — provisional).
        this.time.delayedCall(1400, () => {
            if (run?.mode === 'wave' && run.between) {
                this.openDraft(cleared);
            }
        });
    }

    // ---- Draft Pick (Wave 2.0) ----
    perkSummaryText() {
        const counts = sanitizePerkCounts(this.wavePerks);
        const parts = Object.entries(counts).map(([key, n]) => {
            const def = WAVE_PERK_BY_KEY[key];
            return def ? `${def.icon} ${def.name} ×${n}` : key;
        });
        for (const key of sanitizeRunRelics(this.runRelics)) {
            const def = runDraftCardDef(`runrelic_${key}`);
            if (def) parts.push(`${def.icon} ${def.name} (run)`);
        }
        return parts.length ? parts.join(' · ') : 'none yet';
    }

    openDraft(clearedWave) {
        if (!run || run.mode !== 'wave') return;
        // Mixed hand (Milestone 2): 2 perk cards + 1 run-relic
        // card while trigger relics remain undrafted (not
        // equipped, not already picked this run), else the
        // classic 3-perk hand. Party-wide like perks.
        const offer = waveDraftHand(run.perks, run.wave, run.runId, {
            equipped: equippedRelics().map((r) => r.key),
            runRelics: run.runRelics,
        });
        run.draftOffer = offer;
        this.network?.sendArena?.({
            kind: 'draft', launch: run.spec, wave: clearedWave,
            nextWave: run.wave, offer, perks: run.perks,
            runRelics: sanitizeRunRelics(run.runRelics),
        });
        this.hideBreakdown();
        this.showDraft(offer, run.wave, true);
        if (this.coopPresent()) {
            this._draftAutoPick = this.time.delayedCall(60000, () => {
                if (run?.mode === 'wave' && run.draftOffer) {
                    this.pickDraft(run.draftOffer[0]);
                }
            });
        }
    }

    pickDraft(key) {
        if (!run || run.mode !== 'wave' || !run.draftOffer) {
            return false;
        }
        if (!run.draftOffer.includes(key)) return false;
        // Relic/modifier card (runDraft.js) vs perk card
        // (waveDraft.js): one hand, two pools, same pick flow.
        let consumable = null;
        if (isRunRelicCard(key) || runDraftCardDef(key)) {
            const applied = applyRunDraftPick(run.runRelics, key);
            if (!applied) return false;
            run.runRelics = applied.runRelics;
            this.runRelics = applied.runRelics;
            consumable = applied.consumable;
        } else {
            const applied = applyPerkPick(run.perks, key);
            if (!applied) return false;
            run.perks = applied.counts;
            this.wavePerks = applied.counts;
            consumable = applied.consumable;
        }
        run.draftOffer = null;
        this.time?.removeEvent(this._draftAutoPick);
        this.applyConsumable(consumable);
        recordWaveDraft(GameManager.flags);
        GameManager.save();
        this.network?.sendArena?.({
            kind: 'perks', launch: run.spec, pick: key,
            perks: run.perks,
            runRelics: sanitizeRunRelics(run.runRelics),
        });
        this.hideDraft();
        this.refreshWavePerkHud();
        const def = WAVE_PERK_BY_KEY[key] ?? runDraftCardDef(key);
        this.banner(`DRAFT: ${def.icon} ${def.name}`, 24);
        this.time.delayedCall(900, () => {
            if (run?.mode === 'wave') this.spawnWave();
        });
        return true;
    }

    // Consumable caches resolve immediately on each client's
    // own player (party-wide pick, personal shield/heal).
    applyConsumable(key) {
        if (!key || !this.player) return;
        if (key === 'draft_heal') this.player.adjustHealth?.(25);
        else if (key === 'draft_rally') this.player.adjustHealth?.(50);
        else if (key === 'draft_feast') this.player.adjustHealth?.(100);
        else if (key === 'shieldcache') grantWaveShield(this, 12);
        else if (key === 'rallycache') {
            this.player.adjustHealth?.(25);
            grantWaveShield(this, 6);
        } else if (key === 'feastcache') {
            this.player.adjustHealth?.(50);
        }
    }

    // Drop all Draft Pick state (run end / new non-wave run /
    // fresh wave run). Shield expires with the perks.
    clearWavePerks() {
        this.wavePerks = {};
        this.runRelics = [];
        if (run?.mode === 'wave') run.runRelics = [];
        if (this.player) this.player._waveShield = 0;
        this.hideDraft();
        this.refreshWavePerkHud();
        this.clearTurret();
    }

    // Draft modal: shared card UI (domStuff/draftPanel.js) —
    // 3 cards, 44px+ targets, phone-first. Host cards pick;
    // guest cards are disabled with a waiting note. Escape on
    // the host picks the first card (the flow must never
    // strand between waves); guest Escape just closes the view.
    showDraft(offer, nextWave, canPickDraft) {
        this.hideDraft();
        // Lingering projectiles must not punish reading the
        // cards (World 3 pick-panel precedent: same flag).
        if (this.player) this.player._pickPanelInvuln = true;
        const kind = waveKind(nextWave);
        const nextLabel = kind === 'duo' ? 'DUO BOSS WAVE'
            : kind === 'boss' ? 'BOSS WAVE'
            : kind === 'miniboss' ? 'MINI-BOSS WAVE'
            : `WAVE ${nextWave}`;
        const counts = sanitizePerkCounts(this.wavePerks);
        const cards = [];
        for (const key of offer) {
            const perk = WAVE_PERK_BY_KEY[key];
            if (perk) {
                cards.push({
                    key, icon: perk.icon, name: perk.name,
                    desc: perk.desc,
                    foot: perk.consumable ? 'one-time'
                        : `stack ${counts[key] ?? 0}/${perk.maxStacks}`
                            + ` \u2192 ${(counts[key] ?? 0) + 1}/${perk.maxStacks}`,
                });
                continue;
            }
            const def = runDraftCardDef(key);
            if (def) {
                cards.push({
                    key, icon: def.icon, name: def.name,
                    desc: def.desc,
                    foot: def.relic
                        ? 'run relic \u2014 this wave run only'
                        : 'one-time',
                });
            }
        }
        this.draftPanel = showDraftPanel({
            id: 'wave-draft-panel',
            ariaLabel: 'Wave draft pick',
            title: 'DRAFT PICK \u2014 CHOOSE 1',
            sub: `Next: ${nextLabel}. Perks and run relics are `
                + 'temporary (this wave run only, expire on '
                + 'death) and apply party-wide. No movement '
                + 'perks, ever.'
                + (canPickDraft ? '' : ' Host is picking\u2026'),
            cards,
            canPick: canPickDraft,
            onPick: (key) => this.pickDraft(key),
            onEscape: () => {
                this.draftPanel = null;
                // Host Escape = take the first card, never
                // strand the run between waves. Programmatic
                // closes (hideDraft: shutdown, exit, pick
                // already made) suppress this — only a real
                // Escape auto-picks.
                if (canPickDraft && !this._suppressDraftAutoPick
                    && run?.mode === 'wave' && run.draftOffer) {
                    this.pickDraft(run.draftOffer[0]);
                }
                // Guest Escape (or a failed auto-pick) closes
                // the panel without hideDraft running, so the
                // reading-the-cards invulnerability would stay
                // on while the guest is back in control waiting
                // for the host. A landed pick already cleared
                // it via hideDraft; clearing again is harmless.
                if (this.player) this.player._pickPanelInvuln = false;
            },
            footer: `Active: ${this.perkSummaryText()}`,
        });
    }

    hideDraft() {
        this._suppressDraftAutoPick = true;
        hideDraftPanel('wave-draft-panel');
        this._suppressDraftAutoPick = false;
        if (this.player) this.player._pickPanelInvuln = false;
        this.draftPanel = null;
    }

    // ---- Perk HUD (icons + stacks + shield) ----
    refreshWavePerkHud() {
        const counts = sanitizePerkCounts(this.wavePerks);
        const shield = Math.floor(this.player?._waveShield ?? 0);
        const keys = Object.keys(counts);
        const relics = sanitizeRunRelics(this.runRelics);
        if (!keys.length && !relics.length && shield <= 0) {
            this.hidePerkHud();
            return;
        }
        if (!this.perkHudEl) {
            const el = document.createElement('div');
            el.id = 'wave-perk-hud';
            el.setAttribute('role', 'status');
            el.setAttribute('aria-label', 'Wave draft perks');
            el.style.cssText = [
                'position:fixed', 'z-index:15', 'pointer-events:none',
                'left:calc(env(safe-area-inset-left, 0px) + 12px)',
                'top:calc(env(safe-area-inset-top, 0px) + 214px)',
                'max-width:min(52vw,320px)', 'box-sizing:border-box',
                'display:flex', 'flex-wrap:wrap', 'gap:4px',
                'font:700 13px system-ui,sans-serif', 'color:#fff',
            ].join(';');
            document.body.appendChild(el);
            this.perkHudEl = el;
        }
        this.perkHudEl.textContent = '';
        const chip = (text) => {
            const c = document.createElement('span');
            c.className = 'wave-perk-chip';
            c.textContent = text;
            c.style.cssText = 'padding:4px 8px;'
                + 'background:rgba(16,16,28,.88);'
                + 'border:1px solid #67e8f9;border-radius:999px';
            this.perkHudEl.appendChild(c);
        };
        for (const key of keys) {
            const def = WAVE_PERK_BY_KEY[key];
            if (def) chip(`${def.icon} ×${counts[key]}`);
        }
        for (const key of relics) {
            const def = runDraftCardDef(`runrelic_${key}`);
            if (def) chip(`${def.icon} ${def.name}`);
        }
        if (shield > 0) chip(`🛡 ${shield}`);
    }

    hidePerkHud() {
        this.perkHudEl?.remove();
        this.perkHudEl = null;
        document.getElementById('wave-perk-hud')?.remove();
    }

    // ---- Decoy turret pulse ----
    // Anchors at the player's position each wave. Telegraph
    // ring 600ms before each pulse (fair, visible to guests —
    // the ring is drawn locally on every client from the same
    // party-wide counts). Damage is host-authoritative; guests
    // draw the visual mirror only. The decoy does not draw
    // enemy aggro (no AI change — flagged provisional).
    anchorTurret() {
        const period = perkTurretPeriodMs(this);
        if (!period || !this.player) {
            this.clearTurret();
            return;
        }
        this._turret = {
            x: this.player.x, y: this.player.y,
            nextAt: performance.now() + period,
            teleShown: false,
        };
    }

    clearTurret() {
        this._turret = null;
        this._turretG?.destroy();
        this._turretG = null;
    }

    tickWaveTurret() {
        const turret = this._turret;
        const period = perkTurretPeriodMs(this);
        if (!turret || !period) return;
        if (!this._turretG) {
            this._turretG = this.add.graphics().setDepth(855);
        }
        const g = this._turretG;
        const now = performance.now();
        g.clear();
        // Turret body + faint radius so the pulse area is
        // always readable, telegraph ring brightens pre-pulse.
        g.fillStyle(0x67e8f9, 0.9);
        g.fillCircle(turret.x, turret.y - 24, 12);
        g.lineStyle(2, 0x67e8f9, 0.35);
        g.strokeCircle(turret.x, turret.y - 24, PERK_TURRET_RADIUS);
        if (now >= turret.nextAt - PERK_TURRET_TELE_MS) {
            g.lineStyle(5, 0xfacc15, 0.95);
            g.strokeCircle(turret.x, turret.y - 24, PERK_TURRET_RADIUS);
        }
        if (now < turret.nextAt) return;
        turret.nextAt = now + period;
        // Pulse flash on every client; damage host-only.
        g.lineStyle(8, 0xffffff, 0.95);
        g.strokeCircle(turret.x, turret.y - 24, PERK_TURRET_RADIUS);
        if (!this.canPick()) return;
        const dmg = perkTurretDamage(this);
        for (const { group, zap } of this.attackableGroups ?? []) {
            if (!zap) continue;
            for (const t of group.getChildren()) {
                if (t.dead || !t.active) continue;
                if (Math.hypot(t.x - turret.x, t.y - (turret.y - 24))
                    > PERK_TURRET_RADIUS) continue;
                if (!hasLineOfSight(this, turret.x, turret.y - 24,
                    t.x, t.y)) continue;
                t.TakeDamage((t.x - turret.x) * 2, -120, dmg, 300,
                    false, true, 'waveperk');
            }
        }
    }

    // Spawn one roster boss on the run's terms: phase entry,
    // overclocked cycle rate, hits-landed observer, die hook.
    spawnArenaBoss(def, x, y) {
        const boss = this.spawnManager[def.method](x, y);
        if (!boss) return null;
        if (run.mode === 'practice') applyPhaseEntry(boss, run.phase);
        // Bestiary fastest/no-hit (Pillar 5): clock from the
        // segment start (death-restart keeps the original, like
        // the split), standard terms only — phase practice,
        // modifiers, or a death this segment void the record
        // (kill count still lands via the die hook).
        boss._bestiaryFightStartAt = run.bossStartedAt ?? performance.now();
        boss._bestiaryRecordTime = run.phase === 1
            && run.mods.length === 0 && !(run.bossDeaths > 0);
        boss._bestiaryTookHit = false;
        boss._bestiaryLastHealth = this.player?.health ?? null;
        if ((run.mods.includes('overclocked')
                || run.mods.includes('overclocked2'))
            && typeof boss.rateMult === 'number') {
            boss.rateMult *= arenaTeleRateMult(this);
        }
        // Hits-landed observer (breakdown card): count landed
        // hits only — guarded hits return false and don't count.
        // Pooled bosses keep their original TakeDamage; the
        // wrapper is replaced per spawn, never stacked.
        boss._arenaOrigTakeDamage ??= boss.TakeDamage;
        const orig = boss._arenaOrigTakeDamage;
        boss.TakeDamage = (...args) => {
            const ok = orig.apply(boss, args);
            if (ok && run) run.hitsLanded++;
            return ok;
        };
        const onDie = () => this.onBossKilled(def);
        boss.once('die', onDie);
        this.events.once('shutdown', () => boss.off?.('die', onDie));
        return boss;
    }

    spawnCurrent() {
        if (run.mode === 'coop') {
            // Death restart / adoption: rebuild the encounter's
            // live entities from the surviving state (progress,
            // charge, lantern and timer carry across).
            this.spawnCoopEntities();
            return;
        }
        if (run.mode === 'wave') {
            // Death restart mid-wave: retry the current wave.
            this.spawnWave();
            return;
        }
        const def = ARENA_BOSSES[run.order[run.index]];
        // Split clock starts at first spawn of this boss; a
        // death-restart respawn keeps the original start, so the
        // split honestly includes the death.
        if (run.bossStartedAt == null) {
            run.bossStartedAt = performance.now();
            run.bossDeaths = 0;
        }
        // Tag-Team Duo (practice): the next roster boss joins.
        // Both spawn on the same probe column (offset in Y only)
        // so computeArena derives identical arena bounds for
        // both; netIds differ by type, so guests puppet both
        // through the normal constructs sync — duo is MP-safe.
        if (run.mode === 'practice' && arenaDuoOffset(run.mods)) {
            const partner = ARENA_BOSSES[(run.order[0]
                + arenaDuoOffset(run.mods)) % ARENA_BOSSES.length];
            // Death-restart mid-duo respawns only the boss
            // still standing (duoDown carries across the restart).
            this.currentBoss = run.duoDown.includes(def.key)
                ? null : this.spawnArenaBoss(def, BOSS_X, BOSS_Y - 120);
            this.partnerBoss = run.duoDown.includes(partner.key)
                ? null : this.spawnArenaBoss(
                    partner, BOSS_X, BOSS_Y + 120);
            this.banner(`${def.label} + ${partner.label}`, 24);
            return;
        }
        this.currentBoss = this.spawnArenaBoss(def, BOSS_X, BOSS_Y);
        this.partnerBoss = null;
    }

    onBossKilled(def) {
        if (!run) return;
        if (run.mode === 'coop') {
            // Divided Choir boss: the state machine sees
            // bossAlive=false next tick and succeeds.
            if (this.currentBoss?.dead) this.currentBoss = null;
            return;
        }
        const now = performance.now();
        const splitMs = run.bossStartedAt != null
            ? Math.round(now - run.bossStartedAt) : null;
        if (run.mode === 'wave') {
            run.waveBossesLeft = Math.max(
                0, (run.waveBossesLeft ?? 1) - 1);
            if (this.currentBoss?.dead) this.currentBoss = null;
            if (this.partnerBoss?.dead) this.partnerBoss = null;
            if (run.waveBossesLeft > 0) {
                this.banner(`${def.label} DOWN — ONE LEFT`, 24);
                return;
            }
            // Mini-boss down with escort alive: the wave clears
            // when tickWave sees queue + field empty.
            const escortAlive = run.queue.length
                || [...(this.spawnManager?.netEnemies.values() ?? [])]
                    .some((e) => e.active && !e.dead);
            if (waveKind(run.wave) === 'miniboss' && escortAlive) {
                this.banner('MINI-BOSS DOWN — CLEAR THE ESCORT', 24);
                return;
            }
            this.onWaveCleared();
            return;
        }
        if (run.mode === 'practice') {
            if (splitMs != null) {
                run.splits.push({ label: def.label, ms: splitMs });
            }
            run.duoDown.push(def.key);
            run.duoLeft--;
            if (run.duoLeft > 0) {
                // Next split segment starts at this kill.
                run.bossStartedAt = now;
                this.banner(`${def.label} DOWN — ONE LEFT`, 24);
                return;
            }
            run.bossStartedAt = null;
            const ms = Math.round(now - run.startedAt);
            lastPractice = { index: run.order[0], ms,
                phase: run.phase, mods: [...run.mods] };
            // PB keys to the PICKED boss (duo's last kill is the
            // partner — keying to it split duo PBs by kill order).
            const isBest = this.recordPracticeResult(run.spec, ms);
            run.pbGhost?.finish(ms, isBest);
            GameManager.save();
            this.banner(`${def.label} DOWN ${fmtMs(ms)}`
                + `${isBest ? ' — NEW BEST' : ''}`);
            const card = {
                title: ARENA_BOSSES[run.order[0]].label
                    + (arenaDuoOffset(run.mods)
                        ? ` + ${ARENA_BOSSES[(run.order[0]
                            + arenaDuoOffset(run.mods))
                            % ARENA_BOSSES.length].label}` : '')
                    + (run.phase > 1 ? ` — PHASE ${run.phase}` : '')
                    + (run.mods.length
                        ? ` · ${run.mods.map((m) => ARENA_MODIFIERS
                            .find((d) => d.key === m)?.label ?? m)
                            .join(' + ')}` : ''),
                totalMs: ms, splits: [...run.splits],
                damageTaken: run.damageTaken,
                hitsLanded: run.hitsLanded,
                medal: null, isBest,
                badges: run.mods.map((m) => ARENA_MODIFIERS
                    .find((d) => d.key === m)?.label ?? m),
            };
            this.showBreakdown({ ...card, badges: [...card.badges,
                ...masteryBadges(GameManager.flags.bestiary)] });
            this.sendBreakdown('breakdown', {
                launch: run.spec, ...card, medalKey: null,
            });
            run?.pbGhost?.cancel();
            run = null;
            this.time.delayedCall(1200, () => this.showMenu());
            return;
        }
        run.bossStartedAt = null;
        if (splitMs != null) {
            run.splits.push({ label: def.label, ms: splitMs });
        }
        run.index++;
        if (run.index >= run.order.length) {
            const ms = Math.round(now - run.startedAt);
            const medal = medalForOrder(run.order, ms);
            const isBest = this.recordGauntletResult(
                run.spec, ms, medal);
            run.pbGhost?.finish(ms, isBest);
            GameManager.save();
            // Trigger-relic milestones (provisional): a full
            // twelve-boss clear (standard/daily/modifier) +
            // silver-or-better. Custom/Random 5 clears do NOT
            // grant them — a 3-boss playlist is not the Rush
            // (flagged for Evan).
            if (run.variant === 'standard'
                || run.variant === 'daily') {
                this.grantMilestoneRelic('arenaRushClear');
                if (medal && (MEDAL_RANK[medal.key] ?? 0)
                    >= MEDAL_RANK.silver) {
                    this.grantMilestoneRelic('arenaRushSilver');
                }
                if (medal && (MEDAL_RANK[medal.key] ?? 0)
                    >= MEDAL_RANK.gold) {
                    this.grantMilestoneRelic('arenaRushGold');
                }
            }
            // Milestone 2: Forked Tongue sources from a real
            // Custom Gauntlet (5+ bosses), not the Rush — the
            // custom playlist is its own feat (provisional).
            if (run.variant === 'custom'
                && run.order.length >= 5) {
                this.grantMilestoneRelic('arenaCustom5');
            }
            // Milestone D (provisional): Counterbell from a
            // Random 5 clear, Grounding Knot from a deep
            // Custom Gauntlet (8+).
            if (run.variant === 'random5') {
                this.grantMilestoneRelic('arenaRandom5');
            }
            if (run.variant === 'custom'
                && run.order.length >= 8) {
                this.grantMilestoneRelic('arenaCustom8');
            }
            // Milestone C (provisional): Star Chart from a
            // deep Custom Gauntlet (12+), Patient Fuse from a
            // Daily Rush clear, Twin Ledger from any gauntlet
            // clear under a challenge modifier.
            if (run.variant === 'custom'
                && run.order.length >= 12) {
                this.grantMilestoneRelic('arenaCustom12');
            }
            if (run.variant === 'custom'
                && run.order.length >= 15) {
                this.grantMilestoneRelic('arenaCustom15');
            }
            if (run.variant === 'custom'
                && run.order.length >= 20) {
                this.grantMilestoneRelic('arenaCustom20');
            }
            if (run.variant === 'custom'
                && run.order.length >= 25) {
                this.grantMilestoneRelic('arenaCustom25');
            }
            if (run.variant === 'custom'
                && run.order.length >= 30) {
                this.grantMilestoneRelic('arenaCustom30');
            }
            if (run.variant === 'daily') {
                this.grantMilestoneRelic('arenaDailyClear');
            }
            if (run.mods.length >= 1) {
                this.grantMilestoneRelic('arenaModifierClear');
            }
            const title = run.variant === 'daily' ? 'DAILY BOSS RUSH'
                : run.variant === 'custom'
                    ? `CUSTOM GAUNTLET (${run.order.length})`
                    : run.variant === 'random5'
                        ? `RANDOM 5 — ${run.seed}`
                        : 'BOSS RUSH';
            this.banner(
                `${title} CLEAR ${fmtMs(ms)}`
                + `${medal ? ` — ${medal.label}` : ''}`
                + `${isBest ? ' — NEW BEST' : ''}`, 24);
            const card = {
                title: title
                    + (run.mods.length
                        ? ` · ${run.mods.map((m) => ARENA_MODIFIERS
                            .find((d) => d.key === m)?.label ?? m)
                            .join(' + ')}` : ''),
                totalMs: ms, splits: [...run.splits],
                damageTaken: run.damageTaken,
                hitsLanded: run.hitsLanded,
                medal, isBest,
                badges: run.mods.map((m) => ARENA_MODIFIERS
                    .find((d) => d.key === m)?.label ?? m),
            };
            this.showBreakdown({ ...card, badges: [...card.badges,
                ...masteryBadges(GameManager.flags.bestiary)] });
            this.sendBreakdown('breakdown', {
                launch: run.spec, ...card,
                medalKey: medal?.key ?? null,
            });
            run?.pbGhost?.cancel();
            run = null;
            this.time.delayedCall(1600, () => this.showMenu());
            return;
        }
        this.banner(
            `${def.label} DOWN${splitMs != null ? ` ${fmtMs(splitMs)}` : ''}`
            + ` — ${run.index + 1}/${run.order.length}`
            + ` · ${fmtMs(now - run.startedAt)}`, 22);
        this.player.health = this.player.healthMax;
        // Host/solo spawns the next; a guest waits for the puppet.
        if (this.canPick()) {
            this.time.delayedCall(2200, () => { if (run) this.spawnCurrent(); });
        }
    }

    banner(text, fontSize = 30) {
        // Long banners (RUSH CLEAR + medal + NEW BEST) at a fixed
        // 24-30px ran off both edges of a 360px phone. Shrink
        // toward a 15px floor by estimated glyph width (~0.62em
        // for bold caps), then word-wrap inside the viewport so
        // even the floor size wraps instead of clipping.
        const maxW = Math.max(200, this.scale.width - 24);
        const fit = Math.floor(maxW / Math.max(1, text.length * 0.62));
        const size = Math.max(15, Math.min(fontSize, fit));
        const t = this.add.text(this.scale.width / 2, this.scale.height * 0.24,
            text, {
                fontSize: `${size}px`, color: '#ffd76a', fontStyle: 'bold',
                stroke: '#000000',
                strokeThickness: Math.max(3, Math.min(7, size / 4)),
                align: 'center',
                wordWrap: { width: maxW, useAdvancedWrap: true },
            }).setOrigin(0.5).setScrollFactor(0).setDepth(2000);
        this.tweens.add({
            targets: t, alpha: 0, delay: 1400, duration: 600,
            onComplete: () => t.destroy(),
        });
        return t;
    }

    // ---- Post-fight breakdown card (Arena 2.0) ----
    // Non-modal by design: it never gates game input, touch, or
    // the respawn flow — the menu returns underneath it and the
    // card dismisses by its 44px close button, by starting the
    // next fight, or on scene shutdown. Phone-readable: capped
    // width, internal scroll for nine splits.
    showBreakdown({ title, totalMs, splits, damageTaken,
        hitsLanded, medal, isBest, badges, statPrefix = '',
        extraRows = [], autoMs = 0 }) {
        this.hideBreakdown();
        const card = document.createElement('div');
        card.id = 'boss-arena-breakdown';
        card.setAttribute('role', 'status');
        card.setAttribute('aria-label', 'Fight breakdown');
        card.style.cssText = [
            'position:fixed', 'left:50%', 'top:calc(env(safe-area-inset-top, 0px) + 52px)',
            'transform:translateX(-50%)', 'z-index:19',
            'width:min(92vw,420px)', 'max-height:62vh', 'max-height:62dvh',
            'overflow-y:auto', 'box-sizing:border-box',
            'padding:14px 16px', 'background:rgba(16,16,28,.96)',
            'border:2px solid #ffd76a', 'border-radius:14px',
            'color:#fff', 'font:600 15px system-ui,sans-serif',
        ].join(';');
        const head = document.createElement('div');
        head.textContent = title;
        head.style.cssText = 'font-size:19px;font-weight:800;'
            + 'text-align:center;margin-bottom:6px;overflow-wrap:anywhere';
        card.appendChild(head);
        const row = (label, value, strong) => {
            const el = document.createElement('div');
            el.style.cssText = 'display:flex;justify-content:space-between;'
                + 'gap:12px;padding:3px 0;'
                + (strong ? 'font-weight:800;color:#ffd76a' : '');
            const l = document.createElement('span');
            l.textContent = label;
            const v = document.createElement('span');
            v.textContent = value;
            el.append(l, v);
            card.appendChild(el);
        };
        row('Total time', fmtMs(totalMs)
            + (isBest ? ' — NEW BEST' : ''), true);
        for (const split of splits ?? []) {
            row(split.label.replace('THE ', ''), fmtMs(split.ms));
        }
        row(statPrefix ? `${statPrefix}damage taken`
                : 'Damage taken',
            String(Math.round(damageTaken ?? 0)));
        row(statPrefix ? `${statPrefix}hits landed`
                : 'Hits landed', String(hitsLanded ?? 0));
        for (const [label, value] of extraRows) row(label, value);
        const badgeLine = [
            ...(damageTaken === 0 ? ['★ NO-HIT'] : []),
            ...(medal ? [`🏅 ${medal.label}`] : []),
            ...(badges ?? []).map((b) => `◆ ${b}`),
        ];
        if (badgeLine.length) {
            const el = document.createElement('div');
            el.textContent = badgeLine.join('  ·  ');
            el.style.cssText = 'text-align:center;margin:8px 0 2px;'
                + 'color:#ffd76a;font-weight:800;overflow-wrap:anywhere';
            card.appendChild(el);
        }
        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = 'CLOSE';
        close.style.cssText = [
            'display:block', 'width:100%', 'min-height:48px',
            'margin:10px 0 0', 'padding:10px 14px',
            'box-sizing:border-box',
            'font:700 16px system-ui,sans-serif', 'color:#fff',
            'background:#26263a', 'border:2px solid #55557a',
            'border-radius:10px', 'cursor:pointer',
            'touch-action:manipulation',
        ].join(';');
        close.addEventListener('click', () => this.hideBreakdown());
        card.appendChild(close);
        document.body.appendChild(card);
        this.breakdownCard = card;
        if (autoMs > 0) {
            // Wave cards auto-dismiss so they never gate the
            // next wave; only dismiss THIS card instance.
            setTimeout(() => {
                if (this.breakdownCard === card) this.hideBreakdown();
            }, autoMs);
        }
    }

    hideBreakdown() {
        this.breakdownCard?.remove();
        this.breakdownCard = null;
        document.getElementById('boss-arena-breakdown')?.remove();
    }

    // ---- Co-op encounters (Milestone 3) ----
    // Split-role objective fights; rules live in the pure
    // coopEncounters.js state machine, this scene owns
    // spawning, markers/HUD, and the host->guest snapshot wire.
    buildCoopSection(panel, btn) {
        const head = document.createElement('div');
        head.textContent = 'CO-OP ENCOUNTERS — SPLIT ROLES';
        head.style.cssText = 'font-size:16px;font-weight:800;'
            + 'text-align:center;margin:14px 0 4px';
        panel.appendChild(head);
        const note = document.createElement('div');
        note.id = 'arena-coop-note';
        note.textContent = this.coopPresent()
            ? 'Two players, different jobs. Launches wait for '
                + 'ready-up; your role shows in the HUD.'
            : 'Solo runs the scaled variant (no hard lock). '
                + 'Bring a partner for the split-role version.';
        note.style.cssText = 'text-align:center;font-size:13px;'
            + 'opacity:.9;margin-bottom:6px;overflow-wrap:anywhere';
        panel.appendChild(note);
        COOP_ENCOUNTERS.forEach((def, i) => {
            const pb = this.modBest(`coop:${def.key}:`
                + (this.coopPresent() ? 'coop' : 'scaled'));
            const b = btn(`🤝 ${def.name} — ${def.tagline}`
                + `${pb ? ` (best ${fmtMs(pb.ms)})` : ''}`,
                () => this.startCoopEncounter(i), true);
            b.id = `arena-coop-${def.key}`;
            b.className = 'arena-coop-pick';
            b.title = `${def.coopNote} ${def.soloNote}`;
        });
    }

    recordCoopResult(spec, ms) {
        const def = COOP_ENCOUNTERS[spec.order?.[0]];
        if (!def) return false;
        return this.recordModBest(`coop:${def.key}:`
            + (spec.coopScaled ? 'scaled' : 'coop'), ms);
    }

    startCoopEncounter(index, opts = {}) {
        if (!this.canPick()) return false;
        if (run) return false;
        if (this.currentBoss?.active && !this.currentBoss.dead) {
            return false;
        }
        const def = COOP_ENCOUNTERS[index];
        if (!def) return false;
        const coop = this.coopPresent();
        const spec = {
            mode: 'coop', variant: 'standard', order: [index],
            phase: 1, mods: [], dateKey: null, seed: null,
            runId: opts.runId ?? newRunId(),
            label: `CO-OP — ${def.name}`,
            coopScaled: !coop,
        };
        if (coop && !opts.readyApproved && !opts.adopt) {
            return this.requestReadyLaunch(spec);
        }
        const created = createCoopState(def.key, { coop });
        if (!created) return false;
        this.arenaModifiers = [];
        this.clearWavePerks();
        if (this.player) {
            this.player.setStats();
            this.player.health = this.player.healthMax;
            GameManager.stats.health = this.player.healthMax;
        }
        this.hideBreakdown();
        run = {
            mode: 'coop', variant: 'standard', order: [index],
            index: 0, startedAt: performance.now(),
            bossStartedAt: performance.now(), splits: [],
            phase: 1, mods: [], modKey: '',
            damageTaken: 0, hitsLanded: 0, duoLeft: 1,
            bossDeaths: 0, coopKey: def.key,
            coop: created.state, coopEnemies: {},
            coopAdds: new Set(), coopSyncAt: 0,
            spec, runId: spec.runId,
        };
        if (opts.adopt) this.overlayCoopSnapshot(opts.adopt);
        this.hideMenu();
        this.sendLaunch(spec);
        this.applyCoopEvents(opts.adopt
            ? this.coopRespawnEvents() : created.events);
        const role = def.roles.find(
            (r) => r.key === run.coop.roles.host);
        this.banner(`${def.name} — YOU: ${role?.label ?? ''}`
            + `${run.coop.scaled ? ' (SCALED SOLO)' : ''}`, 24);
        this.sendCoopSnapshot(true);
        return true;
    }

    // Host left mid-encounter: the guest adopts from the last
    // snapshot instead of soft-locking. Progress/timer/roles
    // carry; entities respawn locally; alone => scaled.
    adoptCoopEncounter() {
        const snap = guestRun?.coop;
        const index = guestRun?.order?.[0];
        if (!snap || !COOP_ENCOUNTERS[index]) return false;
        const startedAt = guestRun.startedAt;
        const ok = this.startCoopEncounter(index,
            { adopt: snap, readyApproved: true });
        if (ok) guestRun = null;
        if (ok && run) {
            run.startedAt = startedAt;
            this.banner('HOST LEFT — YOU LEAD (SCALED)', 24);
        }
        return ok;
    }

    overlayCoopSnapshot(snap) {
        const state = run.coop;
        state.round = snap.round;
        state.timerMs = snap.timerMs;
        state.windowMs = snap.windowMs;
        state.shielded = snap.shielded;
        if (snap.lit) state.lit = snap.lit; // Signal Plates adoption
        // Divided Choir adoption (Milestone A fix 3): without
        // these the fresh state respawned a full-HP boss even
        // if the host had nearly killed it — or killed it.
        state.bossAlive = snap.bossAlive;
        state.bossHpFrac = snap.bossHpFrac;
        state.charge = snap.charge;
        if (state.relay && snap.relay) {
            state.relay = { ...snap.relay };
        }
        state.roles = { ...snap.roles };
        if (state.lantern && snap.lantern) {
            state.lantern.x = snap.lantern.x;
            state.lantern.hp = snap.lantern.hp;
        }
        for (const t of state.targets) {
            const s = snap.targets.find((x) => x.slot === t.slot);
            if (s) {
                t.alive = s.alive;
                t.pending = s.pending;
                t.hpFrac = s.hpFrac;
            }
        }
        // Alone after adoption: scaled rules from here.
        if (!this.coopPresent()) {
            const events = [];
            setScaled(state, events);
            run.spec.coopScaled = true;
        }
        state.objective = snap.objective;
    }

    coopRespawnEvents() {
        const events = run.coop.targets.filter((t) => t.alive)
            .map((t) => ({ type: 'spawnTarget', slot: t.slot,
                hpFrac: t.hpFrac }));
        if (run.coop.bossAlive) events.push({ type: 'spawnBoss',
            hpFrac: run.coop.bossHpFrac });
        return events;
    }

    spawnCoopEntities() {
        run.coopEnemies = {};
        run.coopAdds = new Set();
        this.applyCoopEvents(this.coopRespawnEvents());
        this.sendCoopSnapshot(true);
    }

    spawnCoopEnemy(type, x, y, hp) {
        const METHODS = {
            clapper: 'spawnClapper', prism: 'spawnPrism',
            kite: 'spawnKite', tick: 'spawnTick',
            duck: 'spawnDuck', mirrorling: 'spawnMirrorling',
            latch: 'spawnLatch', urchin: 'spawnUrchin',
            pennant: 'spawnPennant', sluice: 'spawnSluice',
            trowel: 'spawnTrowel', kiln: 'spawnKiln',
        };
        const enemy = this.spawnManager[METHODS[type]]?.(x, y);
        if (!enemy) return null;
        if (hp && hp > 0) {
            enemy.maxHealth = Math.round(hp);
            enemy.health = Math.round(hp);
            enemy.updateHealthBar?.();
        }
        if (type === 'duck') enemy.off?.('die');
        return enemy;
    }

    applyCoopEvents(events) {
        if (!run || run.mode !== 'coop') return;
        const def = COOP_BY_KEY[run.coopKey];
        for (const ev of events ?? []) {
            if (ev.type === 'spawnTarget') {
                const target = run.coop.targets.find(
                    (t) => t.slot === ev.slot);
                if (!target) continue;
                const hp = def.targetHp
                    * (ev.hpFrac ?? target.hpFrac ?? 1);
                const enemy = this.spawnCoopEnemy(
                    def.targetType, target.x, target.y,
                    Math.max(10, hp));
                if (enemy) {
                    run.coopEnemies[ev.slot] = enemy;
                    target.netId = enemy.netId ?? null;
                }
            } else if (ev.type === 'removeTarget') {
                // Mirror Hunt swap: despawn the lit mirror
                // without a kill (no bounty/death broadcast
                // as a kill — deactivate is the pooled
                // removal path guests already mirror).
                const e = run.coopEnemies[ev.slot];
                if (e?.active && !e.dead) e.deactivate?.();
                delete run.coopEnemies[ev.slot];
            } else if (ev.type === 'spawnBoss') {
                const bossDef = { key: 'miniboss',
                    method: 'spawnMiniboss',
                    label: 'THE DIVIDED CHOIR' };
                this.currentBoss = this.spawnArenaBoss(
                    bossDef, BOSS_X, 900);
                if (this.currentBoss && ev.hpFrac
                    && ev.hpFrac < 1) {
                    this.currentBoss.health = Math.max(1,
                        Math.floor(this.currentBoss.maxHealth
                            * ev.hpFrac));
                    this.currentBoss.updateHealthBar?.();
                }
                // Shield gate: re-wrapped on EVERY spawn
                // (Milestone A fix 2). spawnArenaBoss resets
                // TakeDamage to orig+hits-observer per spawn,
                // which silently stripped the shield wrapper
                // while the old _coopShieldWrapped flag stayed
                // set, so a respawned Choir boss was hittable
                // through its shield. Wrapping the just-reset
                // function once here cannot stack wrappers.
                const boss = this.currentBoss;
                if (boss) {
                    boss._coopShieldWrapped = true;
                    const orig = boss.TakeDamage;
                    boss.TakeDamage = (...args) => {
                        if (run?.mode === 'coop'
                            && run.coop.shielded
                            && !boss.dead) {
                            if (performance.now()
                                > (this._coopShieldBannerAt ?? 0)) {
                                this._coopShieldBannerAt
                                    = performance.now() + 2500;
                                this.banner('SHIELDED — BREAK '
                                    + 'THE CONDUITS', 20);
                            }
                            return false;
                        }
                        return orig.apply(boss, args);
                    };
                }
                run.coop.bossNetId
                    = this.currentBoss?.netId ?? null;
            } else if (ev.type === 'spawnAdds') {
                ev.types.forEach((type, i) => {
                    const baseX = ev.x ?? (i === 0 ? 640 : 1376);
                    const x = ev.x
                        ? baseX + (i === 0 ? -280 : 280)
                        : baseX;
                    const y = type === 'kite'
                        || type === 'pennant' ? 760 : 1080;
                    const add = this.spawnCoopEnemy(type, x, y);
                    if (add) run.coopAdds.add(add);
                });
            } else if (ev.type === 'message') {
                this.banner(ev.text, 22);
            } else if (ev.type === 'success') {
                this.finishCoop(true);
            } else if (ev.type === 'failed') {
                this.finishCoop(false, ev.reason);
            }
        }
        if (events?.length) this.sendCoopSnapshot(true);
    }

    finishCoop(success, reason) {
        if (!run || run.mode !== 'coop') return;
        const def = COOP_BY_KEY[run.coopKey];
        const ms = Math.round(performance.now() - run.startedAt);
        const scaled = run.coop.scaled;
        run.spec.coopScaled = scaled;
        // Clear leftover encounter entities so the menu/next
        // fight starts clean (arena rewards already suppressed).
        for (const e of [...Object.values(run.coopEnemies),
            ...run.coopAdds]) {
            if (e?.active && !e.dead) e.die?.(this.player);
        }
        if (this.currentBoss?.active && !this.currentBoss.dead) {
            this.currentBoss.die?.(this.player);
            this.currentBoss = null;
        }
        this.sendCoopSnapshot(true);
        if (success) {
            // Halo Reliquary milestone (provisional sourcing;
            // scaled solo counts, flagged for Evan).
            this.grantMilestoneRelic('arenaCoopClear');
            const isBest = this.recordCoopResult(run.spec, ms);
            GameManager.save();
            const card = {
                title: `CO-OP — ${def.name}`
                    + (scaled ? ' (SCALED SOLO)' : ''),
                totalMs: ms,
                splits: [{ label: def.name, ms }],
                damageTaken: run.damageTaken,
                hitsLanded: run.hitsLanded, medal: null, isBest,
                badges: [scaled ? 'SCALED SOLO' : 'CO-OP',
                    ...def.roles.map((r) => r.label)],
            };
            this.showBreakdown({ ...card,
                badges: [...card.badges,
                    ...masteryBadges(GameManager.flags.bestiary)] });
            this.sendBreakdown('breakdown', {
                launch: run.spec, ...card, medalKey: null,
            });
            this.banner(`${def.name} CLEAR ${fmtMs(ms)}`, 24);
        } else {
            this.banner(reason === 'lantern'
                ? 'LANTERN SHATTERED — RETRY FROM MENU'
                : reason === 'ward'
                    ? 'WARD SHATTERED — RETRY FROM MENU'
                    : 'TIME UP — RETRY FROM MENU', 24);
        }
        run = null;
        this.hideCoopHud();
        this.clearCoopMarkers();
        this.time.delayedCall(1400, () => {
            if (this.sys?.isActive() && !run && !guestRun) {
                this.showMenu();
            }
        });
    }

    sendCoopSnapshot(force = false) {
        if (!run || run.mode !== 'coop') return;
        const now = performance.now();
        if (!force && now < (run.coopSyncAt ?? 0)) return;
        run.coopSyncAt = now + 250;
        this.network?.sendArena?.({
            kind: 'coop', launch: run.spec,
            snapshot: coopSnapshot(run.coop),
        });
    }

    // Host/solo tick + guest adoption check. Guests never tick
    // the state machine; they render the host snapshot.
    tickCoopEncounter(delta) {
        if (!run || run.mode !== 'coop') {
            if (guestRun?.mode === 'coop' && !guestRun.coop
                && this.canPick()
                && performance.now() - guestRun.startedAt > 5000) {
                // Host vanished before the first snapshot:
                // nothing to adopt, back to the menu.
                guestRun = null;
                this.banner('HOST LEFT — ENCOUNTER CLEARED', 22);
                this.showMenu();
                return;
            }
            if (guestRun?.mode === 'coop' && guestRun.coop
                && guestRun.coop.phase === 'active'
                && this.canPick()) {
                // I am host/alone now and the host's encounter
                // is still live: adopt it, never soft-lock.
                this.adoptCoopEncounter();
            }
            return;
        }
        const state = run.coop;
        const events = [];
        if (state.coop && !this.coopPresent()) {
            setScaled(state, events);
        }
        const players = [{
            role: state.roles.host,
            x: this.player?.x ?? 0, y: this.player?.y ?? 0,
            alive: !!this.player?.alive,
            downed: !!this.player?.downed,
        }];
        for (const id of this.coopOthers()) {
            const ghost = this.network.otherPlayers[id];
            players.push({
                role: state.roles.guest,
                x: ghost.x, y: ghost.y,
                alive: !ghost.isDead, downed: !!ghost.isDowned,
            });
        }
        const targets = {};
        for (const t of state.targets) {
            const e = run.coopEnemies[t.slot];
            targets[t.slot] = e ? {
                alive: !!e.active && !e.dead,
                hpFrac: e.health / Math.max(1, e.maxHealth),
                x: e.x, y: e.y, netId: e.netId ?? null,
            } : { alive: false, hpFrac: 0 };
        }
        const adds = [...run.coopAdds]
            .filter((e) => e.active && !e.dead);
        const lanternThreats = state.lantern
            ? adds.filter((e) => Math.hypot(
                e.x - state.lantern.x,
                e.y - state.lantern.y) <= 85).length
            : 0;
        events.push(...tickCoop(state, {
            dtMs: delta, players, targets,
            boss: state.key === 'dividedChoir' ? {
                alive: !!this.currentBoss?.active
                    && !this.currentBoss.dead,
                hpFrac: this.currentBoss
                    ? this.currentBoss.health
                        / Math.max(1, this.currentBoss.maxHealth)
                    : 0,
                netId: this.currentBoss?.netId ?? null,
            } : null,
            addsAlive: adds.length, lanternThreats,
        }));
        this.applyCoopEvents(events);
        this.sendCoopSnapshot();
    }

    // Identity of the live Arena encounter (run + segment),
    // for delayed weapon effects (mortar echo rings) that must
    // not land in the NEXT fight if this one ends first.
    // Null in the lobby / between runs.
    // Guest's current boss index in a gauntlet order,
    // derived from the live boss puppets: a live boss sets
    // the index to its order position (searching forward
    // from the current index first, so a repeated boss type
    // advances; a boss reappearing at an earlier position
    // after a host death-restart corrects it back), and a
    // seen boss disappearing advances it (the kill gap
    // before the next spawn already counts as the next
    // encounter). Non-gauntlet modes keep index 0.
    guestBossIndex() {
        if (!guestRun) return '';
        if (guestRun.mode !== 'gauntlet') {
            return guestRun.index ?? 0;
        }
        const order = guestRun.order ?? [];
        const cur = guestRun.index ?? 0;
        const live = new Set(
            [...(this.spawnManager?.netEnemies.values() ?? [])]
                .filter((e) => e.active && !e.dead)
                .map((e) => e.netType ?? e.name));
        let found = -1;
        for (let k = 0; k < order.length; k++) {
            const i = (cur + k) % order.length;
            if (live.has(ARENA_BOSSES[order[i]]?.key)) {
                found = i;
                break;
            }
        }
        if (found >= 0) {
            guestRun.index = found;
            guestRun._bossSeen = true;
        } else if (guestRun._bossSeen) {
            guestRun._bossSeen = false;
            guestRun.index = Math.min(cur + 1, order.length);
        }
        return guestRun.index ?? 0;
    }

    arenaEncounterId() {
        if (run) {
            return `${run.runId}:${run.mode}:`
                + `${run.index ?? ''}:${run.wave ?? ''}`;
        }
        if (guestRun) {
            // Include the guest's current boss index (was
            // blank): without it a mortar echo detonated on
            // boss N still matched the encounter on boss
            // N+1 and damaged the next fight.
            return `${guestRun.runId}:${guestRun.mode}:`
                + `${this.guestBossIndex()}:${guestRun.wave ?? ''}`;
        }
        return null;
    }

    // Test/debug accessor: live encounter state (host) or
    // guest snapshot, else null.
    coopState() {
        return run?.mode === 'coop' ? run.coop
            : guestRun?.mode === 'coop' ? guestRun.coop ?? null
            : null;
    }

    // Current encounter view for HUD/markers: host state or
    // guest snapshot, plus which role is mine.
    coopView() {
        if (run?.mode === 'coop') {
            return { snap: coopSnapshot(run.coop),
                mine: run.coop.roles.host, host: true };
        }
        if (guestRun?.mode === 'coop' && guestRun.coop) {
            return { snap: guestRun.coop,
                mine: guestRun.coop.roles.guest, host: false };
        }
        return null;
    }

    syncCoopHud() {
        const view = this.coopView();
        if (!view || view.snap.phase !== 'active') {
            if (this.coopHudEl) this.hideCoopHud();
            return;
        }
        const { snap, mine } = view;
        const def = COOP_BY_KEY[snap.key];
        if (!this.coopHudEl) {
            const el = document.createElement('div');
            el.id = 'coop-hud';
            el.setAttribute('role', 'status');
            el.setAttribute('aria-label', 'Co-op encounter');
            el.style.cssText = [
                'position:fixed', 'z-index:17',
                'pointer-events:none', 'box-sizing:border-box',
                'left:calc(env(safe-area-inset-left, 0px) + 8px)',
                'top:calc(env(safe-area-inset-top, 0px) + 46px)',
                'width:min(92vw,420px)', 'padding:6px 10px 8px',
                'background:rgba(16,16,28,.88)',
                'border:2px solid #67e8f9', 'border-radius:12px',
                'color:#fff', 'font:600 14px system-ui,sans-serif',
                'text-align:center',
            ].join(';');
            const head = document.createElement('div');
            head.className = 'coop-hud-head';
            head.style.cssText = 'font-weight:800;'
                + 'overflow-wrap:anywhere';
            const obj = document.createElement('div');
            obj.className = 'coop-hud-objective';
            obj.style.cssText = 'font-size:13px;opacity:.95;'
                + 'overflow-wrap:anywhere';
            const track = document.createElement('div');
            track.style.cssText = 'height:10px;margin-top:5px;'
                + 'background:#26263a;border-radius:999px;'
                + 'overflow:hidden';
            const fill = document.createElement('div');
            fill.className = 'coop-hud-fill';
            fill.style.cssText = 'height:100%;width:0%;'
                + 'background:#67e8f9;border-radius:999px';
            track.appendChild(fill);
            el.append(head, obj, track);
            document.body.appendChild(el);
            this.coopHudEl = el;
            this.coopHudHead = head;
            this.coopHudObj = obj;
            this.coopHudFill = fill;
        }
        const myRole = def.roles.find((r) => r.key === mine);
        const partnerRole = def.roles.find(
            (r) => r.key !== mine);
        const secs = Math.max(0, Math.ceil(snap.timerMs / 1000));
        const timer = `${Math.floor(secs / 60)}:`
            + `${String(secs % 60).padStart(2, '0')}`;
        const window = snap.windowMs != null
            ? ` · ⏱ ${(snap.windowMs / 1000).toFixed(1)}s` : '';
        const extra = snap.key === 'crossfirePlates'
            || (snap.key === 'signalPlates' || snap.key === 'seesawPlates' || snap.key === 'beaconPlates')
            ? ` · charge ${Math.floor(snap.charge)}%`
                + ((snap.key === 'signalPlates' || snap.key === 'seesawPlates' || snap.key === 'beaconPlates')
                    ? ` · ${(snap.lit ?? 'west').toUpperCase()} LIT`
                    : '')
            : (snap.key === 'torchRelay'
                    || (snap.key === 'vaultRelay' || snap.key === 'emberRelay' || snap.key === 'shadowRelay')) && snap.relay
                ? ` · deliveries ${snap.relay.deliveries}`
                    + `/${snap.relay.needed}`
                    + (snap.relay.carrying
                        ? ` · ${(snap.key === 'vaultRelay' || snap.key === 'emberRelay' || snap.key === 'shadowRelay') ? 'key' : 'torch'} → ${snap.relay.to.toUpperCase()}`
                        : '')
                : snap.key === 'wardSiege' && snap.lantern
                    ? ` · ward ${Math.floor(snap.charge)}%`
                        + ` · HP ${Math.ceil(snap.lantern.hp)}`
                    : snap.key === 'lanternEscort' && snap.lantern
                        ? ` · lantern HP ${Math.ceil(snap.lantern.hp)}`
                        : snap.key === 'dividedChoir'
                            ? (snap.shielded ? ' · SHIELDED'
                                : ' · SHIELD DOWN')
                            : ` · round ${snap.round}/${snap.rounds}`;
        const head = `${def.name} · YOU: ${myRole?.label ?? mine}`
            + (snap.scaled ? ' (SCALED SOLO)'
                : ` · PARTNER: ${partnerRole?.label ?? ''}`)
            + ` · ${timer}${window}${extra}`;
        if (this.coopHudHead.textContent !== head) {
            this.coopHudHead.textContent = head;
            this.coopHudHead.style.color
                = myRole?.color ?? '#fff';
        }
        if (this.coopHudObj.textContent !== snap.objective) {
            this.coopHudObj.textContent = snap.objective;
        }
        this.coopHudFill.style.width
            = `${Math.round(snap.progress * 100)}%`;
        if (performance.now() >= (this._coopLayoutAt ?? 0)) {
            this._coopLayoutAt = performance.now() + 250;
            this.layoutCoopHud();
        }
    }

    // Place the co-op HUD in the first HUD-free slot (duo-bars
    // pattern): candidate widths/positions scored against the
    // live HUD boxes. A centred 92vw bar at top overlaps the
    // pause + Arena buttons in 360px portrait (phone-pass
    // 2026-12-26); portrait lands below the minimap instead,
    // landscape stays top-centre.
    layoutCoopHud() {
        const el = this.coopHudEl;
        if (!el) return;
        const vw = window.innerWidth, vh = window.innerHeight;
        const boxes = [];
        const domBox = (sel) => {
            const n = document.querySelector(sel);
            if (!n) return;
            const r = n.getBoundingClientRect();
            if (r.width && r.height
                && getComputedStyle(n).display !== 'none'
                && getComputedStyle(n).visibility !== 'hidden') {
                boxes.push({ left: r.left, right: r.right,
                    top: r.top, bottom: r.bottom });
            }
        };
        domBox('#tc-pause');
        domBox('#minimap');
        domBox('#boss-arena-menubtn');
        domBox('#tc-actions');
        domBox('#wave-perk-hud');
        domBox('#boss-arena-duo-bars');
        const ui = this.scene.get('PlayerUI');
        for (const t of [ui?.fpsText, ui?.scoreText,
            this.timerText]) {
            if (t?.getBounds) {
                const b = t.getBounds();
                if (b.width) boxes.push({ left: b.left,
                    right: b.right, top: b.top, bottom: b.bottom });
            }
        }
        boxes.push({ left: 0, right: 300, top: 150, bottom: 175 });
        // Safe-area insets (Milestone A fix 11): candidate
        // spots are viewport coordinates, so insets must be
        // folded into the spots/bounds themselves — adding
        // the top inset after scoring (the old code) pushed
        // bottom spots off-screen and scored collisions
        // against the wrong rect. env() is not readable
        // directly; measure it off a probe element.
        // Cached per viewport size (rotation changes size):
        // probing forces a reflow and this runs every 250ms.
        const insetKey = `${vw}x${vh}`;
        if (this._coopInsetKey !== insetKey) {
            this._coopInsetKey = insetKey;
            const probe = document.createElement('div');
            probe.style.cssText = 'position:fixed;'
                + 'visibility:hidden;'
                + 'padding:env(safe-area-inset-top, 0px) '
                + 'env(safe-area-inset-right, 0px) '
                + 'env(safe-area-inset-bottom, 0px) '
                + 'env(safe-area-inset-left, 0px)';
            document.body.appendChild(probe);
            const pcs = getComputedStyle(probe);
            this._coopInset = {
                t: parseFloat(pcs.paddingTop) || 0,
                r: parseFloat(pcs.paddingRight) || 0,
                b: parseFloat(pcs.paddingBottom) || 0,
                l: parseFloat(pcs.paddingLeft) || 0,
            };
            probe.remove();
        }
        const inset = this._coopInset;
        const safeW = vw - inset.l - inset.r;
        const widths = [...new Set([
            Math.min(420, safeW - 24), 320, 280, 240,
        ].filter((w) => w >= 240 && w <= safeW - 16))];
        let best = null;
        for (const w of widths) {
            el.style.width = `${w}px`;
            const h = el.offsetHeight;
            const leftX = inset.l + 8;
            const centreX = inset.l + (safeW - w) / 2;
            const spots = [
                [centreX, inset.t + 46],
                [leftX, inset.t + 184], [centreX, inset.t + 184],
                [leftX, inset.t + 260], [centreX, inset.t + 260],
                [leftX, inset.t + 340], [centreX, inset.t + 340],
                [leftX, inset.t + 430], [centreX, inset.t + 430],
                [leftX, vh - inset.b - h - 150],
                [centreX, vh - inset.b - h - 150],
            ];
            for (const [x, y] of spots) {
                if (y < inset.t + 40
                    || y + h > vh - inset.b - 8
                    || x < inset.l + 4
                    || x + w > vw - inset.r - 4) continue;
                const hits = boxes.filter((b) =>
                    x < b.right + 4 && x + w > b.left - 4
                    && y < b.bottom + 4 && y + h > b.top - 4)
                    .length;
                if (!best || hits < best.hits) {
                    best = { x, y, w, hits };
                }
                if (hits === 0) break;
            }
            if (best?.hits === 0) break;
        }
        if (!best) return;
        el.style.width = `${best.w}px`;
        el.style.left = `${Math.round(best.x)}px`;
        el.style.top = `${Math.round(best.y)}px`;
    }

    hideCoopHud() {
        this.coopHudEl?.remove();
        this.coopHudEl = null;
        document.getElementById('coop-hud')?.remove();
    }

    clearCoopMarkers() {
        this._coopG?.clear();
        this._coopG?.destroy();
        this._coopG = null;
        for (const t of this._coopLabels ?? []) t.destroy();
        this._coopLabels = null;
    }

    // World markers: role-coloured rings + labels over targets,
    // plates, lantern, shielded boss, and both players. Drawn
    // from the same snapshot on host and guest, so markers and
    // telegraphs match. Nothing here blocks the player.
    renderCoopMarkers() {
        const view = this.coopView();
        if (!view || view.snap.phase !== 'active') {
            if (this._coopG) this.clearCoopMarkers();
            return;
        }
        const { snap, mine } = view;
        const def = COOP_BY_KEY[snap.key];
        if (!this._coopG) {
            this._coopG = this.add.graphics().setDepth(860);
            this._coopLabels = [];
        }
        const g = this._coopG;
        g.clear();
        const labels = [];
        const colorOf = (role) => parseInt(
            (def.roles.find((r) => r.key === role)?.color
                ?? '#ffffff').slice(1), 16);
        const ring = (x, y, r, role, label, alpha = 0.95) => {
            g.lineStyle(4, colorOf(role), alpha);
            g.strokeCircle(x, y, r);
            g.lineStyle(2, 0xffffff, alpha * 0.7);
            g.strokeCircle(x, y, r + 5);
            labels.push({ x, y: y - r - 16, label,
                color: def.roles.find((q) => q.key === role)
                    ?.color ?? '#fff' });
        };
        for (const t of snap.targets) {
            if (t.pending) {
                ring(t.x, t.y, 46, t.role,
                    `${t.label} (SLEEPING)`, 0.4);
            } else if (t.alive) {
                const puppet = t.netId
                    ? this.spawnManager?.netEnemies.get(t.netId)
                    : null;
                const x = puppet?.active ? puppet.x : t.x;
                const y = puppet?.active ? puppet.y : t.y;
                ring(x, y, 52, t.role,
                    t.role === mine ? `▼ YOUR ${t.label}`
                        : t.label);
            }
        }
        for (const plate of snap.plates) {
            const held = plate.occupied || plate.latchedMs > 0;
            ring(plate.x, plate.y + 30, 58, plate.role,
                `${plate.role === mine ? '▼ YOUR ' : ''}`
                + `${plate.label}${held ? ' ●' : ' ○'}`
                + (plate.latchedMs > 0 && !plate.occupied
                    ? ` ${(plate.latchedMs / 1000).toFixed(0)}s`
                    : ''),
                held ? 1 : 0.65);
        }
        if (snap.lantern && snap.key === 'wardSiege') {
            const ringR = snap.scaled ? 220 : 170;
            g.lineStyle(3, 0xfde68a,
                snap.lantern.moving ? 0.9 : 0.45);
            g.strokeCircle(snap.lantern.x, snap.lantern.y, ringR);
            ring(snap.lantern.x, snap.lantern.y - 30, 30,
                'warden',
                `WARD ${Math.floor(snap.charge)}%`
                + ` · HP ${Math.ceil(snap.lantern.hp)}`);
        } else if (snap.lantern) {
            const ringR = snap.scaled ? 220 : 170;
            g.lineStyle(3, 0xfde68a,
                snap.lantern.moving ? 0.9 : 0.45);
            g.strokeCircle(snap.lantern.x, snap.lantern.y, ringR);
            ring(snap.lantern.x, snap.lantern.y - 30, 30,
                'escort',
                `LANTERN HP ${Math.ceil(snap.lantern.hp)}`);
            g.lineStyle(4, 0xfde68a, 0.8);
            g.lineBetween(snap.lantern.x, snap.lantern.y - 60,
                1450, snap.lantern.y - 60);
            labels.push({ x: 1450, y: snap.lantern.y - 92,
                label: 'GOAL ▶', color: '#fde68a' });
        }
        if ((snap.key === 'torchRelay'
                || (snap.key === 'vaultRelay' || snap.key === 'emberRelay' || snap.key === 'shadowRelay'))
                && snap.relay?.carrying) {
            // Torch marker rides the carrier (host or guest
            // ghost, by role) so both screens agree who runs.
            const carrierIsMe = snap.relay.carrier === mine;
            let cx = null, cy = null;
            if (carrierIsMe && this.player?.alive) {
                cx = this.player.x; cy = this.player.y;
            } else {
                for (const id of this.coopOthers()) {
                    const ghost = this.network.otherPlayers[id];
                    cx = ghost.x; cy = ghost.y;
                }
            }
            if (cx != null) {
                ring(cx, cy - 96, 18, snap.relay.carrier,
                    (snap.key === 'vaultRelay' || snap.key === 'emberRelay' || snap.key === 'shadowRelay')
                        ? `🔑 KEY → ${snap.relay.to.toUpperCase()}`
                        : `🔥 TORCH → ${snap.relay.to.toUpperCase()}`);
            }
        }
        if (snap.key === 'dividedChoir' && snap.bossAlive) {
            const boss = snap.bossNetId
                ? this.spawnManager?.netEnemies.get(snap.bossNetId)
                : this.currentBoss;
            if (boss?.active && !boss.dead) {
                ring(boss.x, boss.y, 84, mine,
                    snap.shielded ? 'CHOIR — SHIELDED'
                        : '▼ CHOIR — SHIELD DOWN',
                    snap.shielded ? 0.55 : 1);
            }
        }
        // Role rings over both players.
        if (this.player?.alive) {
            ring(this.player.x, this.player.y - 58, 20, mine,
                'YOU', 0.9);
        }
        const partnerRole = def.roles.find(
            (r) => r.key !== mine)?.key;
        for (const id of this.coopOthers()) {
            const ghost = this.network.otherPlayers[id];
            ring(ghost.x, ghost.y - 58, 20, partnerRole,
                ghost.isDowned ? 'PARTNER DOWNED' : 'PARTNER',
                0.9);
        }
        // Label pool (text objects reused, hidden when unused).
        labels.forEach((entry, i) => {
            let text = this._coopLabels[i];
            if (!text) {
                text = this.add.text(0, 0, '', {
                    fontSize: '17px', fontStyle: 'bold',
                    stroke: '#000000', strokeThickness: 4,
                }).setOrigin(0.5).setDepth(861);
                this._coopLabels[i] = text;
            }
            text.setVisible(true);
            text.setPosition(entry.x, entry.y);
            if (text.text !== entry.label) {
                text.setText(entry.label);
            }
            text.setColor(entry.color);
        });
        for (let i = labels.length;
            i < this._coopLabels.length; i++) {
            this._coopLabels[i].setVisible(false);
        }
    }

    // ---- Stacked dual boss HP bars (Tag-Team Duo) ----
    // DOM pair, pointer-events none, driven from update() off
    // the live arena bosses (host locals or guest puppets — the
    // same detection both sides). While two are live the single
    // canvas boss bar is suppressed (playerUI.setDuoBarsActive);
    // when one falls the survivor's single bar returns.
    syncDuoBars() {
        const live = [...(this.spawnManager?.netEnemies.values()
            ?? [])].filter((e) => e.active && !e.dead
                && ARENA_BOSSES.some((d) => d.key === e.netType));
        if (live.length < 2) {
            if (this.duoBarsEl) this.hideDuoBars();
            return;
        }
        // Stable order: the picked boss first (host run / guest
        // launch spec), partner second; roster order fallback.
        const pref = run?.mode === 'practice' && run.spec
            ? run.spec.order
            : guestRun?.mode === 'practice' ? guestRun.order : null;
        const rank = (e) => {
            const idx = ARENA_BOSSES.findIndex(
                (d) => d.key === e.netType);
            const p = pref ? pref.indexOf(idx) : -1;
            return p >= 0 ? p : 10 + idx;
        };
        const pair = live.sort((a, b) => rank(a) - rank(b))
            .slice(0, 2);
        const sig = pair.map((e) => e.netType).join('+');
        if (!this.duoBarsEl || this.duoBarsSig !== sig) {
            this.buildDuoBars(pair, sig);
        }
        pair.forEach((boss, i) => {
            const row = this.duoBarRows?.[i];
            if (!row) return;
            const frac = Math.max(0, Math.min(1,
                boss.health / Math.max(1, boss.maxHealth)));
            row.fill.style.width = `${(frac * 100).toFixed(1)}%`;
            const hp = `${Math.max(0, Math.ceil(boss.health))}`
                + `/${boss.maxHealth}`;
            if (row.hp.textContent !== hp) row.hp.textContent = hp;
        });
        const now = performance.now();
        if (now >= (this._duoLayoutAt ?? 0)) {
            this._duoLayoutAt = now + 250;
            this.layoutDuoBars();
        }
    }

    buildDuoBars(pair, sig) {
        this.hideDuoBars();
        const el = document.createElement('div');
        el.id = 'boss-arena-duo-bars';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-label', 'Duo boss health');
        el.style.cssText = [
            'position:fixed', 'z-index:17', 'pointer-events:none',
            'box-sizing:border-box', 'padding:8px 10px',
            'background:rgba(16,16,28,.88)',
            'border:2px solid #ff66ff', 'border-radius:12px',
            'color:#fff', 'font:700 13px system-ui,sans-serif',
        ].join(';');
        this.duoBarRows = pair.map((boss) => {
            const def = ARENA_BOSSES.find(
                (d) => d.key === boss.netType);
            const rowEl = document.createElement('div');
            rowEl.className = 'duo-bar-row';
            rowEl.style.cssText = 'display:flex;align-items:center;'
                + 'gap:8px;margin:3px 0';
            const label = document.createElement('span');
            label.className = 'duo-bar-label';
            label.textContent = def?.label ?? boss.netType;
            label.style.cssText = 'flex:0 1 118px;min-width:0;'
                + 'overflow:hidden;text-overflow:ellipsis;'
                + 'white-space:nowrap;color:#ff9dff';
            const track = document.createElement('div');
            track.className = 'duo-bar-track';
            track.style.cssText = 'flex:1 1 auto;height:14px;'
                + 'background:rgba(0,0,0,.75);border:1px solid #555;'
                + 'border-radius:7px;overflow:hidden';
            const fill = document.createElement('div');
            fill.className = 'duo-bar-fill';
            fill.style.cssText = 'height:100%;width:100%;'
                + 'background:#cc22cc';
            track.appendChild(fill);
            const hp = document.createElement('span');
            hp.className = 'duo-bar-hp';
            hp.style.cssText = 'flex:0 0 62px;text-align:right;'
                + 'font-variant-numeric:tabular-nums';
            rowEl.append(label, track, hp);
            el.appendChild(rowEl);
            return { fill, hp, label };
        });
        document.body.appendChild(el);
        this.duoBarsEl = el;
        this.duoBarsSig = sig;
        this.scene.get('PlayerUI')?.setDuoBarsActive?.(true);
        this.layoutDuoBars(true);
    }

    hideDuoBars() {
        if (this._duoHidMinimap) {
            const mm = document.getElementById('minimap');
            if (mm) mm.style.visibility = '';
            this._duoHidMinimap = false;
        }
        this.duoBarsEl?.remove();
        this.duoBarsEl = null;
        this.duoBarRows = null;
        this.duoBarsSig = null;
        this.scene.get('PlayerUI')?.setDuoBarsActive?.(false);
    }

    // Place the stack in the first HUD-free slot: candidate
    // widths/columns/tops scored against the live HUD boxes
    // (pause, minimap, Arena button, touch actions, score/FPS
    // text, health bar, arena timer). 360px portrait lands
    // below the minimap; landscape lands top-centre clear of
    // the left HUD column. Recomputed on a throttle so the
    // minimap appearing after the menu closes reflows it.
    layoutDuoBars(force = false) {
        const el = this.duoBarsEl;
        if (!el) return;
        const vw = window.innerWidth, vh = window.innerHeight;
        const boxes = [];
        const domBox = (sel) => {
            const n = document.querySelector(sel);
            if (!n) return;
            const r = n.getBoundingClientRect();
            if (r.width && r.height
                && getComputedStyle(n).display !== 'none'
                && getComputedStyle(n).visibility !== 'hidden') {
                boxes.push({ left: r.left, right: r.right,
                    top: r.top, bottom: r.bottom });
            }
        };
        domBox('#tc-pause');
        domBox('#minimap');
        domBox('#boss-arena-menubtn');
        domBox('#tc-actions');
        domBox('#wave-perk-hud');
        const ui = this.scene.get('PlayerUI');
        for (const t of [ui?.fpsText, ui?.scoreText,
            this.timerText]) {
            if (t?.getBounds) {
                const b = t.getBounds();
                if (b.width) boxes.push({ left: b.left,
                    right: b.right, top: b.top, bottom: b.bottom });
            }
        }
        // Player health bar: fixed canvas slot (playerUI.js).
        boxes.push({ left: 0, right: 300, top: 150, bottom: 175 });
        const key = [vw, vh, ...boxes.map((b) => [
            Math.round(b.left), Math.round(b.top),
            Math.round(b.right), Math.round(b.bottom)].join(','))
        ].join('|');
        if (!force && key === this._duoLayoutKey) return;
        this._duoLayoutKey = key;
        const H = 66; // measured stack height (2 rows + padding)
        const widths = [...new Set([
            Math.min(420, vw - 24), 360, 320, 280,
        ].filter((w) => w >= 240 && w <= vw - 16))];
        const overlaps = (x, y, w) => boxes.some((b) =>
            x < b.right + 4 && x + w > b.left - 4
            && y < b.bottom + 4 && y + H > b.top - 4);
        let placed = null;
        for (let y = 48; y + H <= vh - 8 && !placed; y += 4) {
            for (const w of widths) {
                const xs = [...new Set([
                    Math.round((vw - w) / 2), 12, vw - w - 12])];
                for (const x of xs) {
                    if (x >= 8 && !overlaps(x, y, w)) {
                        placed = { x, y, w };
                        break;
                    }
                }
                if (placed) break;
            }
        }
        if (!placed) {
            // No fully-clear slot exists at max touch+minimap
            // scales on a short phone (375x667: minimap bottom
            // 395, touch actions top 404 — a 65px stack fits
            // nowhere). The duo bars win: hide the minimap for
            // the duo's duration and take its slot; hideDuoBars
            // restores it. Flagged for Evan.
            const mm = document.getElementById('minimap');
            if (mm && !this._duoHidMinimap) {
                mm.style.visibility = 'hidden';
                this._duoHidMinimap = true;
                this._duoLayoutKey = null;
                this.layoutDuoBars(true);
                return;
            }
            const w = widths[0] ?? Math.max(240, vw - 24);
            placed = { x: Math.round((vw - w) / 2),
                y: Math.min(184, Math.max(48, vh - H - 8)), w };
        }
        el.style.left = `${placed.x}px`;
        el.style.top = `${placed.y}px`;
        el.style.width = `${placed.w}px`;
        this._dummyPlacedW = placed.w;
    }

    exitToHub() {
        run?.pbGhost?.cancel();
        guestRun?.pbGhost?.cancel();
        run = null;
        guestRun = null;
        clearReadyState();
        this.hideBreakdown();
        this.hideDuoBars();
        this.hideCoopHud();
        this.clearCoopMarkers();
        this.clearWavePerks();
        GameManager.useLastLocation = false;
        this.scene.start('Home');
    }

    // ---- Training dummy / DPS meter (lobby, local-only) ----
    // The dummy joins attackableGroups as a zap target so melee
    // rays, aura zaps, chain jumps, synergy/relic procs, anchor
    // pulses, and mortar splash all reach it exactly as they
    // reach a boss; the weapon-group overlap is registered by
    // hand because setupCollisions already ran inside
    // setupLevel. No player overlap/collider is registered:
    // the dummy never blocks or hurts the player. It is never
    // registered with SpawnManager, so no netId, no sync, no
    // bestiary hook — guests each test on their own dummy.
    setupTrainingDummy() {
        this.dummyLive = !run && !guestRun;
        const group = this.physics.add.group({
            allowGravity: false, immovable: true,
        });
        const dummy = new TrainingDummy(this, DUMMY_X, DUMMY_Y);
        group.add(dummy);
        dummy.init();
        dummy._armed = this.dummyLive;
        dummy.dead = !this.dummyLive;
        if (dummy.body) dummy.body.enable = this.dummyLive;
        this.trainingDummy = dummy;
        this.trainingDummyGroup = group;
        this.attackableGroups.push(
            { group, handler: 'enemyHit', zap: true });
        this.physics.add.overlap(group, this.weaponGroup,
            (target, weapon) => weapon.enemyHit?.(target));
        this.buildDummyHud();
    }

    // Non-modal HUD (its id is deliberately NOT in
    // DOM_PANEL_IDS): game input flows while it is up, the
    // panel itself ignores pointer events, and only the RESET
    // button (44px) takes taps. Visible only in the lobby
    // between runs with the menu closed — tickTrainingDummy
    // owns visibility.
    buildDummyHud() {
        this.teardownDummyHud();
        const el = document.createElement('div');
        el.id = 'training-dummy-hud';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-label', 'Training dummy DPS meter');
        el.style.cssText = [
            'position:fixed', 'z-index:17', 'pointer-events:none',
            'box-sizing:border-box', 'padding:6px 10px 8px',
            'background:rgba(16,16,28,.88)',
            'border:2px solid #ffd76a', 'border-radius:12px',
            'color:#fff', 'font:600 13px system-ui,sans-serif',
            'display:none',
        ].join(';');
        const head = document.createElement('div');
        head.style.cssText = 'display:flex;align-items:center;'
            + 'justify-content:space-between;gap:8px';
        const title = document.createElement('span');
        title.textContent = '🎯 TRAINING DUMMY';
        title.style.cssText = 'font-weight:800;color:#ffd76a;'
            + 'white-space:nowrap';
        const reset = document.createElement('button');
        reset.id = 'training-dummy-reset';
        reset.type = 'button';
        reset.textContent = 'RESET';
        reset.style.cssText = [
            'pointer-events:auto', 'min-height:44px',
            'min-width:64px', 'padding:8px 12px',
            'font:700 14px system-ui,sans-serif', 'color:#fff',
            'background:#26263a', 'border:2px solid #ffd76a',
            'border-radius:10px', 'cursor:pointer',
            'touch-action:manipulation',
        ].join(';');
        reset.addEventListener('click', () => {
            this.trainingDummy?.resetMeter();
            this.refreshDummyHud(true);
            // No focus left on the button: Space (jump) must
            // not re-trigger RESET (hideMenu precedent).
            reset.blur();
        });
        head.append(title, reset);
        const dps = document.createElement('div');
        dps.className = 'dummy-dps';
        dps.style.cssText = 'font-size:20px;font-weight:800;'
            + 'line-height:1.25;font-variant-numeric:tabular-nums';
        const line1 = document.createElement('div');
        line1.className = 'dummy-line1';
        const line2 = document.createElement('div');
        line2.className = 'dummy-line2';
        for (const line of [line1, line2]) {
            line.style.cssText = 'line-height:1.35;opacity:.92;'
                + 'font-variant-numeric:tabular-nums';
        }
        el.append(head, dps, line1, line2);
        document.body.appendChild(el);
        this.dummyHudEl = el;
        this.dummyHudDps = dps;
        this.dummyHudLine1 = line1;
        this.dummyHudLine2 = line2;
        this._dummyHudText = '';
        this._dummyLayoutKey = null;
        this._placeDummyHudOnResize = () => this.layoutDummyHud(true);
        window.addEventListener('resize',
            this._placeDummyHudOnResize);
        this.refreshDummyHud(true);
    }

    teardownDummyHud() {
        if (this._dummyHidMinimap) {
            const mm = document.getElementById('minimap');
            if (mm) mm.style.visibility = '';
            this._dummyHidMinimap = false;
        }
        if (this._placeDummyHudOnResize) {
            window.removeEventListener('resize',
                this._placeDummyHudOnResize);
            this._placeDummyHudOnResize = null;
        }
        this.dummyHudEl?.remove();
        this.dummyHudEl = null;
        this.dummyHudDps = null;
        this.dummyHudLine1 = null;
        this.dummyHudLine2 = null;
    }

    // Per-frame: arm/disarm the dummy from run state (a fight
    // starting — host pick, guest sync, death-restart resume —
    // makes it inert scenery), show the HUD only in the lobby
    // with the menu closed, and refresh the readout on a
    // 100ms throttle so the 5s DPS window visibly decays.
    tickTrainingDummy() {
        this.dummyLive = !run && !guestRun;
        // Arm/disarm on transitions: while a fight is live the
        // dummy is dead-flagged with its body disabled, so
        // touch-aim, melee rays, aura zaps, synergy arcs, and
        // projectile overlaps all skip it exactly like a dead
        // enemy — it can never steal aim or absorb a shot
        // mid-run. The sprite/label stay visible as lobby
        // scenery. Re-armed when the run ends.
        const td = this.trainingDummy;
        if (td && td._armed !== this.dummyLive) {
            td._armed = this.dummyLive;
            td.dead = !this.dummyLive;
            if (td.body) td.body.enable = this.dummyLive;
        }
        const el = this.dummyHudEl;
        if (!el) return;
        const show = this.dummyLive && !this.menuPanel?.isConnected;
        const display = show ? 'block' : 'none';
        if (el.style.display !== display) {
            el.style.display = display;
            if (show) this.layoutDummyHud(true);
            else if (this._dummyHidMinimap) {
                const mm = document.getElementById('minimap');
                if (mm) mm.style.visibility = '';
                this._dummyHidMinimap = false;
            }
        }
        if (!show) return;
        const now = performance.now();
        if (now >= (this._dummyHudAt ?? 0)) {
            this._dummyHudAt = now + 100;
            this.refreshDummyHud();
        }
        if (now >= (this._dummyLayoutAt ?? 0)) {
            this._dummyLayoutAt = now + 250;
            this.layoutDummyHud();
        }
    }

    refreshDummyHud(force = false) {
        if (!this.dummyHudEl || !this.trainingDummy) return;
        const s = this.trainingDummy.dps();
        const fmt = (n) => n >= 100
            ? String(Math.round(n)) : n.toFixed(1);
        const dpsText = `${fmt(s.dpsWindow)} DPS`
            + ` · avg ${fmt(s.dpsAvg)}`;
        const line1 = s.hits
            ? `total ${fmt(s.total)} · hits ${s.hits}`
                + ` · best ${fmt(s.bestHit)}`
            : 'Hit the dummy in the east lobby →';
        const line2 = s.hits
            ? `last ${fmt(s.lastHit)}`
                + `${s.lastSource ? ` (${s.lastSource})` : ''}`
                + ` · crits ${s.crits} · procs ${s.procs}`
            : 'Weapons, synergies + relics all count.';
        const key = `${dpsText}|${line1}|${line2}`;
        if (!force && key === this._dummyHudText) return;
        this._dummyHudText = key;
        this.dummyHudDps.textContent = dpsText;
        this.dummyHudLine1.textContent = line1;
        this.dummyHudLine2.textContent = line2;
    }

    // Place the HUD in the first HUD-free slot (duo-bars
    // pattern): candidate widths/columns scored against the
    // live HUD boxes. 360px portrait lands left of the
    // minimap below the health bar; landscape lands in the
    // same left column, clear of the action cluster. At max
    // minimap scale in portrait no slot is clear, so the HUD
    // wins and the minimap hides while it is up (restored on
    // hide/teardown) — flagged for Evan, duo precedent.
    layoutDummyHud(force = false) {
        const el = this.dummyHudEl;
        if (!el || el.style.display === 'none') return;
        const vw = window.innerWidth, vh = window.innerHeight;
        const boxes = [];
        const domBox = (sel) => {
            const n = document.querySelector(sel);
            if (!n) return;
            const r = n.getBoundingClientRect();
            if (r.width && r.height
                && getComputedStyle(n).display !== 'none'
                && getComputedStyle(n).visibility !== 'hidden') {
                boxes.push({ left: r.left, right: r.right,
                    top: r.top, bottom: r.bottom });
            }
        };
        domBox('#tc-pause');
        domBox('#minimap');
        domBox('#boss-arena-menubtn');
        domBox('#tc-actions');
        domBox('#wave-perk-hud');
        const ui = this.scene.get('PlayerUI');
        for (const t of [ui?.fpsText, ui?.scoreText,
            this.timerText]) {
            if (t?.getBounds) {
                const b = t.getBounds();
                if (b.width) boxes.push({ left: b.left,
                    right: b.right, top: b.top, bottom: b.bottom });
            }
        }
        // Player health bar: fixed canvas slot (playerUI.js).
        boxes.push({ left: 0, right: 300, top: 150, bottom: 175 });
        const widths = [...new Set([
            vw <= 520 ? 200 : 300, 260, 220,
        ].filter((w) => w <= vw - 16))];
        // Measure at the widest candidate; narrower candidates
        // only wrap taller, so re-measure per width below.
        const heights = widths.map((w) => {
            el.style.width = `${w}px`;
            return el.offsetHeight;
        });
        const key = [vw, vh, ...widths, ...heights,
            ...boxes.map((b) => [Math.round(b.left),
                Math.round(b.top), Math.round(b.right),
                Math.round(b.bottom)].join(','))].join('|');
        if (!force && key === this._dummyLayoutKey) {
            // The measure loop above left the widest candidate
            // width on the element; restore the placed width.
            if (this._dummyPlacedW) {
                el.style.width = `${this._dummyPlacedW}px`;
            }
            return;
        }
        this._dummyLayoutKey = key;
        let placed = null;
        for (let i = 0; i < widths.length && !placed; i++) {
            const w = widths[i], h = heights[i];
            const overlaps = (x, y) => boxes.some((b) =>
                x < b.right + 4 && x + w > b.left - 4
                && y < b.bottom + 4 && y + h > b.top - 4);
            const candidates = [
                [10, 184], [vw - w - 10, 184],
                [10, Math.max(48, vh - h - 10)],
                [vw - w - 10, Math.max(48, vh - h - 10)],
                [Math.round((vw - w) / 2), 184],
            ];
            for (const [x, y] of candidates) {
                if (x >= 8 && y >= 8 && y + h <= vh - 8
                    && !overlaps(x, y)) {
                    placed = { x, y, w };
                    break;
                }
            }
            if (!placed) {
                for (let y = 48; y + h <= vh - 8 && !placed;
                    y += 8) {
                    for (const x of [10, vw - w - 10,
                        Math.round((vw - w) / 2)]) {
                        if (x >= 8 && !overlaps(x, y)) {
                            placed = { x, y, w };
                            break;
                        }
                    }
                }
            }
        }
        if (!placed) {
            const mm = document.getElementById('minimap');
            if (mm && !this._dummyHidMinimap
                && mm.style.visibility !== 'hidden') {
                mm.style.visibility = 'hidden';
                this._dummyHidMinimap = true;
                this._dummyLayoutKey = null;
                this.layoutDummyHud(true);
                return;
            }
            placed = { x: 10, y: Math.min(184,
                Math.max(48, vh - heights[0] - 8)),
                w: widths[0] ?? Math.max(200, vw - 20) };
        }
        // No restore-on-place: the recursion above places the
        // HUD in the slot the hidden minimap vacated, so
        // restoring here would re-overlap and oscillate every
        // layout tick. The minimap comes back when the HUD
        // hides (menu/run) or tears down — duo-bars precedent.
        el.style.left = `${placed.x}px`;
        el.style.top = `${placed.y}px`;
        el.style.width = `${placed.w}px`;
        this._dummyPlacedW = placed.w;
    }

    // ---- DOM menu (44px+ targets, phone-first) ----
    // A modal like every other DOM panel (domPanels.js): while it
    // is open, game input / touch overlay / Esc-settings / chat
    // Enter pause behind it, Escape closes it, and Tab stays
    // inside. It is only in the DOM while open — isDomPanelOpen
    // keys on presence, so a display:none panel would gate input
    // for the whole fight.
    buildMenu() {
        this.teardownMenu();
        const panel = document.createElement('div');
        panel.id = 'boss-arena-menu';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Boss Arena');
        panel.style.cssText = [
            'position:fixed', 'left:50%', 'top:50%',
            'transform:translate(-50%,-50%)', 'z-index:18',
            'width:min(92vw,420px)', 'max-height:88vh', 'max-height:88dvh', 'overflow-y:auto',
            'box-sizing:border-box', 'padding:16px',
            'background:rgba(16,16,28,.94)', 'border:2px solid #ffd76a',
            'border-radius:14px', 'color:#fff',
            'font:600 15px system-ui,sans-serif',
        ].join(';');
        const title = document.createElement('div');
        title.textContent = 'BOSS ARENA';
        title.style.cssText = 'font-size:22px;font-weight:800;text-align:center;margin-bottom:4px';
        const note = document.createElement('div');
        const best = GameManager.flags.bossRushBestMs || 0;
        const bestMedal = medalForMs(best)
            ?? RUSH_MEDALS.find(
                (m) => m.key === GameManager.flags.bossRushMedal);
        const todayKey = dailyDateKey();
        const dailyBest = GameManager.flags.bossRushDailyBest;
        const dailyBestMs = dailyBest?.date === todayKey
            ? dailyBest.ms : 0;
        const medalLine = RUSH_MEDALS
            .map((m) => `${m.label} ${fmtMs(m.maxMs)}`).join(' · ');
        const randomOrder = randomFiveOrder(todayKey);
        note.textContent = this.canPick()
            ? `Practice one boss, rush all thirty-three, build a custom gauntlet, survive endless waves, or run a split-role co-op encounter (scaled solo works too). No rewards, no death penalty. Phase + modifiers below set the next fight's terms.${best ? ` Rush best ${fmtMs(best)}${bestMedal ? ` (${bestMedal.label})` : ''}.` : ''} Medals: ${medalLine}. Daily order: ${dailyRushOrder(todayKey).map((i) => ARENA_BOSSES[i].label.replace('THE ', '')).join(' → ')}. Random 5 seed R5-${todayKey}: ${randomOrder.map((i) => ARENA_BOSSES[i].label.replace('THE ', '')).join(' → ')}.`
            : 'The host picks the boss — yours arrives synced. '
                + 'Rush, gauntlet, Duo and co-op encounter launches wait for your '
                + 'ready-up below.';
        note.style.cssText = 'text-align:center;opacity:.85;margin-bottom:12px;font-size:13px';
        panel.append(title, note);
        const btn = (label, onClick, accent) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = label;
            b.style.cssText = [
                'display:block', 'width:100%', 'min-height:48px',
                'margin:6px 0', 'padding:10px 14px', 'box-sizing:border-box',
                'font:700 16px system-ui,sans-serif', 'color:#fff',
                `background:${accent ? '#7c2d12' : '#26263a'}`,
                `border:2px solid ${accent ? '#ffd76a' : '#55557a'}`,
                'border-radius:10px', 'cursor:pointer',
                'touch-action:manipulation',
            ].join(';');
            b.addEventListener('click', onClick);
            panel.appendChild(b);
            return b;
        };
        // Rush modes first: with 11-12 buttons the menu scrolls
        // on a 360px phone, so the headline modes stay above
        // the fold and practice picks follow.
        if (lastPractice && this.canPick()) {
            const def = ARENA_BOSSES[lastPractice.index];
            const terms = [
                ...(lastPractice.phase > 1
                    ? [`P${lastPractice.phase}`] : []),
                ...(lastPractice.mods ?? []).map((m) =>
                    ARENA_MODIFIERS.find((d) => d.key === m)?.label ?? m),
            ].join(' + ');
            btn(`↻ REMATCH ${def.label}${terms ? ` (${terms})` : ''} (last ${fmtMs(lastPractice.ms)})`,
                () => this.startPractice(lastPractice.index,
                    lastPractice.phase ?? 1,
                    lastPractice.mods ?? []), true);
        }
        btn(`BOSS RUSH — ALL THIRTY-THREE${best ? ` (best ${fmtMs(best)})` : ''}`,
            () => this.startGauntlet(), true);
        btn(`DAILY RUSH — ${todayKey}${dailyBestMs ? ` (best ${fmtMs(dailyBestMs)})` : ''}`,
            () => this.startGauntlet('daily'), true);
        const randomPb = this.modBest(`random5:${todayKey}:`
            + arenaModKey([...selectedMods]
                .filter((m) => m !== 'duo' && m !== 'farDuo')));
        btn(`RANDOM 5 — SEED R5-${todayKey}`
            + `${randomPb ? ` (best ${fmtMs(randomPb.ms)}`
                + `${randomPb.medal
                    ? ` 🏅 ${randomPb.medal.toUpperCase()}` : ''})`
                : ''}`,
            () => this.startRandomFive(), true);
        const waveBest = GameManager.flags.bestiary?.waveBest ?? 0;
        btn(`WAVE SURVIVAL — ENDLESS + DRAFT${waveBest ? ` (best wave ${waveBest})` : ''}`,
            () => this.startWave(), true);
        this.buildCoopSection(panel, btn);
        this.buildReadySection(panel, btn);
        this.buildTermsSection(panel);
        this.buildCustomSection(panel, btn);
        ARENA_BOSSES.forEach((def, i) => {
            const pb = this.modBest(
                `practice:${def.key}:p${selectedPhase}:`
                + arenaModKey([...selectedMods]));
            btn(def.label + (pb ? ` (best ${fmtMs(pb.ms)})` : ''),
                () => this.startPractice(i));
        });
        this.buildLoadoutSection(panel);
        const bestiaryBtn = btn('BESTIARY', () => openBestiary(bestiaryBtn, this));
        // Training dummy: closes the menu into the lobby, where
        // the dummy stands in the east corner with its DPS HUD.
        // Available to guests too — each client's dummy is
        // local-only (see trainingDummy.js).
        btn('🎯 TRAINING DUMMY — DPS TEST (EAST LOBBY)',
            () => this.hideMenu());
        // PB ghost toggle: persisted, applies live to a run in
        // progress (menu can open mid-fight) and to Daily Map
        // runs. In-menu only — no extra HUD on a 360px phone.
        const ghostOn = pbGhostEnabled();
        const ghostBtn = btn(
            `👻 PB GHOST REPLAY: ${ghostOn ? 'ON' : 'OFF'}`
            + ' (visual only)', () => {
                const next = !pbGhostEnabled();
                setPbGhostEnabled(next);
                run?.pbGhost?.setEnabled(next);
                guestRun?.pbGhost?.setEnabled(next);
                this.showMenu();
                document.getElementById('arena-pb-ghost-toggle')
                    ?.focus();
            });
        ghostBtn.id = 'arena-pb-ghost-toggle';
        ghostBtn.setAttribute('aria-pressed',
            ghostOn ? 'true' : 'false');
        btn('EXIT TO HUB', () => this.exitToHub());
        // Phones have no Escape key: without this the menu could
        // only be left by picking a fight or exiting to the hub.
        btn('CLOSE', () => this.hideMenu());
        this.menuPanel = panel;

        const menuBtn = document.createElement('button');
        menuBtn.id = 'boss-arena-menubtn';
        menuBtn.type = 'button';
        menuBtn.textContent = 'Arena';
        // top/right come from placeMenuBtn (below): the plain
        // top-right corner is the touch pause button's slot
        // (#tc-pause, 60px at top:10/right:12), and this button
        // used to cover it on phones.
        menuBtn.style.cssText = [
            'position:fixed',
            'z-index:16', 'min-height:44px', 'min-width:44px',
            'padding:10px 14px', 'font:600 15px system-ui,sans-serif',
            'color:#fff', 'background:rgba(20,20,32,.85)',
            'border:2px solid #ffd76a', 'border-radius:10px',
            'cursor:pointer', 'touch-action:manipulation',
        ].join(';');
        menuBtn.setAttribute('aria-haspopup', 'dialog');
        menuBtn.setAttribute('aria-controls', 'boss-arena-menu');
        menuBtn.setAttribute('aria-expanded', 'false');
        menuBtn.addEventListener('click', () => {
            if (this.menuPanel?.isConnected) this.hideMenu();
            else this.showMenu();
        });
        document.body.appendChild(menuBtn);
        this.menuBtn = menuBtn;
        this.placeMenuBtn();
        // Rotation moves the minimap between its narrow/wide
        // slots; re-place with it. Replace-not-stack: buildMenu
        // tears the old button (and listener) down first, and
        // teardownMenu removes it on scene shutdown.
        this._placeMenuBtnOnResize = () => this.placeMenuBtn();
        window.addEventListener('resize', this._placeMenuBtnOnResize);
    }

    // Arena button slot, clear of the fixed HUD at the ACTIVE
    // touch/minimap scales (the old fixed slot assumed defaults:
    // at touch scale 1.3 the pause button is 78px tall and the
    // wide minimap 211px wide, and either covered the button).
    // Narrow portrait (<=520, minimap.css's breakpoint): below
    // the pause button (top 10 + 60*size + 8 gap) on the right
    // edge — the minimap drops to top 184 and the health bar
    // sits at y150, and even max-scale top 96 + 44 ends at 140.
    // Wide: the top row left of the pause button (right =
    // 12 + 60*size + 10 gap; left-handed pause sits left, so
    // the corner itself is free). Below-pause wide slots graze
    // the WHIP/ATK cluster at max touch scale in short
    // landscape, and left-of-minimap slots graze it too; the
    // top row clears pause, minimap (top 84), and cluster, and
    // playerUI's boss-bar layout treats the button like the
    // minimap box so the bar never slides under it.
    placeMenuBtn() {
        if (!this.menuBtn) return;
        const settings = loadTouchSettings();
        const narrow = window.innerWidth <= 520;
        let top, right;
        if (narrow) {
            top = Math.round(10 + 60 * settings.size) + 8;
            right = 10;
        } else {
            top = 10;
            right = settings.leftHanded
                ? 10 : Math.round(12 + 60 * settings.size) + 10;
        }
        this.menuBtn.style.top =
            `calc(env(safe-area-inset-top, 0px) + ${top}px)`;
        this.menuBtn.style.right =
            `calc(env(safe-area-inset-right, 0px) + ${right}px)`;
    }

    // Phase Practice + challenge modifiers (Arena 2.0): lobby
    // selectors for the next fight's terms. Locked during a run
    // like the loadout, so terms can't change mid-clear. Guests
    // can set their own damage/relic terms; duo/telegraph terms
    // are the host's (see arenaMods.js).

    // Ready-Up indicator (Arena 3.0): co-op only, solo menu is
    // unchanged. Host ready = a pending pick; guest ready = the
    // toggle. Both ready launches (host side decides).
    buildReadySection(panel, btn) {
        if (!this.coopPresent()) return;
        const head = document.createElement('div');
        head.textContent = 'CO-OP READY-UP';
        head.style.cssText = 'font-size:16px;font-weight:800;'
            + 'text-align:center;margin:14px 0 4px';
        panel.appendChild(head);
        const hostReady = this.canPick()
            ? !!readyState.pending : readyState.host;
        const guestReady = this.canPick()
            ? this.allGuestsReady() : readyState.mine;
        const status = document.createElement('div');
        status.id = 'arena-ready-status';
        status.setAttribute('aria-live', 'polite');
        const secs = readyState.pending
            ? Math.max(0, Math.ceil(
                (readyState.pendingExpiresAt
                    - performance.now()) / 1000))
            : null;
        status.textContent =
            `HOST ${hostReady ? '● READY' : '○ not ready'} · `
            + `GUEST ${guestReady ? '● READY' : '○ not ready'}`
            + (readyState.pending
                ? `\nPending: ${readyState.pending.label}`
                    + (secs !== null ? ` (${secs}s to ready up)` : '')
                : this.canPick()
                    ? '\nPick Boss Rush, a gauntlet, a Duo '
                        + 'practice, or a co-op encounter — it '
                        + 'launches when your guest readies up.'
                    : '\nReady up any time; Rush, gauntlet, '
                        + 'Duo and co-op launches wait for '
                        + 'both players.');
        status.style.cssText = 'text-align:center;font-size:14px;'
            + 'white-space:pre-line;margin-bottom:6px;'
            + 'overflow-wrap:anywhere';
        panel.appendChild(status);
        if (this.canPick()) {
            if (readyState.pending) {
                btn('✕ CANCEL PENDING LAUNCH',
                    () => this.toggleReady(), true);
            }
        } else {
            const b = btn(readyState.mine
                ? '● READY — TAP TO UNREADY' : 'READY UP',
                () => this.toggleReady(), true);
            b.id = 'arena-ready-btn';
            b.setAttribute('aria-pressed',
                readyState.mine ? 'true' : 'false');
        }
    }

    // Custom Gauntlet builder: tap 3-5 bosses in fight order.
    // Host picks sync to guests live (playlist packet) and again
    // in the launch spec; guests see the host's playlist instead
    // of a picker. PB is per playlist signature + modifiers;
    // medals scale by playlist HP (provisional).
    buildCustomSection(panel, btn) {
        const head = document.createElement('div');
        head.textContent = 'CUSTOM GAUNTLET — PICK 3-5';
        head.style.cssText = 'font-size:16px;font-weight:800;'
            + 'text-align:center;margin:14px 0 4px';
        panel.appendChild(head);
        const line = document.createElement('div');
        line.id = 'arena-custom-line';
        line.style.cssText = 'text-align:center;font-size:13px;'
            + 'opacity:.9;margin-bottom:6px;overflow-wrap:anywhere';
        if (!this.canPick()) {
            const order = readyState.pending?.variant === 'custom'
                ? readyState.pending.order
                : readyState.hostPlaylist;
            line.textContent = order?.length
                ? 'Host playlist: ' + order.map((i) =>
                    ARENA_BOSSES[i].label.replace('THE ', ''))
                    .join(' → ')
                : 'The host builds the playlist — it syncs here.';
            panel.appendChild(line);
            return;
        }
        const rebuild = (focusLabel) => {
            const scroll = panel.scrollTop;
            this.showMenu();
            if (this.menuPanel) {
                this.menuPanel.scrollTop = scroll;
                if (focusLabel) {
                    [...this.menuPanel.querySelectorAll('button')]
                        .find((b) => b.textContent
                            .includes(focusLabel))?.focus();
                }
            }
        };
        const grid = document.createElement('div');
        grid.style.cssText = 'display:grid;'
            + 'grid-template-columns:1fr 1fr;gap:6px';
        panel.appendChild(grid);
        ARENA_BOSSES.forEach((def, i) => {
            const pos = selectedPlaylist.indexOf(i);
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'arena-custom-pick';
            b.textContent = (pos >= 0 ? `${pos + 1}. ` : '')
                + def.label;
            b.setAttribute('aria-pressed',
                pos >= 0 ? 'true' : 'false');
            // Full playlist: unpicked bosses silently no-op on
            // tap — say so to assistive tech (locked-modifier
            // precedent below: aria-disabled, stays focusable).
            if (pos < 0 && selectedPlaylist.length >= 5) {
                b.setAttribute('aria-disabled', 'true');
            }
            b.style.cssText = [
                'min-height:48px', 'padding:8px 6px',
                'box-sizing:border-box', 'min-width:0',
                'font:700 14px system-ui,sans-serif', 'color:#fff',
                `background:${pos >= 0 ? '#7c2d12' : '#26263a'}`,
                `border:2px solid ${pos >= 0 ? '#ffd76a' : '#55557a'}`,
                'border-radius:10px', 'cursor:pointer',
                'touch-action:manipulation', 'overflow-wrap:anywhere',
            ].join(';');
            // After cssText, which replaces the whole inline
            // style — setting opacity before it was wiped, so
            // full-playlist bosses never actually dimmed.
            if (pos < 0 && selectedPlaylist.length >= 5) {
                b.style.opacity = '0.55';
            }
            b.addEventListener('click', () => {
                const at = selectedPlaylist.indexOf(i);
                if (at >= 0) selectedPlaylist.splice(at, 1);
                else if (selectedPlaylist.length < 5) {
                    selectedPlaylist.push(i);
                } else return; // full: unpick something first
                this.network?.sendArena?.({
                    kind: 'playlist',
                    order: [...selectedPlaylist],
                });
                rebuild(def.label);
            });
            grid.appendChild(b);
        });
        const valid = selectedPlaylist.length >= 3;
        const pb = valid ? this.modBest(
            `custom:${customSignature(selectedPlaylist)}:`
            + arenaModKey([...selectedMods]
                .filter((m) => m !== 'duo' && m !== 'farDuo'))) : null;
        const medals = valid
            ? medalsForOrder(selectedPlaylist)
                .map((m) => `${m.label} ${fmtMs(m.maxMs)}`)
                .join(' · ')
            : null;
        line.textContent = selectedPlaylist.length
            ? 'Playlist: ' + selectedPlaylist.map((i) =>
                ARENA_BOSSES[i].label.replace('THE ', ''))
                .join(' → ')
                + (valid
                    ? `. Medals (HP-scaled, provisional): ${medals}.`
                        + (pb ? ` PB ${fmtMs(pb.ms)}`
                            + (pb.medal
                                ? ` 🏅 ${pb.medal.toUpperCase()}`
                                : '') + '.' : '')
                    : ` — pick ${3 - selectedPlaylist.length} more.`)
            : 'Tap bosses in fight order (3-5). '
                + 'PB + HP-scaled medals per playlist.';
        panel.appendChild(line);
        btn('CLEAR PLAYLIST', () => {
            selectedPlaylist = [];
            this.network?.sendArena?.(
                { kind: 'playlist', order: [] });
            rebuild('CLEAR PLAYLIST');
        });
        const startBtn = btn(
            `START CUSTOM GAUNTLET (${selectedPlaylist.length}/3-5)`
            + (pb ? ` (best ${fmtMs(pb.ms)})` : ''),
            () => { if (valid) this.startCustomGauntlet(); }, true);
        startBtn.id = 'arena-custom-start';
        if (!valid) {
            startBtn.style.opacity = '0.55';
            startBtn.setAttribute('aria-disabled', 'true');
        }
    }

    buildTermsSection(panel) {
        const head = document.createElement('div');
        head.textContent = 'PHASE + MODIFIERS';
        head.style.cssText = 'font-size:16px;font-weight:800;'
            + 'text-align:center;margin:14px 0 4px';
        panel.appendChild(head);
        if (run) {
            const locked = document.createElement('div');
            locked.textContent = 'Terms lock during a fight '
                + '— finish or exit to change them.';
            locked.style.cssText = 'text-align:center;opacity:.85;'
                + 'font-size:13px;margin-bottom:8px';
            panel.appendChild(locked);
            return;
        }
        const rebuild = (focusLabel) => {
            const scroll = panel.scrollTop;
            this.showMenu();
            if (this.menuPanel) {
                this.menuPanel.scrollTop = scroll;
                if (focusLabel) {
                    [...this.menuPanel.querySelectorAll('button')]
                        .find((b) => b.textContent.includes(focusLabel))
                        ?.focus();
                }
            }
        };
        const pickBtn = (parent, label, active, onClick) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = active ? `● ${label}` : label;
            b.setAttribute('aria-pressed', active ? 'true' : 'false');
            b.style.cssText = [
                'min-height:48px', 'padding:8px 6px',
                'box-sizing:border-box', 'min-width:0',
                'font:700 14px system-ui,sans-serif', 'color:#fff',
                `background:${active ? '#7c2d12' : '#26263a'}`,
                `border:2px solid ${active ? '#ffd76a' : '#55557a'}`,
                'border-radius:10px', 'cursor:pointer',
                'touch-action:manipulation', 'overflow-wrap:anywhere',
            ].join(';');
            b.addEventListener('click', onClick);
            parent.appendChild(b);
            return b;
        };
        const grid = (cols) => {
            const el = document.createElement('div');
            el.style.cssText = 'display:grid;'
                + `grid-template-columns:repeat(${cols},1fr);gap:6px`;
            panel.appendChild(el);
            return el;
        };
        const phaseGrid = grid(3);
        for (const [phase, label] of [[1, 'FULL FIGHT'],
            [2, 'PHASE 2'], [3, 'PHASE 3']]) {
            pickBtn(phaseGrid, label, selectedPhase === phase, () => {
                selectedPhase = phase;
                rebuild(label);
            });
        }
        const modGrid = grid(2);
        for (const def of ARENA_MODIFIERS) {
            // Mastery-gated challenge variants: locked until the
            // Bestiary Gold count is met (challenge only — core
            // modes never gate). Locked buttons explain, they
            // do not select.
            const unlocked = arenaModUnlocked(
                def.key, GameManager.flags);
            const label = unlocked ? def.label
                : `🔒 ${def.label} (${arenaModGoldRequired(def.key)} Gold)`;
            const b = pickBtn(modGrid, label,
                unlocked && selectedMods.has(def.key), () => {
                    if (!unlocked) return;
                    if (selectedMods.has(def.key)) {
                        selectedMods.delete(def.key);
                    } else selectedMods.add(def.key);
                    this.applyModTerms();
                    rebuild(def.label);
                });
            if (!unlocked) {
                b.style.opacity = '0.55';
                b.setAttribute('aria-disabled', 'true');
            }
        }
        const desc = document.createElement('div');
        const active = ARENA_MODIFIERS
            .filter((d) => selectedMods.has(d.key));
        const rushPb = active.length
            ? this.modBest(`rush:${arenaModKey(active.map((d) => d.key)
                .filter((k) => k !== 'duo' && k !== 'farDuo'))}`)
            : null;
        const mastery = masterySummary(GameManager.flags.bestiary);
        desc.textContent = `Mastery: 🥇×${mastery.counts.gold} `
            + `🥈×${mastery.counts.silver} 🥉×${mastery.counts.bronze}`
            + (mastery.titles.length
                ? ` · ♛ ${mastery.titles[mastery.titles.length - 1]}` : '')
            + '. FAR DUO unlocks at 3 Gold, OVERCLOCKED+ at 6 '
            + '(challenge variants only). '
            + (selectedPhase > 1
            ? `Practice starts at Phase ${selectedPhase} `
                + '(HP-threshold entry). '
            : '')
            + (active.length
                ? active.map((d) => `${d.label}: ${d.desc}`).join('. ')
                    + '. Separate PBs/medals per combo.'
                    + (rushPb ? ` Rush PB ${fmtMs(rushPb.ms)}`
                        + (rushPb.medal
                            ? ` 🏅 ${rushPb.medal.toUpperCase()}` : '')
                        + '.' : '')
                : 'No modifiers — standard terms, standard PBs.');
        desc.style.cssText = 'font-size:13px;opacity:.9;margin:6px 0 2px';
        panel.appendChild(desc);
    }

    // Quick loadout swap in the lobby (Pillar 1): weapons +
    // relics without a hub trek. Locked while a run is live
    // (practice/gauntlet in progress, including between
    // gauntlet bosses) so a fight's terms can't change
    // mid-clear; the menu itself can still open to look.
    // Guests swap their own loadout freely in the lobby —
    // canPick() only gates who starts the fight. Equips go
    // through Player.equipWeapon / toggleRelicEquip, the same
    // paths as Inventory / Loadout, and persist like them.
    buildLoadoutSection(panel) {
        const head = document.createElement('div');
        head.textContent = 'LOADOUT — tap to swap';
        head.style.cssText = 'font-size:16px;font-weight:800;'
            + 'text-align:center;margin:14px 0 4px';
        panel.appendChild(head);
        if (run) {
            const locked = document.createElement('div');
            locked.textContent = 'Loadout locks during a fight '
                + '— finish or exit to swap.';
            locked.style.cssText = 'text-align:center;opacity:.85;'
                + 'font-size:13px;margin-bottom:8px';
            panel.appendChild(locked);
            return;
        }
        const rebuild = (focusLabel) => {
            const scroll = panel.scrollTop;
            this.showMenu();
            if (this.menuPanel) {
                this.menuPanel.scrollTop = scroll;
                // Keep keyboard focus on the pick just made
                // (the rebuild replaced its button).
                if (focusLabel) {
                    [...this.menuPanel.querySelectorAll('button')]
                        .find((b) => b.textContent.includes(focusLabel))
                        ?.focus();
                }
            }
        };
        const slotLabel = (text) => {
            const el = document.createElement('div');
            el.textContent = text;
            el.style.cssText = 'font-size:13px;opacity:.85;'
                + 'margin:8px 0 2px';
            panel.appendChild(el);
        };
        const grid = () => {
            const el = document.createElement('div');
            el.style.cssText = 'display:grid;'
                + 'grid-template-columns:1fr 1fr;gap:6px';
            panel.appendChild(el);
            return el;
        };
        const pickBtn = (parent, label, active, onClick) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = active ? `● ${label}` : label;
            b.setAttribute('aria-pressed', active ? 'true' : 'false');
            b.style.cssText = [
                'min-height:48px', 'padding:8px 6px',
                'box-sizing:border-box', 'min-width:0',
                'font:700 14px system-ui,sans-serif', 'color:#fff',
                `background:${active ? '#7c2d12' : '#26263a'}`,
                `border:2px solid ${active ? '#ffd76a' : '#55557a'}`,
                'border-radius:10px', 'cursor:pointer',
                'touch-action:manipulation', 'overflow-wrap:anywhere',
            ].join(';');
            b.addEventListener('click', onClick);
            parent.appendChild(b);
            return b;
        };
        for (const [slot, slotName, current] of [
            [0, 'Slot 1', GameManager.weapons?.left],
            [1, 'Slot 2', GameManager.weapons?.right],
        ]) {
            slotLabel(slotName);
            const g = grid();
            for (const def of WEAPON_DEFS) {
                pickBtn(g, def.label, current === def.key, () => {
                    this.player?.equipWeapon(def.key, slot);
                    rebuild(def.label);
                });
            }
        }
        const equippedCount = equippedRelics().length;
        slotLabel(`Relics — ${equippedCount}/${RELIC_EQUIP_MAX} equipped`);
        const owned = RELICS.filter((r) => ownsRelic(r.key));
        if (!owned.length) {
            const none = document.createElement('div');
            none.textContent = 'No relics yet — beat a world '
                + 'boss, or hit Arena/Wave milestones, to claim one.';
            none.style.cssText = 'font-size:13px;opacity:.85';
            panel.appendChild(none);
        } else {
            const g = grid();
            for (const def of owned) {
                pickBtn(g, def.name, isRelicEquipped(def.key), () => {
                    if (!toggleRelicEquip(def.key)) {
                        const noteEl = panel.querySelector(
                            '#arena-loadout-note');
                        if (noteEl) {
                            noteEl.textContent = `Relic slots full `
                                + `(${RELIC_EQUIP_MAX}) — unequip one first.`;
                        }
                        return;
                    }
                    this.player?.setStats?.();
                    rebuild(def.name);
                });
            }
        }
        const noteEl = document.createElement('div');
        noteEl.id = 'arena-loadout-note';
        noteEl.setAttribute('aria-live', 'polite');
        noteEl.style.cssText = 'font-size:13px;color:#ffd76a;'
            + 'min-height:18px;margin-top:4px';
        panel.appendChild(noteEl);
        for (const line of synergyCallouts({
            left: GameManager.weapons?.left,
            right: GameManager.weapons?.right,
            relicKeys: equippedRelics().map((r) => r.key),
        })) {
            const el = document.createElement('div');
            el.textContent = `✦ ${line}`;
            el.style.cssText = 'font-size:13px;opacity:.9;'
                + 'margin:3px 0';
            panel.appendChild(el);
        }
    }


    showMenu() {
        // Rebuild so best time / host state are fresh. The rebuild
        // replaces the Arena button, so map a focused old button
        // to its replacement as the modal's focus-return target.
        const openerWasMenuBtn = document.activeElement === this.menuBtn;
        const opener = !openerWasMenuBtn
            && document.activeElement instanceof HTMLElement
            && document.activeElement !== document.body
            ? document.activeElement : null;
        this.buildMenu();
        document.body.appendChild(this.menuPanel);
        this.menuBtn.setAttribute('aria-expanded', 'true');
        activateModal(this.menuPanel, this.menuPanel,
            openerWasMenuBtn ? this.menuBtn : opener, () => {
                this.menuPanel = null;
                this.menuBtn?.setAttribute('aria-expanded', 'false');
            }, { restoreFocusOnEscape: false });
    }

    hideMenu() {
        // No focus restore: the fight starts right after this on
        // the pick paths, and a refocused Arena button would eat
        // the next Space (jump) as a button press. The Bestiary
        // stacked over the menu goes too — a host-started fight
        // (guest sync) must not leave it gating input mid-fight.
        closeModalById('bestiary-panel', false);
        closeModalById('boss-arena-menu', false);
        this.menuPanel = null;
        this.menuBtn?.setAttribute('aria-expanded', 'false');
    }

    teardownMenu() {
        closeModalById('bestiary-panel', false);
        closeModalById('boss-arena-menu', false);
        this.menuPanel = null;
        if (this._placeMenuBtnOnResize) {
            window.removeEventListener('resize',
                this._placeMenuBtnOnResize);
            this._placeMenuBtnOnResize = null;
        }
        this.menuBtn?.remove();
        this.menuBtn = null;
    }
}

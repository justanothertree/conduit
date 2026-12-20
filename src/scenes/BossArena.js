import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";
import { activateModal, closeModalById } from "../domStuff/domPanels.js";
import { seedRng, dailyDateKey } from "../things/procgen.js";
import { WEAPON_DEFS } from "../weapons/weaponDefs.js";
import { RELICS, RELIC_EQUIP_MAX, ownsRelic, isRelicEquipped,
    toggleRelicEquip, equippedRelics } from "../things/relics.js";
import { synergyCallouts } from "../things/loadoutSynergy.js";
import { ARENA_MODIFIERS, arenaModKey, arenaTeleRateMult }
    from "../things/arenaMods.js";
import { openBestiary } from "../domStuff/bestiaryPanel.js";
import { waveComposition, recordWaveBest, WAVE_MAX_CONCURRENT }
    from "../things/bestiary.js";

// BOSS ARENA / BOSS RUSH (Part 2; Arena 2.0). One generic arena
// reusing the existing boss classes through SpawnManager, entered
// from the hub's BOSS ARENA portal (west hall). Practice: pick any
// of the nine, fight it alone (or tag-team duo), menu returns on
// the kill. Gauntlet: the same nine in order against a running
// timer, local best saved. The Clockwright + Lamplighter joined
// as bosses eight and nine; a best set against the old seven-boss
// rush is archived (bossRushBest7Ms/bossRushMedal7) on first
// entry, never silently compared against the longer rush.
// Arena 2.0 additions: Phase Practice (jump straight into Phase
// 2/3), opt-in challenge modifiers with separate PBs/medals, and
// a post-fight breakdown card. See arenaMods.js for modifier
// terms (no movement/physics modifiers, ever).
//
// Policies (provisional, flagged for Evan/Yaya):
//   * Loadout as-is: relics work (campaign-wide by design),
//     World 6/7 weapon mods stay inert outside their worlds.
//     The gauntlet best is a local personal best, not a board,
//     so loadout differences only compete with yourself.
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
//   * Wave Survival (Pillar 5 stretch): endless escalating
//     mixed waves from the full enemy roster, an Arena boss
//     every 5th wave, full heal between waves, PB = highest
//     wave cleared (flags.bestiary.waveBest). Standard terms
//     only — phase/modifiers do not apply. Host spawns; guests
//     puppet through the normal enemy sync and their menu
//     follows the fight. Death restarts the current wave
//     (gauntlet precedent: the run survives, the wave retries).
//     No co-op ready-up lobby yet (needs a wire event; flagged).
//   * Medals + Daily Rush (provisional, Evan may drop): medal
//     thresholds on any gauntlet clear, best medal persisted;
//     Daily Rush is the same seven in a seeded per-UTC-day order
//     (deterministic like the Daily Map, no server), local best
//     for today only. Same arena policy (relics on, mods inert,
//     no loot) for both variants.
const TILEMAP_KEY = 'bossArenaMap';
const BOSS_X = 1024, BOSS_Y = 896; // tile (32,28), clear probe column
export const ARENA_BOSSES = [
    { key: 'boss9', method: 'spawnBoss9', label: 'THE SNIPER' },
    { key: 'boss14', method: 'spawnBoss14', label: 'THE COUNTERWEIGHT' },
    { key: 'boss15', method: 'spawnBoss15', label: 'THE FLOODWARDEN' },
    { key: 'boss16', method: 'spawnBoss16', label: 'THE BELLWRIGHT' },
    { key: 'boss17', method: 'spawnBoss17', label: 'THE ORRERY' },
    { key: 'boss18', method: 'spawnBoss18', label: 'THE LOOMWEAVER' },
    { key: 'boss19', method: 'spawnBoss19', label: 'THE GLASSWRIGHT' },
    { key: 'boss20', method: 'spawnBoss20', label: 'THE CLOCKWRIGHT' },
    { key: 'boss21', method: 'spawnBoss21', label: 'THE LAMPLIGHTER' },
];

// Medal thresholds (PROVISIONAL — flagged for Evan). Nine-boss
// roster HP sums to 4300 (old seven 3200 + Clockwright 540 +
// Lamplighter 560); thresholds scale the old 4:00/6:00/9:00 by
// that HP ratio and round: gold 5:20, silver 8:00, bronze
// 12:00. Retune from real clear times, not this arithmetic.
export const RUSH_MEDALS = [
    { key: 'gold', label: 'GOLD', maxMs: 320000 },
    { key: 'silver', label: 'SILVER', maxMs: 480000 },
    { key: 'bronze', label: 'BRONZE', maxMs: 720000 },
];
export function medalForMs(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return null;
    return RUSH_MEDALS.find((m) => ms <= m.maxMs) ?? null;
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
let snapshot = null; // {money, health} restored on shutdown

function fmtMs(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '--:--';
    const s = ms / 1000;
    return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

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
        // Challenge-modifier terms mirror onto the scene for the
        // damage/relic hooks (arenaMods.js).
        this.arenaModifiers = [...selectedMods];
        // Snapshot BEFORE setup: setupPlayer reads stats.health.
        snapshot = {
            money: GameManager.power.money,
            health: GameManager.stats.health,
        };
        this.events.once('shutdown', () => {
            this.teardownMenu();
            this.hideBreakdown();
            // Leaving the arena ends the run, however we leave
            // (HOME portal, T key, pause-menu Home/Reset — those
            // bypass exitToHub). The one shutdown that keeps it
            // is the in-arena death restart, which flags
            // run.resuming as it initiates (see below); Phaser's
            // shutdown event carries no next-scene data (restart
            // and start('Home') both queue a bare stop), so the
            // flag is the discriminator.
            if (!run?.resuming) run = null;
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
        if (run && !run.resuming) run = null;
        if (run) run.resuming = false;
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
        this.buildMenu();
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
            this.timerText.setText(run.mode === 'gauntlet'
                ? `${run.variant === 'daily' ? 'DAILY ' : ''}${run.index + 1}/${ARENA_BOSSES.length}  ${elapsed}`
                : run.mode === 'wave'
                    ? `WAVE ${run.wave}  ${elapsed}`
                    : elapsed);
        } else if (this.timerText?.text) {
            this.timerText.setText('');
        }
        if (run?.mode === 'wave') this.tickWave();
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
        } else if (this._arenaFighting && !run && !this.canPick()
            && performance.now() > (this._arenaFightingUntil ?? 0)) {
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

    // Guests never start a fight: the host's boss arrives as a
    // puppet. Solo/offline isHost() is true.
    canPick() {
        const net = this.network;
        if (!net?.socket?.connected) return true;
        const othersHere = Object.values(net.otherPlayers ?? {})
            .some((p) => p?.myData?.scene === 'BossArena');
        return !othersHere || net.isHost();
    }

    // Phase/modifier args default to the lobby selections; the
    // rematch button passes the last fight's exact terms.
    startPractice(index, phase = selectedPhase,
        mods = [...selectedMods]) {
        if (!this.canPick()) return;
        if (this.currentBoss?.active && !this.currentBoss.dead) return;
        if (run?.mode === 'gauntlet') return;
        selectedPhase = phase;
        selectedMods.clear();
        for (const m of mods) selectedMods.add(m);
        this.applyModTerms();
        this.hideBreakdown();
        run = {
            mode: 'practice', variant: 'standard', order: [index],
            index: 0, startedAt: performance.now(), bossStartedAt: null,
            splits: [], phase, mods: [...mods],
            modKey: arenaModKey(mods),
            damageTaken: 0, hitsLanded: 0,
            duoLeft: mods.includes('duo') ? 2 : 1, duoDown: [],
        };
        this.hideMenu();
        this.spawnCurrent();
    }

    startGauntlet(variant = 'standard') {
        if (!this.canPick()) return;
        if (this.currentBoss?.active && !this.currentBoss.dead) return;
        if (run?.mode === 'gauntlet') return;
        const dateKey = variant === 'daily' ? dailyDateKey() : null;
        // Duo is practice-only: a nine-boss rush at two-at-a-time
        // is a different mode, not a modifier (flagged). Other
        // modifiers apply and get their own PB/medal track.
        const mods = [...selectedMods].filter((m) => m !== 'duo');
        this.applyModTerms();
        this.hideBreakdown();
        run = {
            mode: 'gauntlet', variant,
            order: variant === 'daily'
                ? dailyRushOrder(dateKey)
                : ARENA_BOSSES.map((_, i) => i),
            index: 0, startedAt: performance.now(), bossStartedAt: null,
            splits: [], dateKey, phase: 1, mods,
            modKey: arenaModKey(mods),
            damageTaken: 0, hitsLanded: 0, duoLeft: 1,
        };
        this.hideMenu();
        this.banner(variant === 'daily'
            ? `DAILY RUSH — ${dateKey}`
            : `BOSS RUSH — ${ARENA_BOSSES.length} BOSSES`);
        this.spawnCurrent();
    }

    // ---- Wave Survival (Pillar 5 stretch) ----
    startWave() {
        if (!this.canPick()) return;
        if (this.currentBoss?.active && !this.currentBoss.dead) return;
        if (run) return;
        // Standard terms: modifiers/phase do not apply here.
        this.arenaModifiers = [];
        if (this.player) {
            this.player.setStats();
            this.player.health = this.player.healthMax;
            GameManager.stats.health = this.player.healthMax;
        }
        this.hideBreakdown();
        run = {
            mode: 'wave', variant: 'wave', order: [], index: 0,
            wave: 1, queue: [], between: false, spawnCursor: 0,
            startedAt: performance.now(), bossStartedAt: null,
            splits: [], phase: 1, mods: [], modKey: '',
            damageTaken: 0, hitsLanded: 0, duoLeft: 1, bossDeaths: 0,
        };
        this.hideMenu();
        this.banner('WAVE SURVIVAL — HOW FAR?', 24);
        this.spawnWave();
    }

    spawnWave() {
        if (!run || run.mode !== 'wave') return;
        run.between = false;
        run.queue = [];
        const comp = waveComposition(run.wave);
        this.player.health = this.player.healthMax;
        if (comp.boss) {
            const def = ARENA_BOSSES[
                (Math.floor(run.wave / 5) - 1) % ARENA_BOSSES.length];
            run.bossStartedAt = performance.now();
            run.bossDeaths = 0;
            this.currentBoss = this.spawnArenaBoss(def, BOSS_X, BOSS_Y);
            this.banner(`WAVE ${run.wave} — ${def.label}`, 24);
            return;
        }
        run.queue = [...comp.enemies];
        this.banner(`WAVE ${run.wave}`, 26);
        this.tickWave();
    }

    // Spawn queued wave enemies as concurrent slots free;
    // wave clears when the queue is empty and nothing wave-
    // spawned (including splitter children / summons, which
    // are real pressure) is left alive.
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
        if (!run.queue.length && countAlive() === 0) {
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
            gloam: 'spawnGloam',
        };
        const FLIERS = new Set(['bat', 'sunman', 'bomber', 'harrier',
            'aegis', 'wisp', 'needler', 'percher']);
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

    onWaveCleared() {
        if (!run || run.mode !== 'wave' || run.between) return;
        run.between = true;
        const cleared = run.wave;
        const isBest = recordWaveBest(GameManager.flags, cleared);
        GameManager.save();
        this.banner(`WAVE ${cleared} CLEAR${isBest ? ' — NEW BEST' : ''}`, 24);
        run.wave++;
        run.bossStartedAt = null;
        this.time.delayedCall(1600, () => {
            if (run?.mode === 'wave') this.spawnWave();
        });
    }

    // Spawn one roster boss on the run's terms: phase entry,
    // faster-telegraph rate, hits-landed observer, die hook.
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
        if (run.mods.includes('fastTele')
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
        if (run.mode === 'practice' && run.mods.includes('duo')) {
            const partner = ARENA_BOSSES[
                (run.order[0] + 1) % ARENA_BOSSES.length];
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
        const now = performance.now();
        const splitMs = run.bossStartedAt != null
            ? Math.round(now - run.bossStartedAt) : null;
        if (run.mode === 'wave') {
            this.currentBoss = null;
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
            const pbKey = `practice:${def.key}:p${run.phase}:${run.modKey}`;
            const isBest = this.recordModBest(pbKey, ms);
            GameManager.save();
            this.banner(`${def.label} DOWN ${fmtMs(ms)}`
                + `${isBest ? ' — NEW BEST' : ''}`);
            this.showBreakdown({
                title: def.label
                    + (run.phase > 1 ? ` — PHASE ${run.phase}` : '')
                    + (run.mods.length
                        ? ` · ${run.mods.map((m) => ARENA_MODIFIERS
                            .find((d) => d.key === m)?.label ?? m)
                            .join(' + ')}` : ''),
                totalMs: ms, splits: run.splits,
                damageTaken: run.damageTaken,
                hitsLanded: run.hitsLanded,
                medal: null, isBest,
                badges: run.mods.map((m) => ARENA_MODIFIERS
                    .find((d) => d.key === m)?.label ?? m),
            });
            run = null;
            this.time.delayedCall(1200, () => this.showMenu());
            return;
        }
        run.bossStartedAt = null;
        if (splitMs != null) {
            run.splits.push({ label: def.label, ms: splitMs });
        }
        run.index++;
        if (run.index >= ARENA_BOSSES.length) {
            const ms = Math.round(now - run.startedAt);
            const medal = medalForMs(ms);
            const flags = GameManager.flags;
            let isBest = false;
            if (run.mods.length) {
                // Modifier rush: separate PB + medal badge track,
                // never the standard best/medal/daily records.
                const pbKey = run.variant === 'daily'
                    ? `daily:${run.dateKey}:${run.modKey}`
                    : `rush:${run.modKey}`;
                isBest = this.recordModBest(pbKey, ms, medal);
            } else if (run.variant === 'daily') {
                const prev = flags.bossRushDailyBest;
                isBest = !prev || prev.date !== run.dateKey || ms < prev.ms;
                if (isBest) {
                    flags.bossRushDailyBest = { date: run.dateKey, ms };
                }
                if (medal && (MEDAL_RANK[medal.key] ?? 0)
                    > (MEDAL_RANK[flags.bossRushMedal] ?? 0)) {
                    flags.bossRushMedal = medal.key;
                }
            } else {
                const best = flags.bossRushBestMs || 0;
                isBest = !best || ms < best;
                if (isBest) flags.bossRushBestMs = ms;
                if (medal && (MEDAL_RANK[medal.key] ?? 0)
                    > (MEDAL_RANK[flags.bossRushMedal] ?? 0)) {
                    flags.bossRushMedal = medal.key;
                }
            }
            GameManager.save();
            this.banner(
                `${run.variant === 'daily' ? 'DAILY ' : ''}RUSH CLEAR ${fmtMs(ms)}`
                + `${medal ? ` — ${medal.label}` : ''}`
                + `${isBest ? ' — NEW BEST' : ''}`, 24);
            this.showBreakdown({
                title: `${run.variant === 'daily' ? 'DAILY ' : ''}BOSS RUSH`
                    + (run.mods.length
                        ? ` · ${run.mods.map((m) => ARENA_MODIFIERS
                            .find((d) => d.key === m)?.label ?? m)
                            .join(' + ')}` : ''),
                totalMs: ms, splits: run.splits,
                damageTaken: run.damageTaken,
                hitsLanded: run.hitsLanded,
                medal, isBest,
                badges: run.mods.map((m) => ARENA_MODIFIERS
                    .find((d) => d.key === m)?.label ?? m),
            });
            run = null;
            this.time.delayedCall(1600, () => this.showMenu());
            return;
        }
        this.banner(
            `${def.label} DOWN${splitMs != null ? ` ${fmtMs(splitMs)}` : ''}`
            + ` — ${run.index + 1}/${ARENA_BOSSES.length}`
            + ` · ${fmtMs(now - run.startedAt)}`, 22);
        this.player.health = this.player.healthMax;
        // Host/solo spawns the next; a guest waits for the puppet.
        if (this.canPick()) {
            this.time.delayedCall(2200, () => { if (run) this.spawnCurrent(); });
        }
    }

    banner(text, fontSize = 30) {
        const t = this.add.text(this.scale.width / 2, this.scale.height * 0.24,
            text, {
                fontSize: `${fontSize}px`, color: '#ffd76a', fontStyle: 'bold',
                stroke: '#000000', strokeThickness: 7,
            }).setOrigin(0.5).setScrollFactor(0).setDepth(2000);
        this.tweens.add({
            targets: t, alpha: 0, delay: 1400, duration: 600,
            onComplete: () => t.destroy(),
        });
    }

    // ---- Post-fight breakdown card (Arena 2.0) ----
    // Non-modal by design: it never gates game input, touch, or
    // the respawn flow — the menu returns underneath it and the
    // card dismisses by its 44px close button, by starting the
    // next fight, or on scene shutdown. Phone-readable: capped
    // width, internal scroll for nine splits.
    showBreakdown({ title, totalMs, splits, damageTaken,
        hitsLanded, medal, isBest, badges }) {
        this.hideBreakdown();
        const card = document.createElement('div');
        card.id = 'boss-arena-breakdown';
        card.setAttribute('role', 'status');
        card.setAttribute('aria-label', 'Fight breakdown');
        card.style.cssText = [
            'position:fixed', 'left:50%', 'top:calc(env(safe-area-inset-top, 0px) + 52px)',
            'transform:translateX(-50%)', 'z-index:19',
            'width:min(92vw,420px)', 'max-height:62vh',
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
        row('Damage taken', String(Math.round(damageTaken ?? 0)));
        row('Hits landed', String(hitsLanded ?? 0));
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
    }

    hideBreakdown() {
        this.breakdownCard?.remove();
        this.breakdownCard = null;
        document.getElementById('boss-arena-breakdown')?.remove();
    }

    exitToHub() {
        run = null;
        this.hideBreakdown();
        GameManager.useLastLocation = false;
        this.scene.start('Home');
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
            'width:min(92vw,420px)', 'max-height:88vh', 'overflow-y:auto',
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
        note.textContent = this.canPick()
            ? `Practice one boss, rush all nine, or survive endless waves. No rewards, no death penalty. Phase + modifiers below set the next fight's terms.${best ? ` Rush best ${fmtMs(best)}${bestMedal ? ` (${bestMedal.label})` : ''}.` : ''} Medals: ${medalLine}. Daily order: ${dailyRushOrder(todayKey).map((i) => ARENA_BOSSES[i].label.replace('THE ', '')).join(' → ')}.`
            : 'The host picks the boss — yours arrives synced.';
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
        btn(`BOSS RUSH — ALL NINE${best ? ` (best ${fmtMs(best)})` : ''}`,
            () => this.startGauntlet(), true);
        btn(`DAILY RUSH — ${todayKey}${dailyBestMs ? ` (best ${fmtMs(dailyBestMs)})` : ''}`,
            () => this.startGauntlet('daily'), true);
        const waveBest = GameManager.flags.bestiary?.waveBest ?? 0;
        btn(`WAVE SURVIVAL — ENDLESS${waveBest ? ` (best wave ${waveBest})` : ''}`,
            () => this.startWave(), true);
        this.buildTermsSection(panel);
        ARENA_BOSSES.forEach((def, i) => {
            const pb = this.modBest(
                `practice:${def.key}:p${selectedPhase}:`
                + arenaModKey([...selectedMods]));
            btn(def.label + (pb ? ` (best ${fmtMs(pb.ms)})` : ''),
                () => this.startPractice(i));
        });
        this.buildLoadoutSection(panel);
        const bestiaryBtn = btn('BESTIARY', () => openBestiary(bestiaryBtn, this));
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

    // Arena button slot, clear of the fixed HUD (default touch
    // scale / minimap size): below the 60px touch pause button
    // (top 10..70) everywhere, so top 78. Narrow portrait
    // (<=520, minimap.css's breakpoint): minimap drops to
    // top 184 and the health bar sits at y150, so the right
    // edge at top 78..122 is free. Wide: the minimap claims
    // top 84 / right 10 / 132 wide, so sit left of it
    // (right 152 = 10 + 132 + 10 gap) instead of over it.
    placeMenuBtn() {
        if (!this.menuBtn) return;
        const narrow = window.innerWidth <= 520;
        this.menuBtn.style.top =
            'calc(env(safe-area-inset-top, 0px) + 78px)';
        this.menuBtn.style.right =
            `calc(env(safe-area-inset-right, 0px) + ${narrow ? 10 : 152}px)`;
    }

    // Phase Practice + challenge modifiers (Arena 2.0): lobby
    // selectors for the next fight's terms. Locked during a run
    // like the loadout, so terms can't change mid-clear. Guests
    // can set their own damage/relic terms; duo/telegraph terms
    // are the host's (see arenaMods.js).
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
            pickBtn(modGrid, def.label, selectedMods.has(def.key), () => {
                if (selectedMods.has(def.key)) selectedMods.delete(def.key);
                else selectedMods.add(def.key);
                this.applyModTerms();
                rebuild(def.label);
            });
        }
        const desc = document.createElement('div');
        const active = ARENA_MODIFIERS
            .filter((d) => selectedMods.has(d.key));
        const rushPb = active.length
            ? this.modBest(`rush:${arenaModKey(
                active.map((d) => d.key).filter((k) => k !== 'duo'))}`)
            : null;
        desc.textContent = (selectedPhase > 1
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
                + 'boss to claim one.';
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
            });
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

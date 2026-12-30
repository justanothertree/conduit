import { startKeyFor } from './timeTrialGhost.js';
import { RELIC_KEYS } from './relicKeys.js';
import { defaultBestiary, sanitizeBestiary } from './bestiary.js';

const CURRENT_VERSION = 0.118;

// Time-trial best runs: { [levelKey]: { [startKey]: { time, startX,
// startY, x[], y[], f } } } — one best PER START POINT (see
// things/timeTrialGhost.js): a checkpoint leg never overwrites the
// full-run best. Recordings are player-local save data, so validate
// their shape before trusting them — a corrupt or hand-edited save
// must not throw in the ghost replay or balloon memory. The
// 3600-sample cap mirrors TRIAL_MAX_SAMPLES in
// things/timeTrialGhost.js (6 minutes at 10Hz); the 8-entry cap
// mirrors TRIAL_MAX_STARTS (a level only has a handful of starts).
// Legacy saves hold ONE flat run per level (no start-point key):
// those are wrapped under the run's own start key and keep working
// as that start's best.

function sanitizeBestRun(run) {
    if (!run || typeof run !== 'object') return null;
    if (!Number.isFinite(run.time) || run.time <= 0) return null;
    if (!Number.isFinite(run.startX) || !Number.isFinite(run.startY)) return null;
    if (!Array.isArray(run.x) || !Array.isArray(run.y)) return null;
    if (run.x.length !== run.y.length || run.x.length === 0) return null;
    if (run.x.length > 3600) return null;
    if (typeof run.f !== 'string' || run.f.length !== run.x.length) return null;
    if (!/^[01]*$/.test(run.f)) return null;
    if (!run.x.every((v) => Number.isFinite(v) && Math.abs(v) < 100000)) return null;
    if (!run.y.every((v) => Number.isFinite(v) && Math.abs(v) < 100000)) return null;
    return {
        time: run.time,
        startX: run.startX,
        startY: run.startY,
        x: run.x,
        y: run.y,
        f: run.f,
    };
}

function sanitizeBestRuns(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out = {};
    for (const key of Object.keys(data)) {
        // Cap the level count at 64 (mirrors the server's per-save cap):
        // starts are already capped at 8 per level, but nothing capped
        // the number of levels — a hand-edited save with thousands of
        // fake level keys would balloon the parsed save in memory, and
        // the game only has a dozen real levels.
        if (Object.keys(out).length >= 64) break;
        const level = data[key];
        if (!level || typeof level !== 'object') continue;
        // Legacy shape: the level value IS a run (flat, no start key).
        const legacy = sanitizeBestRun(level);
        if (legacy) {
            out[key] = { [startKeyFor(legacy.startX, legacy.startY)]: legacy };
            continue;
        }
        // Current shape: { [startKey]: run } — re-key by each run's
        // own start, so a hand-edited key can't strand a run under
        // the wrong start point.
        const starts = {};
        for (const startKey of Object.keys(level)) {
            if (Object.keys(starts).length >= 8) break;
            const run = sanitizeBestRun(level[startKey]);
            if (!run) continue;
            starts[startKeyFor(run.startX, run.startY)] = run;
        }
        if (Object.keys(starts).length) out[key] = starts;
    }
    return out;
}

// ---- Save-field validation ------------------------------------------
// load()'s `??` defaults only guard null/undefined — a save field of
// the WRONG TYPE sailed straight through (power: "lots", stats: "x",
// cards: "nope", collectedItems: 42), and the first reader to touch it
// threw (cards.filter / collectedItems.includes on a non-array) or
// silently computed NaN (health from a string stats object). A
// truncated write is already caught by the JSON.parse guard; this
// catches the subtler case: well-formed JSON whose fields are the
// wrong shape (hand edit, bad merge). Every field is checked against
// the shape the game actually reads; anything wrong falls back to
// the same default load() used before, so a valid save loads
// identically and a corrupt one degrades to defaults instead of
// breaking the boot. Unknown extra keys are dropped (the game never
// reads them); known nested values are sanitized per-field so one bad
// entry can't poison the rest (one junk card doesn't drop the hand).
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const finiteNum = (v, fallback) => (Number.isFinite(v) ? v : fallback);
const nonEmptyStr = (v, fallback) => (typeof v === 'string' && v ? v : fallback);

// One source of truth for the flags shape: the GameManager default
// below and sanitizeFlags both spread this, so a flag added in one
// place can't be silently dropped by the other (that is exactly how
// the boss/daily flags were lost on load before).
const DEFAULT_FLAGS = {
    seenIntro: false,
    devmode: false,
    flowComplete: false,
    world1Complete: false,
    world2Complete: false,
    world3Complete: false,
    world4Complete: false,
    world5Complete: false,
    world6Complete: false,
    world7Complete: false,
    world8Complete: false,
    world9Complete: false,
    world10Complete: false,
    // One-time boss bounties / first-kill loot (enemyBoss.js,
    // enemyBoss2.js, enemyMiniboss.js, enemyBoss3.js) and the daily
    // bonus card claim stamp (Home.js) — all persisted through the save.
    bossRewardPaid: false,
    bossLootDropped: false,
    boss2RewardPaid: false,
    boss2LootDropped: false,
    minibossRewardPaid: false,
    minibossLootDropped: false,
    boss3RewardPaid: false,
    boss3LootDropped: false,
    boss4RewardPaid: false,
    boss5RewardPaid: false,
    boss6RewardPaid: false,
    boss7RewardPaid: false,
    boss8RewardPaid: false,
    boss9RewardPaid: false,
    boss10RewardPaid: false,
    boss11RewardPaid: false,
    boss12RewardPaid: false,
    boss13RewardPaid: false,
    boss14RewardPaid: false,
    boss14LootDropped: false,
    boss15RewardPaid: false,
    boss15LootDropped: false,
    boss16RewardPaid: false,
    boss16LootDropped: false,
    boss17RewardPaid: false,
    boss17LootDropped: false,
    boss18RewardPaid: false,
    boss18LootDropped: false,
    boss19RewardPaid: false,
    boss19LootDropped: false,
    boss20RewardPaid: false,
    boss20LootDropped: false,
    boss21RewardPaid: false,
    boss21LootDropped: false,
    boss22RewardPaid: false,
    boss22LootDropped: false,
    boss23RewardPaid: false,
    boss23LootDropped: false,
    boss24RewardPaid: false,
    boss24LootDropped: false,
    boss25RewardPaid: false,
    boss25LootDropped: false,
    boss26RewardPaid: false,
    boss26LootDropped: false,
    boss27RewardPaid: false,
    boss27LootDropped: false,
    boss28RewardPaid: false,
    boss28LootDropped: false,
    boss29RewardPaid: false,
    boss29LootDropped: false,
    boss30RewardPaid: false,
    boss30LootDropped: false,
    boss31RewardPaid: false,
    boss31LootDropped: false,
    boss32RewardPaid: false,
    boss32LootDropped: false,
    boss33RewardPaid: false,
    boss33LootDropped: false,
    boss34RewardPaid: false,
    boss34LootDropped: false,
    boss35RewardPaid: false,
    boss35LootDropped: false,
    boss36RewardPaid: false,
    boss36LootDropped: false,
    boss37RewardPaid: false,
    boss37LootDropped: false,
    boss38RewardPaid: false,
    boss38LootDropped: false,
    boss39RewardPaid: false,
    boss39LootDropped: false,
    boss40RewardPaid: false,
    boss40LootDropped: false,
    boss41RewardPaid: false,
    boss41LootDropped: false,
    boss42RewardPaid: false,
    boss42LootDropped: false,
    boss43RewardPaid: false,
    boss43LootDropped: false,
    boss44RewardPaid: false,
    boss44LootDropped: false,
    boss45RewardPaid: false,
    boss45LootDropped: false,
    bonusCard: 0,
    bossRushBestMs: 0, // Boss Arena gauntlet local best (ms, 12-boss roster)
    bossRushMedal: '', // best Boss Rush medal: ''|bronze|silver|gold
    bossRushDailyBest: null, // {date:'YYYY-MM-DD', ms} today's Daily Rush best
    // Arena 2.0 roster growth (7 -> 9 bosses): the old 7-boss
    // best/medal are archived here on first arena entry, not
    // silently compared against a longer rush.
    // Pillar 2 trigger-relic milestones (relics.js): Boss Arena /
    // Wave Survival grants. In DEFAULT_FLAGS and sanitizeFlags
    // both — a flag in only one list is the 7-of-9 bug class.
    arenaWave5: false,
    arenaWave10: false,
    arenaRushClear: false,
    arenaRushSilver: false,
    // Milestone 2 trigger-relic milestones (relics.js), same
    // both-lists rule as the Pillar 2 four above.
    arenaWave15: false,
    arenaWave20: false,
    arenaRushGold: false,
    arenaCustom5: false,
    // Milestone D trigger-relic milestones (relics.js), same
    // both-lists rule as the earlier trigger relics.
    arenaWave25: false,
    arenaCoopClear: false,
    arenaRandom5: false,
    arenaCustom8: false,
    // Milestone C trigger-relic milestones (relics.js), same
    // both-lists rule as the earlier trigger relics.
    arenaWave30: false,
    arenaCustom12: false,
    arenaDailyClear: false,
    arenaModifierClear: false,
    arenaWave35: false,
    arenaCustom15: false,
    arenaWave40: false,
    arenaCustom20: false,
    arenaWave45: false,
    arenaCustom25: false,
    arenaWave50: false,
    arenaCustom30: false,
    bossRushRoster9: false,
    bossRushBest7Ms: 0,
    bossRushMedal7: '',
    // Roster growth 9 -> 12 (Tollkeeper/Mirrorwright/
    // Gatewright): the 9-boss best/medal archive here on first
    // arena entry, same treatment as the 7-boss archive above.
    bossRushRoster12: false,
    bossRushBest9Ms: 0,
    bossRushMedal9: '',
    // Roster growth 12 -> 18 (Checkerboard King..Examiner):
    // the 12-boss best/medal archive here on first arena entry.
    bossRushRoster18: false,
    bossRushBest12Ms: 0,
    bossRushMedal12: '',
    // Roster growth 18 -> 21 (Cartographer/Archivist/Prismarch):
    // the 18-boss best/medal archive here on first arena entry.
    bossRushRoster21: false,
    bossRushBest18Ms: 0,
    bossRushMedal18: '',
    // Roster growth 21 -> 24 (Harrow/Sievewright/Anchorwright):
    // the 21-boss best/medal archive here on first arena entry.
    bossRushRoster24: false,
    bossRushBest21Ms: 0,
    bossRushMedal21: '',
    // Roster growth 24 -> 27 (Turnstile/Combwright/Aureole):
    // the 24-boss best/medal archive here on first arena entry.
    bossRushRoster27: false,
    bossRushBest24Ms: 0,
    bossRushMedal24: '',
    bossRushRoster30: false,
    bossRushBest27Ms: 0,
    bossRushMedal27: '',
    bossRushRoster33: false,
    bossRushBest30Ms: 0,
    bossRushMedal30: '',
    // Challenge-modifier / phase-practice PBs: key -> {ms, medal}.
    // Keys are BossArena-built (mode:boss:phase:modcombo).
    bossArenaModBests: {},
    // Bestiary personal record (bestiary.js): versioned shape
    // {v, kills, fastestMs, noHit, waveBest}, clamped on load.
    bestiary: defaultBestiary(),
};

function sanitizeName(v) {
    if (!isObj(v)) return { text: 'Hunter', color: '#FFFFFF' };
    return {
        text: nonEmptyStr(v.text, 'Hunter'),
        // The color feeds Phaser's setColor and the Esc menu's
        // <input type="color">, both of which want a #RRGGBB hex —
        // a hand-edited "banana" loaded through and the color
        // picker silently fell back to black, mismatching the name.
        color: (typeof v.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.color))
            ? v.color : '#FFFFFF',
    };
}

function sanitizeLocation(v) {
    if (!isObj(v)) return { x: 0, y: 0 };
    return { x: finiteNum(v.x, 0), y: finiteNum(v.y, 0) };
}

function sanitizePower(v) {
    if (!isObj(v)) return { money: 0, spent: 0, auraLevel: 1, vault: 0 };
    // Money is whole units everywhere the game spends it (updateMoney
    // floors), so floor here too; a negative balance only ever comes
    // from a hand edit — it would display as a negative and a death
    // penalty on it would pay the player instead of charging them.
    // auraLevel is the divisor in the zap cooldown and the base of
    // the level-up cost (level^3 + level*50, see WeaponAuraZap):
    // 0 makes the cost 0 (free levels forever) and the cooldown
    // Infinity (the aura never zaps); negative makes the cost
    // negative, so buying a level PAYS the player — an infinite-money
    // farm from a hand edit. Clamp to an integer >= 1.
    return {
        money: Math.max(0, Math.floor(finiteNum(v.money, 0))),
        spent: Math.max(0, Math.floor(finiteNum(v.spent, 0))),
        auraLevel: Math.max(1, Math.floor(finiteNum(v.auraLevel, 1))),
        vault: Math.max(0, Math.floor(finiteNum(v.vault, 0))),
    };
}

function sanitizeStats(v) {
    if (!isObj(v)) return { healthMax: 25, health: 25 };
    // healthMax must be positive (it divides the health bar); health
    // is clamped into [0, healthMax] — a hand-edited negative or
    // over-max health used to draw a negative-width bar / NaN.
    const healthMax = finiteNum(v.healthMax, 25);
    const hm = healthMax > 0 ? healthMax : 25;
    return {
        healthMax: hm,
        health: Math.min(hm, Math.max(0, finiteNum(v.health, hm))),
    };
}

function sanitizeWeapons(v) {
    const d = { left: 'shurikan', right: 'sword', aura: 'zap' };
    if (!isObj(v)) return d;
    return {
        left: nonEmptyStr(v.left, d.left),
        right: nonEmptyStr(v.right, d.right),
        aura: nonEmptyStr(v.aura, d.aura),
    };
}

function sanitizeVolume(v) {
    const d = { master: 1, music: 1, voice: 1 };
    if (!isObj(v)) return d;
    const clamp01 = (x, fb) => Math.min(1, Math.max(0, finiteNum(x, fb)));
    return {
        master: clamp01(v.master, 1),
        music: clamp01(v.music, 1),
        voice: clamp01(v.voice, 1),
    };
}

// The only shard ids the game ever spawns — 12 per level (Flowline,
// World 1, World 2, World 3: the generators number them flow-/w1-/
// w2-/w3-01..12 and the loaded maps carry them as explicit id props)
// plus the 8 boss-loot shards (enemyBoss.js 'bossloot-1/2',
// enemyBoss2.js 'w1boss-1/2', enemyMiniboss.js 'miniboss-1/2',
// enemyBoss3.js 'w3boss-1/2'). collectedItems is
// the shard-shop currency (spendable = collected minus shardsSpent,
// see shardShop.js) and feeds the ◆ n/12 HUD counters by prefix — a
// hand-edited save with fake ids ('flow-99', a hundred copies of one
// id) used to buy every shop line and inflate the counters without
// collecting anything. Keep only legit ids, deduped: a duplicate
// entry counted twice as spendable, so one collected shard paid
// twice. If a future level adds shards, grow this set with it —
// the shard.js fallback id (flow-<x>-<y>) never fires for real
// shards, every map/boss shard carries an explicit id prop.
const LEGIT_SHARD_IDS = new Set([
    // w4/w5 were missing here (found 2026-12-12): their shards
    // were dropped by sanitize on every load, so the ◆ counters
    // and shard-shop pool lost them after a reload.
    ...['flow', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8', 'w9', 'w10'].flatMap((p) =>
        Array.from({ length: 12 }, (_, i) => `${p}-${String(i + 1).padStart(2, '0')}`)),
    'bossloot-1', 'bossloot-2',
    'w1boss-1', 'w1boss-2',
    'miniboss-1', 'miniboss-2',
    'w3boss-1', 'w3boss-2',
    'w6boss-1', 'w6boss-2',
    'w7boss-1', 'w7boss-2',
    'w8boss-1', 'w8boss-2',
    'w9boss-1', 'w9boss-2',
    'w10boss-1', 'w10boss-2',
    'glasswright-1', 'glasswright-2',
    'clockwright-1', 'clockwright-2',
    'lamplighter-1', 'lamplighter-2',
    'tollkeeper-1', 'tollkeeper-2',
    'mirrorwright-1', 'mirrorwright-2',
    'gatewright-1', 'gatewright-2',
]);

function sanitizeShardIds(v) {
    if (!Array.isArray(v)) return [];
    const out = [];
    const seen = new Set();
    for (const id of v) {
        if (typeof id !== 'string' || !LEGIT_SHARD_IDS.has(id) || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
    }
    return out;
}

// Highest legit card value: the daily CardDaily pays 100000 (an explicit
// value in Home.js spawnBonusCard); random cards top out at 66666
// (CardScythe, see cardPickup.js). Anything above that — or below zero,
// which would charge the player on consume — is a hand edit, and the
// value pays out in full on consume (cardPickup.js updateMoney).
const MAX_CARD_MONEY = 100000;

function sanitizeCards(v) {
    if (!Array.isArray(v)) return [];
    // A card is { src, title, money, locked } (see cardPickup.js).
    // Anything else can't render in the grid — drop the entry, keep
    // the rest, rather than dropping the whole hand for one bad card.
    return v
        .filter((c) => isObj(c)
            && typeof c.src === 'string' && c.src
            && typeof c.title === 'string'
            && Number.isFinite(c.money)
            && typeof c.locked === 'boolean')
        .map((c) => ({ src: c.src, title: c.title, money: Math.max(0, Math.min(MAX_CARD_MONEY, Math.floor(c.money))), locked: c.locked }));
}

function sanitizeUpgrades(v) {
    if (!isObj(v)) return {};
    const out = {};
    for (const [k, val] of Object.entries(v)) {
        if (k === 'shardShop') {
            // { aura, maxHealth, damage, lifesteal, secondWind, ... } —
            // per-line levels, all finite numbers. Clamped to 0..3:
            // buy() never sells above MAX_LEVEL (3, see
            // shardShop.js), so a level outside that range is a
            // hand edit — an uncapped `damage: 50` loaded as +500%
            // damage and `cooldown: 11` as a negative cooldown.
            // Floored too: only whole levels exist.
            if (!isObj(val)) continue;
            const shop = {};
            for (const [sk, sv] of Object.entries(val)) {
                if (Number.isFinite(sv)) shop[sk] = Math.max(0, Math.min(3, Math.floor(sv)));
            }
            out.shardShop = shop;
        } else if (k === 'world3Picks') {
            // { surge, guard, focus } — World 3 pick levels (see
            // world3Picks.js). Finite numbers, clamped to 0..3: the
            // panel and the shop never sell above MAX (3), so a level
            // outside that range is a hand edit — an uncapped `surge:
            // 50` loaded as +1000% damage and `focus: 11` as a
            // negative cooldown. Floored too: only whole levels exist.
            if (!isObj(val)) continue;
            const picks = {};
            for (const pk of ['surge', 'guard', 'focus']) {
                if (Number.isFinite(val[pk])) picks[pk] = Math.max(0, Math.min(3, Math.floor(val[pk])));
            }
            out.world3Picks = picks;
        } else if (k === 'world3PickClaims') {
            // { 0: true, 1: true, ... } — which World 3 checkpoint free
            // picks (by checkpoint index, 0..3) have been claimed.
            // Strict booleans on the 4 known indices: a claim outside
            // them is a hand edit, and a non-boolean value is not a
            // claim. Without the index restriction a hand-edited
            // `{ 99: true }` would be dead weight; without the boolean
            // check a truthy string would claim a pick that was never
            // offered.
            if (!isObj(val)) continue;
            const claims = {};
            for (const [ck, cv] of Object.entries(val)) {
                const idx = Number(ck);
                if (Number.isInteger(idx) && idx >= 0 && idx <= 3 && cv === true) claims[idx] = true;
            }
            out.world3PickClaims = claims;
        } else if (k === 'world6Mod') {
            // The one active World 6 weapon mod (world6Mods.js):
            // only a known key survives; anything else = no mod.
            if (['ember', 'gale', 'thorn'].includes(val)) out.world6Mod = val;
        } else if (k === 'world7Mod') {
            // The second mod slot (World 7 checkpoints, world6Mods.js):
            // only a known key survives, and never the same mod as
            // slot 1 — a duplicate pair is a hand edit, drop slot 2.
            // (Slot 1 is read from the raw upgrades object because
            // key order in the save is not guaranteed.)
            if (['ember', 'gale', 'thorn'].includes(val)
                && val !== v.world6Mod) out.world7Mod = val;
        } else if (k === 'world7ModClaims') {
            // { 0: true, ... } — claimed World 7 checkpoint second-
            // slot choices, strict booleans on indices 0..3.
            if (!isObj(val)) continue;
            const claims = {};
            for (const [ck, cv] of Object.entries(val)) {
                const idx = Number(ck);
                if (Number.isInteger(idx) && idx >= 0 && idx <= 3 && cv === true) claims[idx] = true;
            }
            out.world7ModClaims = claims;
        } else if (k === 'world6ModClaims') {
            // { 0: true, ... } — claimed World 6 checkpoint mod
            // choices, strict booleans on indices 0..3, same shape
            // as world3PickClaims.
            if (!isObj(val)) continue;
            const claims = {};
            for (const [ck, cv] of Object.entries(val)) {
                const idx = Number(ck);
                if (Number.isInteger(idx) && idx >= 0 && idx <= 3 && cv === true) claims[idx] = true;
            }
            out.world6ModClaims = claims;
        } else if (k === 'relics') {
            // Boss relics (relics.js): { owned: [key...],
            // equipped: [key...] }. Whitelist only, from the
            // shared RELIC_KEYS leaf (relicKeys.js — importing
            // relics.js here would be circular, and a hand-copied
            // list is how the World 8/9 relics got dropped from
            // equipped on reload). Deduped, equipped must be a
            // subset of owned, equipped capped at 2
            // (RELIC_EQUIP_MAX): a hand-edited save equipping
            // every relic would stack every multiplier at once.
            // Anything malformed (non-object, non-array fields,
            // junk entries) degrades to the valid subset instead
            // of dropping the whole field. Pre-relic saves simply
            // lack the field; ownership is also flag-derived in
            // relics.js, so veterans keep relics for bosses
            // beaten before this shipped.
            if (!isObj(val)) continue;
            const clean = (arr) => [...new Set(
                (Array.isArray(arr) ? arr : [])
                    .filter((key) => RELIC_KEYS.includes(key)))];
            const owned = clean(val.owned);
            out.relics = {
                owned,
                equipped: clean(val.equipped)
                    .filter((key) => owned.includes(key)).slice(0, 2),
            };
        } else if (k === 'shardsSpent') {
            // Same universe as collectedItems (see LEGIT_SHARD_IDS):
            // buy() only ever spends ids from the collected pool, so
            // a spent entry outside it is a hand edit — and a
            // duplicate spent entry is dead weight either way.
            out.shardsSpent = sanitizeShardIds(val);
        } else if (Number.isFinite(val)) {
            // A talent rank is a finite number; anything else (a
            // string, an object, null) is not a rank — drop it.
            out[k] = val;
        }
    }
    return out;
}

// Boss Arena modifier/phase PBs: plain object of
// key -> {ms, medal}. Keys are BossArena-built
// (mode:boss:phase:modcombo, daily carries its date, custom
// gauntlets carry their playlist signature); anything
// malformed drops, entries capped so a hand edit cannot bloat
// the save. The cap is 192: custom playlists are per-signature,
// so a keen builder legitimately holds more entries than the
// old practice/rush-only table did.
function sanitizeArenaModBests(v) {
    if (!isObj(v)) return {};
    const out = {};
    for (const [k, val] of Object.entries(v)) {
        if (Object.keys(out).length >= 192) break;
        if (!/^[a-z0-9+:\-]{1,96}$/.test(k) || !isObj(val)) continue;
        if (!Number.isFinite(val.ms) || val.ms <= 0) continue;
        out[k] = {
            ms: Math.min(Math.round(val.ms), 86400000),
            medal: ['bronze', 'silver', 'gold'].includes(val.medal)
                ? val.medal : '',
        };
    }
    return out;
}

function sanitizeFlags(v) {
    if (!isObj(v)) return { ...DEFAULT_FLAGS };
    return {
        seenIntro: v.seenIntro === true,
        devmode: v.devmode === true,
        // Shard-completion bonuses: each level pays its one-time
        // 500-money bonus when its flag flips (LevelFlow / World1 /
        // World2 / World3 onShardCollected). Dropping these here used to reset
        // them on every load, so a reload re-paid the bonus — a
        // 500-money farm for free. Strict booleans, like the rest.
        flowComplete: v.flowComplete === true,
        world1Complete: v.world1Complete === true,
        world2Complete: v.world2Complete === true,
        world3Complete: v.world3Complete === true,
        world4Complete: v.world4Complete === true,
        world5Complete: v.world5Complete === true,
        world6Complete: v.world6Complete === true,
        world7Complete: v.world7Complete === true,
        world8Complete: v.world8Complete === true,
        world9Complete: v.world9Complete === true,
        world10Complete: v.world10Complete === true,
        // One-time boss bounties and first-kill loot: same class of
        // bug — dropping them on load re-paid the 500 bounty and
        // re-armed the first-kill loot after every reload (die() pays
        // 500 when the flag is unset and 100/50 after; spawnBoss reads
        // the flag for rematch mode; NetworkManager re-arms rematch
        // triggers from it). Strict booleans, like the rest.
        bossRewardPaid: v.bossRewardPaid === true,
        bossLootDropped: v.bossLootDropped === true,
        boss2RewardPaid: v.boss2RewardPaid === true,
        boss2LootDropped: v.boss2LootDropped === true,
        minibossRewardPaid: v.minibossRewardPaid === true,
        minibossLootDropped: v.minibossLootDropped === true,
        boss3RewardPaid: v.boss3RewardPaid === true,
        boss3LootDropped: v.boss3LootDropped === true,
        boss4RewardPaid: v.boss4RewardPaid === true,
        boss5RewardPaid: v.boss5RewardPaid === true,
        boss6RewardPaid: v.boss6RewardPaid === true,
        boss7RewardPaid: v.boss7RewardPaid === true,
        boss8RewardPaid: v.boss8RewardPaid === true,
        boss9RewardPaid: v.boss9RewardPaid === true,
        boss10RewardPaid: v.boss10RewardPaid === true,
        boss11RewardPaid: v.boss11RewardPaid === true,
        boss12RewardPaid: v.boss12RewardPaid === true,
        boss13RewardPaid: v.boss13RewardPaid === true,
        boss14RewardPaid: v.boss14RewardPaid === true,
        boss14LootDropped: v.boss14LootDropped === true,
        boss15RewardPaid: v.boss15RewardPaid === true,
        boss15LootDropped: v.boss15LootDropped === true,
        boss16RewardPaid: v.boss16RewardPaid === true,
        boss16LootDropped: v.boss16LootDropped === true,
        boss17RewardPaid: v.boss17RewardPaid === true,
        boss17LootDropped: v.boss17LootDropped === true,
        boss18RewardPaid: v.boss18RewardPaid === true,
        boss18LootDropped: v.boss18LootDropped === true,
        boss19RewardPaid: v.boss19RewardPaid === true,
        boss19LootDropped: v.boss19LootDropped === true,
        boss20RewardPaid: v.boss20RewardPaid === true,
        boss20LootDropped: v.boss20LootDropped === true,
        boss21RewardPaid: v.boss21RewardPaid === true,
        boss21LootDropped: v.boss21LootDropped === true,
        boss22RewardPaid: v.boss22RewardPaid === true,
        boss22LootDropped: v.boss22LootDropped === true,
        boss23RewardPaid: v.boss23RewardPaid === true,
        boss23LootDropped: v.boss23LootDropped === true,
        boss24RewardPaid: v.boss24RewardPaid === true,
        boss24LootDropped: v.boss24LootDropped === true,
        boss25RewardPaid: v.boss25RewardPaid === true,
        boss25LootDropped: v.boss25LootDropped === true,
        boss26RewardPaid: v.boss26RewardPaid === true,
        boss26LootDropped: v.boss26LootDropped === true,
        boss27RewardPaid: v.boss27RewardPaid === true,
        boss27LootDropped: v.boss27LootDropped === true,
        boss28RewardPaid: v.boss28RewardPaid === true,
        boss28LootDropped: v.boss28LootDropped === true,
        boss29RewardPaid: v.boss29RewardPaid === true,
        boss29LootDropped: v.boss29LootDropped === true,
        boss30RewardPaid: v.boss30RewardPaid === true,
        boss30LootDropped: v.boss30LootDropped === true,
        boss31RewardPaid: v.boss31RewardPaid === true,
        boss31LootDropped: v.boss31LootDropped === true,
        boss32RewardPaid: v.boss32RewardPaid === true,
        boss32LootDropped: v.boss32LootDropped === true,
        boss33RewardPaid: v.boss33RewardPaid === true,
        boss33LootDropped: v.boss33LootDropped === true,
        boss34RewardPaid: v.boss34RewardPaid === true,
        boss34LootDropped: v.boss34LootDropped === true,
        boss35RewardPaid: v.boss35RewardPaid === true,
        boss35LootDropped: v.boss35LootDropped === true,
        boss36RewardPaid: v.boss36RewardPaid === true,
        boss36LootDropped: v.boss36LootDropped === true,
        boss37RewardPaid: v.boss37RewardPaid === true,
        boss37LootDropped: v.boss37LootDropped === true,
        boss38RewardPaid: v.boss38RewardPaid === true,
        boss38LootDropped: v.boss38LootDropped === true,
        boss39RewardPaid: v.boss39RewardPaid === true,
        boss39LootDropped: v.boss39LootDropped === true,
        boss40RewardPaid: v.boss40RewardPaid === true,
        boss40LootDropped: v.boss40LootDropped === true,
        boss41RewardPaid: v.boss41RewardPaid === true,
        boss41LootDropped: v.boss41LootDropped === true,
        boss42RewardPaid: v.boss42RewardPaid === true,
        boss42LootDropped: v.boss42LootDropped === true,
        boss43RewardPaid: v.boss43RewardPaid === true,
        boss43LootDropped: v.boss43LootDropped === true,
        boss44RewardPaid: v.boss44RewardPaid === true,
        boss44LootDropped: v.boss44LootDropped === true,
        boss45RewardPaid: v.boss45RewardPaid === true,
        boss45LootDropped: v.boss45LootDropped === true,
        // Daily bonus card claim stamp (a midnight timestamp, Home.js
        // spawnBonusCard): without it the daily CardDaily respawned on
        // every reload and could be claimed once per boot. A finite
        // number, else unclaimed (0 < any midnight). Clamped to now:
        // a future-dated stamp (hand edit) would pass the
        // `bonusCard >= startOfToday()` check forever and suppress the
        // daily card indefinitely — clamped, it stays claimed today
        // and comes back tomorrow.
        bonusCard: Number.isFinite(v.bonusCard) ? Math.max(0, Math.min(v.bonusCard, Date.now())) : 0,
        bossRushBestMs: Number.isFinite(v.bossRushBestMs) ? Math.max(0, Math.min(v.bossRushBestMs, 86400000)) : 0,
        bossRushMedal: ['bronze', 'silver', 'gold'].includes(v.bossRushMedal) ? v.bossRushMedal : '',
        // Only a real-date-shaped stamp with a clamped time
        // survives; anything else is a hand edit and the daily
        // best simply starts fresh today.
        bossRushDailyBest: (isObj(v.bossRushDailyBest)
            && typeof v.bossRushDailyBest.date === 'string'
            && /^\d{4}-\d{2}-\d{2}$/.test(v.bossRushDailyBest.date)
            && Number.isFinite(v.bossRushDailyBest.ms)
            && v.bossRushDailyBest.ms > 0)
            ? { date: v.bossRushDailyBest.date,
                ms: Math.min(Math.round(v.bossRushDailyBest.ms), 86400000) }
            : null,
        arenaWave5: v.arenaWave5 === true,
        arenaWave10: v.arenaWave10 === true,
        arenaRushClear: v.arenaRushClear === true,
        arenaRushSilver: v.arenaRushSilver === true,
        arenaWave15: v.arenaWave15 === true,
        arenaWave20: v.arenaWave20 === true,
        arenaRushGold: v.arenaRushGold === true,
        arenaCustom5: v.arenaCustom5 === true,
        arenaWave25: v.arenaWave25 === true,
        arenaCoopClear: v.arenaCoopClear === true,
        arenaRandom5: v.arenaRandom5 === true,
        arenaCustom8: v.arenaCustom8 === true,
        arenaWave30: v.arenaWave30 === true,
        arenaCustom12: v.arenaCustom12 === true,
        arenaDailyClear: v.arenaDailyClear === true,
        arenaModifierClear: v.arenaModifierClear === true,
        arenaWave35: v.arenaWave35 === true,
        arenaCustom15: v.arenaCustom15 === true,
        arenaWave40: v.arenaWave40 === true,
        arenaCustom20: v.arenaCustom20 === true,
        arenaWave45: v.arenaWave45 === true,
        arenaCustom25: v.arenaCustom25 === true,
        arenaWave50: v.arenaWave50 === true,
        arenaCustom30: v.arenaCustom30 === true,
        bossRushRoster9: v.bossRushRoster9 === true,
        bossRushBest7Ms: Number.isFinite(v.bossRushBest7Ms) ? Math.max(0, Math.min(v.bossRushBest7Ms, 86400000)) : 0,
        bossRushMedal7: ['bronze', 'silver', 'gold'].includes(v.bossRushMedal7) ? v.bossRushMedal7 : '',
        bossRushRoster12: v.bossRushRoster12 === true,
        bossRushBest9Ms: Number.isFinite(v.bossRushBest9Ms) ? Math.max(0, Math.min(v.bossRushBest9Ms, 86400000)) : 0,
        bossRushMedal9: ['bronze', 'silver', 'gold'].includes(v.bossRushMedal9) ? v.bossRushMedal9 : '',
        bossRushRoster18: v.bossRushRoster18 === true,
        bossRushBest12Ms: Number.isFinite(v.bossRushBest12Ms) ? Math.max(0, Math.min(v.bossRushBest12Ms, 86400000)) : 0,
        bossRushMedal12: ['bronze', 'silver', 'gold'].includes(v.bossRushMedal12) ? v.bossRushMedal12 : '',
        bossRushRoster21: v.bossRushRoster21 === true,
        bossRushBest18Ms: Number.isFinite(v.bossRushBest18Ms) ? Math.max(0, Math.min(v.bossRushBest18Ms, 86400000)) : 0,
        bossRushMedal18: ['bronze', 'silver', 'gold'].includes(v.bossRushMedal18) ? v.bossRushMedal18 : '',
        bossRushRoster24: v.bossRushRoster24 === true,
        bossRushBest21Ms: Number.isFinite(v.bossRushBest21Ms) ? Math.max(0, Math.min(v.bossRushBest21Ms, 86400000)) : 0,
        bossRushMedal21: ['bronze', 'silver', 'gold'].includes(v.bossRushMedal21) ? v.bossRushMedal21 : '',
        bossRushRoster27: v.bossRushRoster27 === true,
        bossRushRoster30: v.bossRushRoster30 === true,
        bossRushRoster33: v.bossRushRoster33 === true,
        bossRushBest30Ms: Number.isFinite(v.bossRushBest30Ms) ? Math.max(0, Math.min(v.bossRushBest30Ms, 86400000)) : 0,
        bossRushMedal30: ['bronze', 'silver', 'gold'].includes(v.bossRushMedal30) ? v.bossRushMedal30 : '',
        bossRushBest27Ms: Number.isFinite(v.bossRushBest27Ms) ? Math.max(0, Math.min(v.bossRushBest27Ms, 86400000)) : 0,
        bossRushMedal27: ['bronze', 'silver', 'gold'].includes(v.bossRushMedal27) ? v.bossRushMedal27 : '',
        bossRushBest24Ms: Number.isFinite(v.bossRushBest24Ms) ? Math.max(0, Math.min(v.bossRushBest24Ms, 86400000)) : 0,
        bossRushMedal24: ['bronze', 'silver', 'gold'].includes(v.bossRushMedal24) ? v.bossRushMedal24 : '',
        bossArenaModBests: sanitizeArenaModBests(v.bossArenaModBests),
        bestiary: sanitizeBestiary(v.bestiary),
    };
}

// Full save object, every field validated. `parsed` is already known
// to be a plain object (load() checks); missing fields default, so
// this is also the reset() keep sanitizer.
function sanitizeSave(parsed) {
    return {
        name: sanitizeName(parsed.name),
        location: sanitizeLocation(parsed.location),
        area: nonEmptyStr(parsed.area, 'Home'),
        power: sanitizePower(parsed.power),
        upgrades: sanitizeUpgrades(parsed.upgrades),
        stats: sanitizeStats(parsed.stats),
        weapons: sanitizeWeapons(parsed.weapons),
        volume: sanitizeVolume(parsed.volume),
        collectedItems: sanitizeShardIds(parsed.collectedItems),
        cards: sanitizeCards(parsed.cards),
        bestRuns: sanitizeBestRuns(parsed.bestRuns),
        flags: sanitizeFlags(parsed.flags),
        useLastLocation: parsed.useLastLocation === true,
    };
}

export default {
    version: CURRENT_VERSION,
    name: { text: 'Hunter', color: '#FFFFFF' },
    location: { x: 0, y: 0 },
    area: 'Home',
    power: { money: 0, spent: 0, auraLevel: 1, vault: 0},
    upgrades: {},
    stats: { healthMax: 25, health: 25 },
    weapons: { left: 'shurikan', right: 'sword', aura: 'zap' },
    volume: { master: 1, music: 1, voice: 1 },
    collectedItems: [],
    cards: [],
    // Personal-best time-trial recordings, one per start point per
    // level (see things/timeTrialGhost.js). Session-only checkpoint
    // stays separate.
    bestRuns: {},
    flags: { ...DEFAULT_FLAGS },
    useLastLocation: false,
    // Session-only (never serialized): World 1's per-run respawn
    // checkpoint { scene, x, y, index }. Cleared on fresh level entries
    // (Home portal overlap, ?scene= jumps) and on reload.
    checkpoint: null,

    // Session-only: while true, save() is a no-op. EditorLevel sets
    // it for the whole play-test so nothing earned in an untrusted
    // map (money, flags, cards) reaches the save file.
    saveSuppressed: false,

    save() {
        if (this.saveSuppressed) return;
        const data = {
            version: this.version,
            name: this.name,
            location: this.location,
            area: this.area,
            power: this.power,
            upgrades: this.upgrades,
            stats: this.stats,
            weapons: this.weapons,
            volume: this.volume,
            collectedItems: this.collectedItems,
            cards: this.cards,
            bestRuns: this.bestRuns,
            flags: this.flags,
            useLastLocation: this.useLastLocation,
        };
        localStorage.setItem('webConduitSave', JSON.stringify(data));
    },

    load() {
        const data = localStorage.getItem('webConduitSave');
        if (data) {
            // A corrupt save (truncated write, hand edit) must not kill
            // the boot: JSON.parse throws, and load() runs in
            // Preloader.create. Warn and keep the defaults instead — the
            // next save() overwrites the bad string with valid JSON.
            let parsed;
            try {
                parsed = JSON.parse(data);
            } catch (e) {
                console.warn('Corrupt save in localStorage; starting with defaults.', e);
                return;
            }
            // A save of literal `null` (or a bare string/number) parses
            // fine but is not a save object — `parsed.version` below
            // would throw. Treat it as corrupt, same as bad JSON.
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                console.warn('Save parsed to a non-object; starting with defaults.');
                return;
            }

            if (parsed.version !== CURRENT_VERSION) {
                console.warn('Save version mismatch. Resetting world state, preserving earned progression.');

                // Version upgrades reset genuinely version-incompatible fields
                // (location/area may not exist in new maps, stats schema may change),
                // but the player's earned long-term progression survives:
                // collectedItems (shard collection record), flags (one-time event
                // flags such as all-shards bonus payout), and upgrades (shard shop
                // levels + shardsSpent) are all re-applied through reset()'s keep.
                this.reset({
                    keep: {
                        name: parsed.name,
                        volume: parsed.volume,
                        weapons: parsed.weapons,
                        power: parsed.power,
                        cards: parsed.cards,
                        collectedItems: parsed.collectedItems,
                        bestRuns: parsed.bestRuns,
                        flags: parsed.flags,
                        upgrades: parsed.upgrades,
                    }
                });

                return;
            }

            // Normal loading path — every field validated through
            // sanitizeSave, so a wrong-typed field falls back to its
            // default instead of poisoning the live state (see the
            // sanitizers above).
            const s = sanitizeSave(parsed);
            this.version = CURRENT_VERSION;
            this.location = s.location;
            this.name = s.name;
            this.area = s.area;
            this.power = s.power;
            this.upgrades = s.upgrades;
            this.stats = s.stats;
            this.weapons = s.weapons;
            this.volume = s.volume;
            this.collectedItems = s.collectedItems;
            this.cards = s.cards;
            this.bestRuns = s.bestRuns;
            this.flags = s.flags;
            this.useLastLocation = s.useLastLocation;
        }
    },

    reset({ keep = {} } = {}) {
        // Merge preserved values first — sanitized the same way load()
        // is, so a corrupt field can't survive a reset either (the
        // version-mismatch path passes parsed save fields in as keep).
        // location stays {0,0} and useLastLocation stays false by
        // design: a reset is a fresh start, wherever the old save was.
        const k = sanitizeSave(keep);
        this.version = CURRENT_VERSION;
        this.name = k.name;
        this.location = { x: 0, y: 0 };
        this.area = k.area;
        this.power = k.power;
        this.upgrades = k.upgrades;
        this.stats = k.stats;
        this.weapons = k.weapons;
        this.volume = k.volume;
        this.collectedItems = k.collectedItems;
        this.cards = k.cards;
        this.bestRuns = k.bestRuns;
        this.flags = k.flags;
        this.useLastLocation = false;
        this.checkpoint = null;

        this.save();
    },

    clear() {
        localStorage.removeItem('webConduitSave');
    },

    // The current scene key rides along so other clients can elect a
    // per-level host (Part 2): the host is the lowest socket id among
    // players whose data.scene matches the level. The server stores
    // `data` opaquely and re-broadcasts it as-is, so no server change
    // is needed for this field. Callers pass the live scene key —
    // GameManager.area lags behind on level entry.
    getNetworkData(sceneKey) {
        return {
            scene: sceneKey ?? this.area ?? 'Home',
            location: {
                x: this.location.x,
                y: this.location.y
            },
            name: {
                text: this.name?.text ?? 'Hunter',
                color: this.name?.color ?? '#ffffff'
            },
            power: {
                money: this.power?.money ?? 0,
                auraLevel: this.power?.auraLevel ?? 1
            },
            stats: {
                health: this.stats?.health ?? 25,
                healthMax: this.stats?.healthMax ?? 25
            }
        };
    },
}
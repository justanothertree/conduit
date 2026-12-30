// Bestiary unit checks (Pillar 5): roster completeness against
// the wire type tables, save sanitize/clamp, kill recording,
// and wave composition. Pure node — bestiary.js is a leaf.
// Usage: node tools/test_bestiary.mjs
import { readFileSync } from 'node:fs';
import {
    BESTIARY, BESTIARY_KEYS, sanitizeBestiary, recordBestiaryKill,
    recordWaveBest, waveComposition, WAVE_ROSTER, waveKind,
    masteryFor, masterySummary, masteryBadges, weaknessFor,
    recordWaveDraft, BESTIARY_WEAKNESS,
} from '../src/things/bestiary.js';
import {
    WAVE_PERKS, WAVE_PERK_KEYS, draftOffer, applyPerkPick,
    sanitizePerkCounts, perkDamageMult, perkCooldownMult,
    perkDamageTakenMult, perkCritChance, perkTargetDamageMult,
    perkShieldOnKill, perkTurretPeriodMs,
} from '../src/things/waveDraft.js';
import {
    arenaModUnlocked, filterUnlockedMods, arenaDuoOffset,
    arenaTeleRateMult, ARENA_MOD_KEYS,
} from '../src/things/arenaMods.js';

let pass = 0, fail = 0;
const check = (name, ok) => {
    if (ok) pass++;
    else { fail++; console.log(`FAIL ${name}`); }
};

// Roster completeness: every wire type SpawnManager can spawn
// remotely has a book entry (boss12b troupe bodies excluded by
// design — the controller's kill counts), and vice versa.
const spawnSrc = readFileSync(
    new URL('../src/things/_spawnmanager.js', import.meta.url), 'utf8');
const remoteBlock = spawnSrc.match(/REMOTE_SPAWNS = \[([\s\S]*?)\];/)[1];
const remoteTypes = [...remoteBlock.matchAll(/\['([a-z0-9]+)',/g)]
    .map((m) => m[1]);
check('remote types parsed', remoteTypes.length >= 40);
for (const t of remoteTypes) {
    if (t === 'boss12b') continue;
    check(`bestiary covers ${t}`, BESTIARY_KEYS.includes(t));
}
for (const k of BESTIARY_KEYS) {
    // 'swarmer' is spawnRemote's hand-written pack case, not a
    // REMOTE_SPAWNS row.
    check(`${k} is a real wire type`,
        remoteTypes.includes(k) || k === 'swarmer');
}
check('no duplicate keys', new Set(BESTIARY_KEYS).size === BESTIARY_KEYS.length);
check('91 entries (45 enemies + 46 bosses)', BESTIARY.length === 91
    && BESTIARY.filter((e) => e.kind === 'enemy').length === 45
    && BESTIARY.filter((e) => e.kind === 'boss').length === 46);
const panelSrc = readFileSync(
    new URL('../src/domStuff/bestiaryPanel.js', import.meta.url), 'utf8');
for (const e of BESTIARY) {
    check(`${e.key} icon has a path (no duck fallback)`,
        new RegExp(`(^|\\s)'?${e.icon}'?:\\s*'M`, 'm').test(panelSrc));
    check(`${e.key} has name/tip/icon/color/where`,
        !!e.name && e.tip.length > 30 && !!e.icon
        && /^#[0-9a-f]{6}$/.test(e.color) && !!e.where && !!e.role);
}
// Signature + Arena bosses named in the pillar brief.
for (const k of ['boss19', 'boss20', 'boss21', 'cinder', 'tick', 'gloam',
    'boss22', 'boss23', 'boss24', 'boss25', 'boss26', 'boss27', 'boss28', 'boss29', 'boss30', 'boss31', 'boss32', 'boss33', 'boss34', 'boss35', 'boss36', 'boss37', 'boss38', 'boss39', 'boss40', 'boss41', 'boss42', 'clapper', 'mirrorling', 'latch', 'kite', 'anvil', 'metronome', 'prism', 'urchin', 'gimbal', 'plumb', 'trestle', 'abacus', 'pennant', 'sluice', 'trowel', 'kiln', 'boss40', 'boss41', 'boss42', 'bellows', 'quill', 'cistern', 'moth', 'boss43', 'boss44', 'boss45', 'funnel', 'sickle', 'beacon', 'cart']) {
    check(`signature entry ${k}`, BESTIARY_KEYS.includes(k));
}

// Sanitize: whitelist, clamps, strict types, proto safety.
const dirty = JSON.parse('{"v":99,"kills":{"duck":12.9,"boss99":5,'
    + '"__proto__":{"x":1},"bat":-3,"turret":"lots","charger":1e12},'
    + '"fastestMs":{"boss19":45000.4,"duck":100,"boss20":-5},'
    + '"noHit":{"boss19":true,"boss20":"yes","duck":true},'
    + '"waveBest":12345.6}');
const clean = sanitizeBestiary(dirty);
check('version restamped to v2', clean.v === 2);
check('kills floored', clean.kills.duck === 12);
check('unknown key dropped', !('boss99' in clean.kills));
check('negative/string kills dropped',
    !('bat' in clean.kills) && !('turret' in clean.kills));
check('kills clamped', clean.kills.charger === 999999);
check('fastest boss-only + rounded',
    clean.fastestMs.boss19 === 45000 && !('duck' in clean.fastestMs)
    && !('boss20' in clean.fastestMs));
check('noHit strict boss boolean',
    clean.noHit.boss19 === true && !('boss20' in clean.noHit)
    && !('duck' in clean.noHit));
check('waveBest clamped', clean.waveBest === 999);
check('proto not polluted', ({}).x === undefined);
check('garbage -> default',
    sanitizeBestiary('nope').kills.duck === undefined
    && sanitizeBestiary(null).waveBest === 0);

// Recording: counts, fastest only improves, no-hit sticks,
// unknown keys ignored, pre-bestiary flags upgrade in place.
const flags = {};
check('record upgrades flags', recordBestiaryKill(flags, 'duck') === true
    && flags.bestiary.kills.duck === 1);
recordBestiaryKill(flags, 'duck');
check('kills accumulate', flags.bestiary.kills.duck === 2);
check('unknown key ignored', recordBestiaryKill(flags, 'boss99') === false);
recordBestiaryKill(flags, 'boss20', { ms: 60000, noHit: true });
recordBestiaryKill(flags, 'boss20', { ms: 90000 });
check('fastest keeps best + noHit sticks',
    flags.bestiary.fastestMs.boss20 === 60000
    && flags.bestiary.noHit.boss20 === true
    && flags.bestiary.kills.boss20 === 2);
recordBestiaryKill(flags, 'boss20', { ms: 45000 });
check('fastest improves', flags.bestiary.fastestMs.boss20 === 45000);
recordBestiaryKill(flags, 'tick', { ms: 1000, noHit: true });
check('enemy fastest/noHit not recorded',
    !('tick' in flags.bestiary.fastestMs) && !('tick' in flags.bestiary.noHit));
// Missing/corrupt sub-data: right version stamp, no kills /
// fastestMs / noHit / waveBest — recording must sanitize, not
// throw or store NaN.
const broken = { bestiary: { v: 1 } };
check('kill records into missing sub-objects',
    recordBestiaryKill(broken, 'boss20', { ms: 30000, noHit: true }) === true
    && broken.bestiary.kills.boss20 === 1
    && broken.bestiary.fastestMs.boss20 === 30000
    && broken.bestiary.noHit.boss20 === true);
const broken2 = { bestiary: { v: 1, kills: { duck: 'x' },
    fastestMs: null, waveBest: 'y' } };
check('wave best records over corrupt record',
    recordWaveBest(broken2, 4) === true
    && broken2.bestiary.waveBest === 4
    && broken2.bestiary.kills.duck === undefined);
check('kill with null opts does not throw',
    recordBestiaryKill(broken2, 'duck', null) === true
    && broken2.bestiary.kills.duck === 1);
check('wave best records once upward',
    recordWaveBest(flags, 7) === true
    && recordWaveBest(flags, 5) === false
    && flags.bestiary.waveBest === 7);

// Wave composition: deterministic, boss every 5th, unlocks,
// mixed guarantee, count cap, full roster eventually.
check('wave deterministic',
    JSON.stringify(waveComposition(9)) === JSON.stringify(waveComposition(9)));
for (const w of [5, 10, 15, 20]) {
    check(`wave ${w} is boss`, waveComposition(w).boss === true);
}
for (const w of [1, 2, 4, 7, 8, 14, 19, 23, 41]) {
    const c = waveComposition(w);
    check(`wave ${w} enemies valid`,
        !c.boss && c.enemies.length === Math.min(3 + w, 14)
        && c.enemies.every((k) => BESTIARY_KEYS.includes(k)));
    const unlocks = Object.fromEntries(
        WAVE_ROSTER.map(([k, u]) => [k, u]));
    check(`wave ${w} respects unlocks`,
        c.enemies.every((k) => unlocks[k] <= w));
    if (w >= 3) {
        check(`wave ${w} mixed`, new Set(c.enemies).size >= 2);
    }
    check(`wave ${w} kind wave`, c.kind === 'wave' && !c.miniboss);
}
const seen = new Set();
for (let w = 1; w <= 120; w++) {
    for (const k of waveComposition(w).enemies) seen.add(k);
}
check('full enemy roster appears by wave 120',
    WAVE_ROSTER.every(([k]) => seen.has(k)));
for (const k of ['clapper', 'mirrorling', 'latch', 'kite', 'anvil', 'metronome', 'prism', 'urchin', 'gimbal', 'plumb', 'trestle', 'abacus', 'pennant', 'sluice', 'trowel', 'kiln', 'bellows', 'quill', 'cistern', 'moth', 'funnel', 'sickle', 'beacon', 'cart']) {
    check(`wave roster unlocks ${k}`, WAVE_ROSTER.some(([key]) => key === k));
}


// ---- Wave 2.0 cadence: miniboss 3rd, boss 5th, duo 10+ ------
check('cadence kinds', waveKind(1) === 'wave'
    && waveKind(3) === 'miniboss' && waveKind(5) === 'boss'
    && waveKind(6) === 'miniboss' && waveKind(9) === 'miniboss'
    && waveKind(10) === 'duo' && waveKind(12) === 'miniboss'
    && waveKind(15) === 'duo' && waveKind(20) === 'duo'
    && waveKind(25) === 'duo' && waveKind(30) === 'duo');
check('miniboss wave 3/6 no escort',
    waveComposition(3).miniboss && waveComposition(3).enemies.length === 0
    && waveComposition(6).enemies.length === 0);
check('miniboss escort from wave 9, capped 4',
    waveComposition(9).enemies.length === 2
    && waveComposition(21).enemies.length === 4
    && waveComposition(99).enemies.length === 4
    && waveComposition(9).enemies.every((k) => BESTIARY_KEYS.includes(k)));
check('duo composition flags',
    waveComposition(10).duo === true && waveComposition(10).boss === true
    && waveComposition(5).duo === false);

// ---- Mastery tiers / migration / weakness / badges ----------
const v1 = { v: 1, kills: { duck: 80, boss9: 5 },
    fastestMs: { boss9: 60000 }, noHit: { boss9: true }, waveBest: 12 };
const migrated = sanitizeBestiary(v1);
check('v1->v2 migration preserves + defaults waveDrafts',
    migrated.v === 2 && migrated.kills.duck === 80
    && migrated.fastestMs.boss9 === 60000 && migrated.noHit.boss9
    && migrated.waveBest === 12 && migrated.waveDrafts === 0);
check('waveDrafts clamped',
    sanitizeBestiary({ waveDrafts: 1e12 }).waveDrafts === 999999
    && sanitizeBestiary({ waveDrafts: -2 }).waveDrafts === 0
    && sanitizeBestiary({ waveDrafts: 'x' }).waveDrafts === 0);
check('enemy mastery tiers',
    masteryFor({ kills: { duck: 9 } }, 'duck').tier === null
    && masteryFor({ kills: { duck: 10 } }, 'duck').tier === 'bronze'
    && masteryFor({ kills: { duck: 30 } }, 'duck').tier === 'silver'
    && masteryFor({ kills: { duck: 75 } }, 'duck').tier === 'gold'
    && masteryFor({ kills: { duck: 74 } }, 'duck').next.killsNeeded === 1);
check('boss mastery composite',
    masteryFor({ kills: { boss9: 1 } }, 'boss9').tier === 'bronze'
    && masteryFor({ kills: { boss9: 3 } }, 'boss9').tier === 'bronze'
    && masteryFor({ kills: { boss9: 3 },
        fastestMs: { boss9: 120000 } }, 'boss9').tier === 'silver'
    && masteryFor({ kills: { boss9: 5 },
        fastestMs: { boss9: 75000 } }, 'boss9').tier === 'silver'
    && masteryFor(v1, 'boss9').tier === 'gold'
    && masteryFor({ kills: { boss9: 5 },
        fastestMs: { boss9: 75001 }, noHit: { boss9: true } },
        'boss9').tier === 'silver');
check('mastery next-step detail',
    masteryFor({ kills: { boss9: 2 } }, 'boss9').next.tier === 'silver'
    && masteryFor({ kills: { boss9: 2 } }, 'boss9').next.killsNeeded === 1
    && masteryFor(v1, 'boss9').next === null
    && masteryFor({}, 'boss99') === null);
for (const k of BESTIARY_KEYS) {
    check(`weakness callout ${k}`,
        typeof weaknessFor(k) === 'string'
        && weaknessFor(k).length > 25);
}
check('weakness table exact roster',
    Object.keys(BESTIARY_WEAKNESS).length === BESTIARY_KEYS.length);
const summary = masterySummary(v1);
check('mastery summary + titles',
    summary.goldCount === 2 && summary.counts.gold === 2
    && summary.titles.includes('DUCK HUNTER')
    && summary.titles.includes('SNIPER BANE'));
check('mastery badges gold/title',
    masteryBadges(v1).some((b) => b.includes('GOLD MASTER ×2'))
    && masteryBadges(v1).some((b) => b.includes('BANE'))
    && masteryBadges({}).length === 0
    && masteryBadges({ kills: { duck: 30 } })
        .some((b) => b.includes('SILVER MASTER')));
const draftFlags = { bestiary: { v: 1, kills: { duck: 3 } } };
check('recordWaveDraft migrates + counts',
    recordWaveDraft(draftFlags) === true
    && draftFlags.bestiary.v === 2
    && draftFlags.bestiary.waveDrafts === 1
    && draftFlags.bestiary.kills.duck === 3);

// ---- Mastery-gated arena mods --------------------------------
check('mastery mods in roster',
    ARENA_MOD_KEYS.includes('farDuo')
    && ARENA_MOD_KEYS.includes('overclocked2'));
const goldFlags = (n) => ({ bestiary: { kills:
    Object.fromEntries(BESTIARY_KEYS.slice(0, n)
        .map((k) => [k, 80])) } });
check('farDuo unlocks at 3 gold, overclocked2 at 6',
    !arenaModUnlocked('farDuo', goldFlags(2))
    && arenaModUnlocked('farDuo', goldFlags(3))
    && !arenaModUnlocked('overclocked2', goldFlags(5))
    && arenaModUnlocked('overclocked2', goldFlags(6))
    && arenaModUnlocked('duo', {}));
check('locked mods filtered at start',
    JSON.stringify(filterUnlockedMods(
        ['duo', 'farDuo', 'overclocked2'], {})) === '["duo"]'
    && filterUnlockedMods(['farDuo'], goldFlags(3)).length === 1);
check('duo offsets + overclocked non-stacking',
    arenaDuoOffset(['duo']) === 1
    && arenaDuoOffset(['farDuo']) === 6
    && arenaDuoOffset(['duo', 'farDuo']) === 6
    && arenaDuoOffset([]) === 0
    && arenaTeleRateMult({ arenaModifiers: ['overclocked'] }) === 0.75
    && arenaTeleRateMult(
        { arenaModifiers: ['overclocked', 'overclocked2'] }) === 0.60
    && arenaTeleRateMult({ arenaModifiers: [] }) === 1);

// ---- Draft Pick pool / offer / stacking / math ---------------
check('perk pool: 9 stackable + 3 consumables, no movement',
    WAVE_PERKS.filter((p) => !p.consumable).length === 9
    && WAVE_PERKS.filter((p) => p.consumable).length === 3
    && WAVE_PERKS.every((p) => !/speed|jump|dash|gravity|move/i
        .test(`${p.key} ${p.desc}`.replace('No movement perks', ''))));
for (const key of ['stormcrit', 'aegiskill', 'overdrive',
    'decoypulse', 'bossbuster']) {
    check(`commissioned perk ${key}`, WAVE_PERK_KEYS.includes(key));
}
const offer1 = draftOffer({}, 2, 'run-a');
check('draft offer 3 distinct deterministic',
    offer1.length === 3 && new Set(offer1).size === 3
    && JSON.stringify(offer1)
        === JSON.stringify(draftOffer({}, 2, 'run-a'))
    && offer1.every((k) => WAVE_PERK_KEYS.includes(k)));
check('draft never offers maxed perk',
    !draftOffer({ stormcrit: 3, overdrive: 3 }, 4, 'r')
        .includes('stormcrit')
    && !draftOffer({ stormcrit: 3, overdrive: 3 }, 4, 'r')
        .includes('overdrive'));
const allMaxed = Object.fromEntries(WAVE_PERKS
    .filter((p) => !p.consumable).map((p) => [p.key, p.maxStacks]));
check('draft all-maxed offers 3 consumables',
    draftOffer(allMaxed, 30, 'r').length === 3
    && draftOffer(allMaxed, 30, 'r').every((k) =>
        WAVE_PERKS.find((p) => p.key === k).consumable));
check('apply pick stacks + caps + consumable',
    applyPerkPick({}, 'overdrive').counts.overdrive === 1
    && applyPerkPick({ overdrive: 3 }, 'overdrive') === null
    && applyPerkPick({}, 'nope') === null
    && applyPerkPick({ overdrive: 1 }, 'shieldcache').consumable
        === 'shieldcache'
    && applyPerkPick({ overdrive: 1 }, 'shieldcache')
        .counts.overdrive === 1);
check('perk counts sanitize whitelist/clamp',
    JSON.stringify(sanitizePerkCounts(
        { overdrive: 99, nope: 2, shieldcache: 5, bulwark: -1,
          siphon: 1.9 }))
        === JSON.stringify({ overdrive: 3, siphon: 1 })
    && Object.keys(sanitizePerkCounts(null)).length === 0);
const waveScene = { bossArena: true,
    wavePerks: { overdrive: 3, bulwark: 2, stormcrit: 3,
        bossbuster: 3, executioner: 2, aegiskill: 2,
        decoypulse: 2 } };
check('perk math max stacks',
    perkDamageMult(waveScene) === 1.3
    && Math.abs(perkCooldownMult(waveScene) - 0.76) < 1e-9
    && Math.abs(perkDamageTakenMult(waveScene) - 0.76) < 1e-9
    && Math.abs(perkCritChance(waveScene) - 0.36) < 1e-9
    && perkShieldOnKill(waveScene) === 8
    && perkTurretPeriodMs(waveScene) === 5000
    && Math.abs(perkTargetDamageMult(waveScene,
        { isBoss: true, hpFrac: 0.2 }) - 1.45 * 1.6) < 1e-9
    && perkTargetDamageMult(waveScene,
        { isBoss: false, hpFrac: 0.9 }) === 1);
check('perks inert outside wave scene (relic cap untouched)',
    perkDamageMult({ wavePerks: { overdrive: 3 } }) === 1
    && perkDamageMult({ bossArena: true }) === 1
    && perkDamageMult(null) === 1
    && perkCritChance({ bossArena: true, wavePerks: {} }) === 0);

console.log(`test_bestiary: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);

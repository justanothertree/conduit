// Bestiary unit checks (Pillar 5): roster completeness against
// the wire type tables, save sanitize/clamp, kill recording,
// and wave composition. Pure node — bestiary.js is a leaf.
// Usage: node tools/test_bestiary.mjs
import { readFileSync } from 'node:fs';
import {
    BESTIARY, BESTIARY_KEYS, sanitizeBestiary, recordBestiaryKill,
    recordWaveBest, waveComposition, WAVE_ROSTER,
} from '../src/things/bestiary.js';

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
check('43 entries (21 enemies + 22 bosses)', BESTIARY.length === 43
    && BESTIARY.filter((e) => e.kind === 'enemy').length === 21
    && BESTIARY.filter((e) => e.kind === 'boss').length === 22);
for (const e of BESTIARY) {
    check(`${e.key} has name/tip/icon/color/where`,
        !!e.name && e.tip.length > 30 && !!e.icon
        && /^#[0-9a-f]{6}$/.test(e.color) && !!e.where && !!e.role);
}
// Signature + Arena bosses named in the pillar brief.
for (const k of ['boss19', 'boss20', 'boss21', 'cinder', 'tick', 'gloam']) {
    check(`signature entry ${k}`, BESTIARY_KEYS.includes(k));
}

// Sanitize: whitelist, clamps, strict types, proto safety.
const dirty = JSON.parse('{"v":99,"kills":{"duck":12.9,"boss99":5,'
    + '"__proto__":{"x":1},"bat":-3,"turret":"lots","charger":1e12},'
    + '"fastestMs":{"boss19":45000.4,"duck":100,"boss20":-5},'
    + '"noHit":{"boss19":true,"boss20":"yes","duck":true},'
    + '"waveBest":12345.6}');
const clean = sanitizeBestiary(dirty);
check('version restamped', clean.v === 1);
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
for (const w of [1, 2, 3, 4, 6, 9, 14, 19, 24, 41]) {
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
}
const seen = new Set();
for (let w = 1; w <= 60; w++) {
    for (const k of waveComposition(w).enemies) seen.add(k);
}
check('full enemy roster appears by wave 60',
    WAVE_ROSTER.every(([k]) => seen.has(k)));

console.log(`test_bestiary: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);

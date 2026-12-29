#!/usr/bin/env node
// Relic balance simulation (Part C): simulated clear of each
// campaign world with each equipped relic pair (equip-2), to
// check stacking stays bounded — worst damage pair must stay
// Sniper Lens + Floodwarden Seal = x1.21 (also pinned in
// tools/test_relics.mjs over all pairs).
//
// This is a MODEL, not a playtest: values are provisional and
// the assumptions are stated so Yaya/Evan can retune them.
//   * Player DPS baseline 18 (mixed sword/shurikan, ~60%
//     uptime on a moving target; no shard-shop lines, no cards).
//     Relic dmg multiplies DPS, relic cd divides it.
//   * Boss HP is the real MAX_HEALTH per world boss; bosses are
//     only damageable in their open windows, modelled as a duty
//     cycle (fraction of fight time the window is open).
//   * Enemy HP pool + traversal time per world are estimates
//     from map size / enemy count; traversal is relic-invariant
//     (no relic touches movement), so time deltas come only
//     from combat.
//   * Damage taken = exposure rate (hp/s while in combat,
//     a mid-skill player) x combat time x relic taken mult,
//     against 25 base HP + relic maxHp. Money/cardLuck relics
//     show as economy-only (no time/damage effect) by design.
//
// Usage: node tools/relic_balance.mjs [--md]
// relics.js -> GameManager -> timeTrialGhost extends Phaser at
// module scope, and save/load use localStorage: stub both first
// (same shape as tools/test_relics.mjs).
globalThis.Phaser = { GameObjects: { Container: class {} } };
globalThis.localStorage = {
    getItem: () => null, setItem: () => {}, removeItem: () => {},
};
const { RELICS } = await import('../src/things/relics.js');
const SY = await import('../src/things/loadoutSynergy.js');
const { synergyCallouts } = SY;

const DPS = 18;
const BASE_HP = 25;
// world, bossHp (real MAX_HEALTH; 0 = no boss), window duty,
// enemy HP pool (est), traversal s (est), exposure hp/s (est)
const WORLDS = [
    ['Flowline', 520, 0.50, 220, 95, 0.10],
    ['World 1', 600, 0.45, 260, 110, 0.11],
    ['World 2', 0, 1.00, 300, 120, 0.10],
    ['World 3', 640, 0.40, 320, 125, 0.12],
    ['World 4', 380, 0.45, 280, 115, 0.11],
    ['World 5', 320, 0.40, 300, 120, 0.12],
    ['World 6', 420, 0.35, 340, 130, 0.13],
    ['World 7', 440, 0.35, 360, 135, 0.13],
    ['World 8', 460, 0.35, 380, 140, 0.14],
    ['World 9', 480, 0.35, 380, 140, 0.14],
    ['World 10', 500, 0.35, 400, 145, 0.14],
];

const pairs = [];
for (let i = 0; i < RELICS.length; i++) {
    for (let j = i + 1; j < RELICS.length; j++) {
        pairs.push([RELICS[i], RELICS[j]]);
    }
}
const mult = (pair, field) => pair.reduce((a, r) => a * (r[field] ?? 1), 1);
const sum = (pair, field) => pair.reduce((a, r) => a + (r[field] ?? 0), 0);

function simulate(world, pair) {
    const [, bossHp, duty, pool, traversal, exposure] = world;
    const dps = DPS * mult(pair, 'dmg') / mult(pair, 'cd');
    const combat = pool / dps + (bossHp ? bossHp / (dps * duty) : 0);
    const time = traversal + combat;
    const taken = exposure * combat * mult(pair, 'taken');
    const margin = BASE_HP + sum(pair, 'maxHp') - taken;
    return { time, combat, taken, margin };
}

const md = process.argv.includes('--md');
const rows = [];
for (const world of WORLDS) {
    const base = simulate(world, []);
    let best = null, safest = null, worstTime = null;
    for (const pair of pairs) {
        const r = simulate(world, pair);
        const name = pair.map((r2) => r2.key).join('+');
        if (!best || r.time < best.r.time) best = { name, r };
        if (!safest || r.margin > safest.r.margin) safest = { name, r };
        if (!worstTime || r.time > worstTime.r.time) worstTime = { name, r };
    }
    rows.push({ world: world[0], base, best, safest, worstTime });
}

let worstDmg = 0, worstDmgPair = '';
for (const pair of pairs) {
    const d = mult(pair, 'dmg');
    if (d > worstDmg) { worstDmg = d; worstDmgPair = pair.map((r) => r.key).join('+'); }
}

if (md) {
    console.log('| World | No-relic clear | Fastest pair | Fastest clear | Δtime | Safest pair | HP margin (base→safest) |');
    console.log('|---|---|---|---|---|---|---|');
    for (const { world, base, best, safest } of rows) {
        console.log(`| ${world} | ${base.time.toFixed(0)}s | ${best.name} | ${best.r.time.toFixed(0)}s | ${((best.r.time / base.time - 1) * 100).toFixed(1)}% | ${safest.name} | ${base.margin.toFixed(1)} → ${safest.r.margin.toFixed(1)} |`);
    }
} else {
    for (const { world, base, best, safest, worstTime } of rows) {
        console.log(`${world}: base ${base.time.toFixed(0)}s taken ${base.taken.toFixed(1)}hp | `
            + `fastest ${best.name} ${best.r.time.toFixed(0)}s (${((best.r.time / base.time - 1) * 100).toFixed(1)}%) | `
            + `slowest ${worstTime.name} ${worstTime.r.time.toFixed(0)}s | `
            + `safest ${safest.name} margin ${safest.r.margin.toFixed(1)}hp (base ${base.margin.toFixed(1)})`);
    }
}
// --- Pillar 1 weapons (provisional model, same caveats) ---
// Per-weapon sustained single-target DPS before relics, from the
// shipped provisional numbers: Prism Lance full-charge cycle
// 14 dmg / (650ms charge + 420ms cooldown); relic cooldown only
// shortens the cooldown slice, never the charge. Chakram two
// passes 5+5 over an effective 650ms throw/position cycle
// (520ms cooldown, round trip overlaps the next throw); relic
// cooldown shortens the whole cycle. Baseline mixed DPS above
// stays the world-clear model; this table only checks the new
// weapons sit in the same band and relic stacking on them
// stays bounded by the same x1.21 damage cap.
const WEAPON_PROFILES = [
    ['prismlance (full charge)', (dmg, cd) =>
        14 * dmg / (0.65 + 0.42 * cd)],
    ['prismlance (tap spam)', (dmg, cd) => 4 * dmg / (0.42 * cd)],
    ['chakram (two passes)', (dmg, cd) => 10 * dmg / (0.65 * cd)],
    ['chakram (one pass)', (dmg, cd) => 5 * dmg / (0.65 * cd)],
    // Pillar 2 (provisional): coil bolt 4/0.48s + anchor arcs
    // 2 per 0.7s tick on ONE pack target (single-target model:
    // arcs do not hit the anchored boss, pulse needs the other
    // slot — modelled as +3 per 0.6s pulse ICD at 50% uptime).
    // Relic cd shortens the bolt cycle, not the arc tick.
    ['voltaiccoil (bolt+arcs+pulse)', (dmg, cd) =>
        (4 / (0.48 * cd) + 2 / 0.7 + 3 / 0.6 * 0.5) * dmg],
    ['voltaiccoil (bolt only, solo boss)', (dmg, cd) =>
        4 * dmg / (0.48 * cd)],
    // Mortar: ring 8 + echo 4 per 0.9s cycle if the target
    // stays in the ring (stationary phase); direct shell 2 is
    // not counted (placement-dependent).
    ['echomortar (ring+echo, stationary)', (dmg, cd) =>
        12 * dmg / (0.9 * cd)],
    ['echomortar (ring only, mobile)', (dmg, cd) =>
        8 * dmg / (0.9 * cd)],
    // Milestone 2 (provisional): scatter 6 pellets x 2 per
    // 0.78s cycle — point-blank all pellets land, half-cone
    // is the mid-range read. Snare bloom 9: stationary target
    // sitting in the ring re-triggers on arm+telegraph
    // (0.85s cycle, plant cooldown already back); a crossing
    // target is modelled at one bloom per 1.4s of plants.
    ['cinderscatter (point-blank, all pellets)', (dmg, cd) =>
        12 * dmg / (0.78 * cd)],
    ['cinderscatter (half cone, mid range)', (dmg, cd) =>
        6 * dmg / (0.78 * cd)],
    ['snarebloom (stationary in ring)', (dmg, cd) =>
        9 * dmg / (0.85 * cd)],
    ['snarebloom (crossing target)', (dmg, cd) =>
        9 * dmg / (1.4 * cd)],
    // Milestone D, rebalanced Milestone C (provisional):
    // Gale Fan burst tick slowed 0.24s -> 0.27s and heat
    // raised, sustained model ~8.4 DPS (was 9.5). Moon Halo
    // contact 5 -> 4 with a longer per-enemy ICD; hands-free
    // band drops accordingly. Relic cd shortens only locks.
    ['galefan (burst channel)', (dmg, cd) =>
        3 * dmg / 0.27],
    ['galefan (heat-feathered sustained)', (dmg, cd) =>
        8.4 * dmg / (0.85 + 0.15 * cd)],
    ['moonhalo (ring parked, hands-free)', (dmg, cd) =>
        4 * dmg / 0.65 * 0.5],
    ['moonhalo (glancing ring)', (dmg, cd) =>
        4 * dmg / 1.3 * 0.5],
    // Milestone C (provisional): Lantern Sentry is a second
    // firing position — 4 dmg per 0.75s bolt while the
    // target stays in range/LOS, hands-free like the halo
    // so its band sits below an active weapon; relocation
    // uptime modelled at 70%. Relic cd shortens only the
    // recast lock, not the bolt interval. Starling Volley
    // commits: 4 marks painted over 0.76s, 24 dmg volley,
    // 1.1s cooldown — full cycle ~1.86s if every shard
    // lands; single-mark tap is the reactive floor. Relic
    // cd shortens the post-volley cooldown slice only.
    ['lanternsentry (planted, LOS target)', (dmg, cd) =>
        4 * dmg / 0.75],
    ['lanternsentry (relocating, 70% uptime)', (dmg, cd) =>
        4 * dmg / 0.75 * 0.7],
    ['starlingvolley (full 4-mark volley)', (dmg, cd) =>
        24 * dmg / (0.76 + 1.1 * cd)],
    ['starlingvolley (single-mark tap)', (dmg, cd) =>
        6 * dmg / (0.19 + 1.1 * cd)],
];
let weaponCapOk = true;
for (const [name, dpsOf] of WEAPON_PROFILES) {
    const base = dpsOf(1, 1);
    let best = null;
    for (const pair of pairs) {
        const dps = dpsOf(mult(pair, 'dmg'), mult(pair, 'cd'));
        if (!best || dps > best.dps) {
            best = { dps, name: pair.map((r) => r.key).join('+') };
        }
    }
    // Damage-only stacking on any weapon is the pair product
    // itself; the cap check below is the enforcement. The DPS
    // ratio additionally includes cooldown relics, bounded by
    // construction (worst cd pair 0.9*0.92=0.828).
    if (mult(pairs[0], 'dmg') > 1.21) weaponCapOk = false;
    console.log(`${name}: base ${base.toFixed(1)} dps | best relic pair `
        + `${best.name} ${best.dps.toFixed(1)} dps `
        + `(x${(best.dps / base).toFixed(3)} incl. cooldown)`);
}
// --- Pillar 2 synergy / trigger-relic proc bound ---
// Shared damage-proc budget: one damage proc per PROC_BUDGET_MS
// across all synergies + trigger relics, proc damage capped,
// scaling with money only (never relic/shard mults). Worst
// sustained proc DPS = max proc damage / budget window. Worst
// pair + synergy effective multiplier vs the no-relic baseline
// = worstDmg + procDps / DPS. Enforced bound: <= x1.29.
const maxProcDamage = Math.max(
    ...[...SY.PAIR_SYNERGIES, ...SY.RELIC_SYNERGIES,
        ...SY.RELIC_TRIGGERS].map((d) => d.damage));
const procDpsCap = maxProcDamage / (SY.PROC_BUDGET_MS / 1000);
const worstPairSynergy = worstDmg + procDpsCap / DPS;
const SYNERGY_BOUND = 1.29;
console.log(`synergy/trigger proc budget: max proc ${maxProcDamage}`
    + ` per ${SY.PROC_BUDGET_MS}ms = ${procDpsCap.toFixed(2)} dps cap;`
    + ` worst pair+synergy x${worstPairSynergy.toFixed(4)}`
    + ` (bound x${SYNERGY_BOUND}: `
    + `${worstPairSynergy <= SYNERGY_BOUND ? 'OK' : 'BREACHED'})`);
if (worstPairSynergy > SYNERGY_BOUND) weaponCapOk = false;
// Every pair synergy + trigger must respect the proc caps the
// bound assumes.
const procCapsOk = [...SY.PAIR_SYNERGIES, ...SY.RELIC_SYNERGIES,
    ...SY.RELIC_TRIGGERS].every((d) =>
    d.damage <= (d.id === 'overchargecell' ? 4 : SY.PROC_DAMAGE_CAP));
console.log(`proc damage caps: ${procCapsOk ? 'OK' : 'BREACHED'}`);
if (!procCapsOk) weaponCapOk = false;
// Run-draft relics (Milestone 2): draftable cards are trigger
// relics only — no passive multipliers — and their procs spend
// the same shared budget modelled above, so collecting every
// run relic in a procgen/wave run cannot move the x1.29 bound
// or the x1.21 pair cap. Pinned here so a future passive draft
// card fails the sim instead of quietly stacking.
const RD = await import('../src/things/runDraft.js');
const draftPoolOk = RD.TRIGGER_RELIC_KEYS.every((k) => {
    const def = RELICS.find((r) => r.key === k);
    return def && def.dmg === undefined && def.cd === undefined
        && def.taken === undefined && def.maxHp === undefined;
});
console.log(`run-draft pool trigger-only (caps unchanged): `
    + `${draftPoolOk ? 'OK' : 'BREACHED'} `
    + `(${RD.TRIGGER_RELIC_KEYS.length} draftable relics)`);
if (!draftPoolOk) weaponCapOk = false;

// Synergy callouts must name the cap pair when it is equipped.
const capLines = synergyCallouts({ left: 'prismlance',
    right: 'chakram', relicKeys: ['sniperlens', 'floodwardenseal'] });
const synergyOk = capLines.some((l) => l.includes('x1.21'));
console.log(`synergy callouts: ${capLines.length} lines for `
    + `lance+chakram+cap pair, cap named: ${synergyOk ? 'OK' : 'MISSING'}`);
if (!synergyOk) weaponCapOk = false;

console.log(`\n${pairs.length} pairs x ${WORLDS.length} worlds simulated. `
    + `Worst damage pair: ${worstDmgPair} x${worstDmg.toFixed(4)} (cap x1.21: ${worstDmg <= 1.21 ? 'OK' : 'BREACHED'}).`);
console.log('Provisional model — assumptions in the file header; human playtest is the verdict.');
process.exit(worstDmg <= 1.21 && weaponCapOk ? 0 : 1);

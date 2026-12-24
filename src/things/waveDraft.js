// waveDraft.js — Wave Survival Draft Pick perks (Wave 2.0).
//
// Between waves the host drafts 1 of 3 temporary combat perks.
// HARD RULES (standing, from the commission):
//   * NO movement/physics perks, ever. Nothing here touches
//     player speed, jump, dash, gravity, or knockback taken.
//     Perks touch damage numbers, crits, shield/heal, and
//     enemy-side procs only.
//   * WAVE-ONLY scope: perks live on the BossArena scene
//     (scene.wavePerks) for one wave run and expire on run end
//     and on host death. They are never saved, never apply in
//     campaign/race/community/Daily, and never stack into the
//     relic damage cap: relics' worst pair stays x1.21
//     (relics.js / tools/relic_balance.mjs unchanged — perk
//     multipliers read scene.wavePerks, which only a live wave
//     run sets, and wave runs are modifier-free standard
//     terms with no leaderboard). The perk-only worst case is
//     bounded below (PERK_DAMAGE_CAP_NOTE) and provisional.
//   * PARTY-WIDE in co-op: the host picks, the pick syncs to
//     guests (arena 'draft'/'perks' packets), and the same
//     counts apply to every player's hits/shield/heals.
//     Damage-dealing procs that would double-fire per client
//     (decoy turret pulse) are host-authoritative; guests see
//     the visual mirror. Guest death does not expire the
//     party's perks (host-authoritative expiry, like spawns);
//     host death / run end does, and syncs the clear.
//   * Stacking: each perk caps at its maxStacks; the draft
//     never offers a maxed perk. When fewer than 3 perks are
//     draftable, uncapped consumable caches fill the hand so
//     the pick is always 3 real cards.
//
// This module imports NOTHING (leaf, like bestiary.js) so node
// tests, the server allowlist mirror, and every damage hook
// can read the same pool. Runtime execution lives in
// wavePerkRuntime.js + BossArena (turret/HUD/draft modal).
// All numbers PROVISIONAL, flagged for Evan.

export const WAVE_PERKS = [
    { key: 'stormcrit', icon: '⚡', name: 'CHAIN-LIGHTNING CRITS',
      maxStacks: 3,
      desc: '+12% crit chance per stack. Crits deal +75% and '
        + 'arc 40% of the hit to the nearest other enemy.' },
    { key: 'aegiskill', icon: '🛡', name: 'SHIELD-ON-KILL',
      maxStacks: 3,
      desc: 'Kills grant 4 shield per stack (absorbs damage, '
        + 'cap 24). Shield expires with the perks.' },
    { key: 'overdrive', icon: '🔥', name: 'WEAPON OVERDRIVE',
      maxStacks: 3,
      desc: '+10% weapon damage and −8% weapon cooldowns '
        + 'per stack, this wave run only.' },
    { key: 'decoypulse', icon: '◉', name: 'DECOY TURRET PULSE',
      maxStacks: 2,
      desc: 'A decoy turret anchors where you stand each wave '
        + 'and pulses every 6s (5s at 2 stacks): telegraphed '
        + 'ring, damage + stun to enemies inside it.' },
    { key: 'bossbuster', icon: '♛', name: 'BOSS-BUSTER',
      maxStacks: 3,
      desc: '+15% weapon damage per stack against bosses and '
        + 'the mini-boss.' },
    { key: 'siphon', icon: '♥', name: 'SIPHON EDGE',
      maxStacks: 2,
      desc: 'Kills heal 2 HP per stack.' },
    { key: 'thornnova', icon: '✳', name: 'THORN NOVA',
      maxStacks: 2,
      desc: 'Taking a hit novas 3 damage per stack around you '
        + 'and stuns nearby enemies.' },
    { key: 'bulwark', icon: '⬢', name: 'BULWARK PLATING',
      maxStacks: 2,
      desc: '−12% damage taken per stack (a hit still hurts '
        + 'at least 1).' },
    { key: 'executioner', icon: '✂', name: 'EXECUTIONER',
      maxStacks: 2,
      desc: '+30% weapon damage per stack against enemies '
        + 'below 30% HP.' },
    // Uncapped consumables: only offered when the draftable
    // pool runs dry (late waves), so a hand is always 3 cards.
    { key: 'shieldcache', icon: '▣', name: 'SHIELD CACHE',
      maxStacks: Infinity, consumable: true,
      desc: 'Gain 12 shield now (cap 24).' },
    { key: 'rallycache', icon: '✚', name: 'RALLY CACHE',
      maxStacks: Infinity, consumable: true,
      desc: 'Heal 25 HP now and gain 6 shield.' },
    { key: 'feastcache', icon: '❖', name: 'FEAST CACHE',
      maxStacks: Infinity, consumable: true,
      desc: 'Heal 50 HP now.' },
];

export const WAVE_PERK_KEYS = WAVE_PERKS.map((p) => p.key);
export const WAVE_PERK_BY_KEY = Object.fromEntries(
    WAVE_PERKS.map((p) => [p.key, p]));
export const WAVE_SHIELD_CAP = 24;

// Perk-only damage bound (documented for the relic cap audit):
// overdrive x1.30 max, boss-buster x1.45 max vs bosses,
// executioner x1.60 max vs low-HP, crit x1.75 on a crit.
// Worst single hit vs a low-HP boss on a crit:
// 1.30 * 1.45 * 1.60 * 1.75 = x5.28 of base, wave-run only,
// no leaderboard, expires on death. Outside a wave run every
// multiplier below is exactly 1 (scene.wavePerks unset), so
// the relic worst-pair cap (x1.21) and proc cap are untouched.
export const PERK_DAMAGE_CAP_NOTE =
    'wave-only; relic cap x1.21 unchanged outside wave runs';

// Whitelist/clamp a counts object from the wire or a test:
// known keys only, integer stacks within [0, maxStacks]
// (consumables never persist as stacks — they resolve on pick).
export function sanitizePerkCounts(v) {
    const out = {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    for (const def of WAVE_PERKS) {
        if (def.consumable) continue;
        const n = v[def.key];
        if (Number.isFinite(n) && n > 0) {
            out[def.key] = Math.min(def.maxStacks, Math.floor(n));
        }
    }
    return out;
}

export function perkStacks(counts, key) {
    return sanitizePerkCounts(counts)[key] ?? 0;
}

// Scene gate: perks exist only while a wave run has stamped
// them on the scene. Every hook reads through here so a stale
// counts object on a non-arena scene can never apply.
export function activePerkCounts(scene) {
    if (!scene || scene.bossArena !== true) return {};
    return sanitizePerkCounts(scene.wavePerks);
}

// Deterministic 3-card offer: seeded by runId+wave so host,
// guest, and tests derive the same hand from the same inputs
// (the packet still carries the offer — agreement is a
// fallback, not the sync). Never offers a maxed perk; fills
// with consumables when the pool runs dry; always 3 distinct.
function draftRng(seedText) {
    let a = 2166136261 >>> 0;
    for (const ch of String(seedText)) {
        a ^= ch.codePointAt(0);
        a = Math.imul(a, 16777619);
    }
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function draftOffer(counts, wave, seedKey = '') {
    const clean = sanitizePerkCounts(counts);
    const pool = WAVE_PERKS.filter((p) => !p.consumable
        && (clean[p.key] ?? 0) < p.maxStacks).map((p) => p.key);
    const rng = draftRng(`wave-draft:${seedKey}:${wave}:`
        + WAVE_PERK_KEYS.map((k) => clean[k] ?? 0).join(','));
    const offer = [];
    while (offer.length < 3 && pool.length) {
        offer.push(pool.splice(
            Math.floor(rng() * pool.length), 1)[0]);
    }
    for (const def of WAVE_PERKS) {
        if (offer.length >= 3) break;
        if (def.consumable && !offer.includes(def.key)) {
            offer.push(def.key);
        }
    }
    return offer;
}

// Apply a pick to counts. Returns { counts, consumable } —
// consumables resolve immediately (caller grants shield/heal)
// and do not stack. Unknown/maxed picks are refused (null)
// so a stale/forged pick cannot over-stack.
export function applyPerkPick(counts, key) {
    const def = WAVE_PERK_BY_KEY[key];
    if (!def) return null;
    const clean = sanitizePerkCounts(counts);
    if (def.consumable) return { counts: clean, consumable: key };
    if ((clean[key] ?? 0) >= def.maxStacks) return null;
    clean[key] = (clean[key] ?? 0) + 1;
    return { counts: clean, consumable: null };
}

// ---- Effect math (pure; runtime hooks call these) ------------
export function perkDamageMult(scene) {
    return 1 + 0.10 * (activePerkCounts(scene).overdrive ?? 0);
}
export function perkCooldownMult(scene) {
    return 1 - 0.08 * (activePerkCounts(scene).overdrive ?? 0);
}
export function perkDamageTakenMult(scene) {
    return 1 - 0.12 * (activePerkCounts(scene).bulwark ?? 0);
}
export function perkCritChance(scene) {
    return 0.12 * (activePerkCounts(scene).stormcrit ?? 0);
}
export const PERK_CRIT_MULT = 1.75;
export const PERK_CRIT_ARC_FRAC = 0.40;
// Target-side multiplier for one direct weapon hit: boss-buster
// vs boss-kind targets, executioner vs low-HP targets. The
// caller (BaseEnemy.TakeDamage) supplies target facts so this
// stays pure and testable.
export function perkTargetDamageMult(scene, { isBoss, hpFrac } = {}) {
    const counts = activePerkCounts(scene);
    let mult = 1;
    if (isBoss) mult *= 1 + 0.15 * (counts.bossbuster ?? 0);
    if (Number.isFinite(hpFrac) && hpFrac < 0.30) {
        mult *= 1 + 0.30 * (counts.executioner ?? 0);
    }
    return mult;
}
export function perkShieldOnKill(scene) {
    return 4 * (activePerkCounts(scene).aegiskill ?? 0);
}
export function perkHealOnKill(scene) {
    return 2 * (activePerkCounts(scene).siphon ?? 0);
}
export function perkThornDamage(scene) {
    return 3 * (activePerkCounts(scene).thornnova ?? 0);
}
export function perkTurretPeriodMs(scene) {
    const n = activePerkCounts(scene).decoypulse ?? 0;
    return n >= 2 ? 5000 : n === 1 ? 6000 : 0;
}
export function perkTurretDamage(scene) {
    return 3 * (activePerkCounts(scene).decoypulse ?? 0);
}
export const PERK_TURRET_RADIUS = 220;
export const PERK_TURRET_TELE_MS = 600;
